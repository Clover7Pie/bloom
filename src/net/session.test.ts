import { describe, expect, it } from 'vitest';
import { CONFIG, WEAPONS } from '../config';
import { APP_VERSION } from '../version';
import { addEnemy } from '../sim/sim';
import { IDLE_INPUT, type PlayerInput } from '../sim/types';
import { ClientSession } from './client';
import { HostSession } from './host';
import { MemoryNetwork, type Link } from './transport';

function setup(clientNames: string[] = ['小明']) {
  const net = new MemoryNetwork();
  const endpoint = net.listen();
  const host = new HostSession(endpoint, '房主', { seed: 42 });
  const clients = clientNames.map((n) => new ClientSession(net.connect(endpoint), n));
  net.flush();
  return { net, endpoint, host, clients };
}

const move = (p: Partial<PlayerInput>): PlayerInput => ({ ...IDLE_INPUT, ...p });

/** 一次網路往返：客戶端送輸入 → 房主模擬一格 → 快照送回。 */
function tickAll(net: MemoryNetwork, host: HostSession, clients: ClientSession[], inputs: Partial<PlayerInput>[] = []) {
  clients.forEach((c, i) => c.tick(move(inputs[i] ?? {})));
  net.flush();
  host.tick(IDLE_INPUT);
  net.flush();
}

describe('大廳', () => {
  it('玩家加入後，房主和所有人看到同一份名單，每人顏色不同', () => {
    const { host, clients } = setup(['小明', '小華']);
    expect(host.lobby.map((p) => p.name)).toEqual(['房主', '小明', '小華']);
    for (const c of clients) {
      expect(c.phase).toBe('lobby');
      expect(c.lobby).toEqual(host.lobby);
    }
    expect(new Set(host.lobby.map((p) => p.color)).size).toBe(3);
    expect(clients[1].selfId).toBe(host.lobby[2].id);
  });

  it('滿 4 人後再加入會被拒絕', () => {
    const { clients } = setup(['一', '二', '三', '四']);
    expect(clients.slice(0, 3).every((c) => c.phase === 'lobby')).toBe(true);
    expect(clients[3].phase).toBe('closed');
    expect(clients[3].closedReason).toBe('full');
  });

  it('遊戲進行中不能加入', () => {
    const { net, endpoint, host } = setup();
    host.start();
    const late = new ClientSession(net.connect(endpoint), '遲到');
    net.flush();
    expect(late.phase).toBe('closed');
    expect(late.closedReason).toBe('in-game');
  });

  it('版本號相同的客戶端照常加入', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 42, version: '1.2.3' });
    const client = new ClientSession(net.connect(endpoint), '小明', undefined, undefined, '1.2.3');
    net.flush();
    expect(client.phase).toBe('lobby');
    expect(client.closedReason).toBeNull();
    expect(host.lobby.map((p) => p.name)).toEqual(['房主', '小明']);
  });

  it('版本號不同的客戶端被拒絕，關閉原因是版本不同並帶有房主的版本號，大廳名單不變', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 42, version: '1.2.3' });
    const old = new ClientSession(net.connect(endpoint), '舊版', undefined, undefined, '1.2.2');
    net.flush();
    expect(old.phase).toBe('closed');
    expect(old.closedReason).toBe('version');
    expect(old.hostVersion).toBe('1.2.3');
    expect(host.lobby.map((p) => p.name)).toEqual(['房主']);
  });

  it('被擋下的客戶端不影響其他人加入', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 42, version: '1.2.3' });
    new ClientSession(net.connect(endpoint), '舊版', undefined, undefined, '1.2.2');
    const ok = new ClientSession(net.connect(endpoint), '新版', undefined, undefined, '1.2.3');
    net.flush();
    expect(ok.phase).toBe('lobby');
    expect(host.lobby.map((p) => p.name)).toEqual(['房主', '新版']);
  });

  it('沒有帶版本號的舊版客戶端也會被擋下', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 42, version: '1.2.3' });
    const raw = net.connect(endpoint);
    const replies: unknown[] = [];
    raw.onMessage((m) => replies.push(m));
    raw.send({ t: 'hello', name: '遠古版' });
    net.flush();
    expect(replies).toEqual([{ t: 'reject', reason: 'version', hostVersion: '1.2.3' }]);
    expect(host.lobby.map((p) => p.name)).toEqual(['房主']);
  });

  it('客戶端離開大廳後，名單會更新', () => {
    const { net, host, clients } = setup(['小明', '小華']);
    clients[0].close();
    net.flush();
    expect(host.lobby.map((p) => p.name)).toEqual(['房主', '小華']);
    expect(clients[1].lobby.map((p) => p.name)).toEqual(['房主', '小華']);
  });
});

describe('選武器', () => {
  it('客戶端在大廳選武器，房主和所有人看到同一份選擇；開局後每個人拿到自己選的武器', () => {
    const { net, host, clients } = setup(['小明', '小華']);
    expect(host.lobby.every((p) => p.weapon === 'can')).toBe(true);
    clients[0].pickWeapon('drill');
    host.pickWeapon('jet');
    net.flush();
    expect(host.lobby.map((p) => p.weapon)).toEqual(['jet', 'drill', 'can']);
    for (const c of clients) expect(c.lobby).toEqual(host.lobby);
    host.start();
    net.flush();
    expect(host.game!.players.map((p) => p.weapon)).toEqual(['jet', 'drill', 'can']);
    expect(clients[1].view(0)!.players.map((p) => p.weapon)).toEqual(['jet', 'drill', 'can']);
  });

  it('加入時就可以帶著上次選的武器', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 1 });
    new ClientSession(net.connect(endpoint), '小明', undefined, 'hose');
    net.flush();
    expect(host.lobby[1].weapon).toBe('hose');
  });

  it('不合法的武器代號、或不在大廳時送來的選擇，都會被忽略', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 1 });
    const evil: Link = net.connect(endpoint);
    evil.send({ t: 'hello', name: '壞人', v: APP_VERSION, w: 'laser' });
    net.flush();
    expect(host.lobby[1].weapon).toBe('can');
    for (const w of ['laser', 42, null, { x: 1 }, '__proto__']) evil.send({ t: 'pick', w });
    net.flush();
    expect(host.lobby[1].weapon).toBe('can');
    host.start();
    evil.send({ t: 'pick', w: 'drill' });
    net.flush();
    expect(host.lobby[1].weapon).toBe('can');
    expect(host.game!.players[1].weapon).toBe('can');
  });

  it('回到大廳再開下一場時，武器選擇保留', () => {
    const { net, host, clients } = setup(['小明']);
    clients[0].pickWeapon('balloon');
    net.flush();
    host.start();
    net.flush();
    host.game!.timeLeft = 0.05;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    expect(clients[0].result!.players[1].weapon).toBe('balloon');
    host.backToLobby();
    net.flush();
    expect(clients[0].lobby[1].weapon).toBe('balloon');
    host.start();
    net.flush();
    expect(host.game!.players[1].weapon).toBe('balloon');
  });

  it('拿移速不同的武器時，客戶端預測的位置和房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    clients[0].pickWeapon('drill');
    net.flush();
    host.start();
    net.flush();
    const c = clients[0];
    const selfX = () => c.view(0)!.players.find((p) => p.id === c.selfId)!.x;
    for (let i = 0; i < 5; i++) c.tick(move({ mx: 1 }));
    const predicted = selfX();
    net.flush();
    for (let i = 0; i < 5; i++) host.tick(IDLE_INPUT);
    net.flush();
    const hp = host.game!.players.find((p) => p.id === c.selfId)!;
    expect(predicted).toBeCloseTo(hp.x, 3);
    expect(selfX()).toBeCloseTo(hp.x, 3);
  });
});

describe('水球與場地效果的同步', () => {
  it('客戶端看得到房主丟出的水球，以及豪雨的範圍', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('balloon');
    net.flush();
    host.start();
    net.flush();
    const me = host.game!.players[0];
    me.ult = 1;
    host.tick({ ...IDLE_INPUT, fire: true, ult: true, aim: 0, aimDist: 250 });
    net.flush();
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    const v = clients[0].view(0)!;
    expect(v.balloons.length).toBeGreaterThan(0);
    expect(v.balloons.some((b) => !b.falling)).toBe(true);
    expect(v.zones).toHaveLength(1);
    expect(v.zones[0]).toMatchObject({ kind: 'rain', r: host.game!.zones[0].r });
  });
});

describe('水柱角度的同步', () => {
  it('其他玩家的水柱角度從快照取得；自己的水柱角度本地預測，和房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('hose');
    clients[0].pickWeapon('hose');
    net.flush();
    host.start();
    net.flush();
    const c = clients[0];
    const hostSelf = () => host.game!.players.find((p) => p.id === 'h')!;
    const hostClient = () => host.game!.players.find((p) => p.id === c.selfId)!;
    const fire = (aim: number) => {
      c.tick(move({ fire: true, aim }));
      net.flush();
      host.tick({ ...IDLE_INPUT, fire: true, aim });
      net.flush();
    };
    for (let i = 0; i < 6; i++) fire(0);
    for (let i = 0; i < 4; i++) fire(Math.PI / 2);
    const v = c.view(0)!;
    const remote = v.players.find((p) => p.id === 'h')!;
    const self = v.players.find((p) => p.id === c.selfId)!;
    expect(hostSelf().beamAim).toBeGreaterThan(0.2);
    expect(hostSelf().beamAim).toBeLessThan(Math.PI / 2 - 0.2);
    expect(remote.beamAim).toBeCloseTo(hostSelf().beamAim, 1);
    expect(self.beamAim).toBeCloseTo(hostClient().beamAim, 2); // 快照的角度取到 0.001
  });
});

describe('水柱角度在沒水時的同步', () => {
  it('沒水時水柱方向直接跟著瞄準，客戶端的預測和房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    clients[0].pickWeapon('hose');
    net.flush();
    host.start();
    net.flush();
    const c = clients[0];
    const hostClient = () => host.game!.players.find((p) => p.id === c.selfId)!;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients, [{ fire: true, aim: 0 }]);
    hostClient().water = 0;
    for (let i = 0; i < 4; i++) tickAll(net, host, clients, [{ fire: true, aim: Math.PI / 2 }]);
    const self = c.view(0)!.players.find((p) => p.id === c.selfId)!;
    expect(hostClient().beamAim).toBeCloseTo(Math.PI / 2, 5);
    expect(self.beamAim).toBeCloseTo(hostClient().beamAim, 2);
    expect(self.spraying).toBe(false);
  });
});

describe('晨霧與減速的同步', () => {
  it('客戶端看得到房主放的晨霧，以及霧裡減速中的怪物', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('mister');
    net.flush();
    host.start();
    net.flush();
    const game = host.game!;
    const me = game.players[0];
    me.ult = 1;
    host.tick({ ...IDLE_INPUT, ult: true, aim: 0, aimDist: 300 });
    net.flush();
    const z = game.zones[0];
    addEnemy(game, 'spitter', z.x + 20, z.y);
    addEnemy(game, 'spitter', z.x + z.r + 200, z.y);
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    const v = clients[0].view(0)!;
    expect(v.zones).toHaveLength(1);
    expect(v.zones[0]).toMatchObject({ kind: 'fog', r: z.r });
    const slows = v.enemies.map((e) => e.slow).sort();
    expect(slows).toEqual([0, 0.5]);
  });
});

describe('藤蔓牢籠的同步', () => {
  it('客戶端看得到被定身、易傷的怪物，以及被禁止生怪的巢穴', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('blower');
    net.flush();
    host.start();
    net.flush();
    const game = host.game!;
    const me = game.players[0];
    const nest = game.nests[0];
    me.x = nest.x;
    me.y = nest.y + 200;
    me.ult = 1;
    addEnemy(game, 'spitter', nest.x + 60, nest.y);
    host.tick({ ...IDLE_INPUT, ult: true, aim: -Math.PI / 2, aimDist: 200 });
    net.flush();
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    const v = clients[0].view(0)!;
    expect(v.enemies[0]).toMatchObject({ rooted: true, vulnerable: true });
    expect(v.nests.find((n) => n.id === nest.id)!.noSpawn).toBe(true);
    expect(v.nests.filter((n) => n.noSpawn)).toHaveLength(1);
  });
});

describe('自身強化的同步', () => {
  it('客戶端看得到其他玩家身上的強化效果和剩餘時間', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('jet');
    net.flush();
    host.start();
    net.flush();
    host.game!.players[0].ult = 1;
    host.tick({ ...IDLE_INPUT, ult: true });
    net.flush();
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    const remote = clients[0].view(0)!.players.find((p) => p.id === 'h')!;
    expect(remote.buff?.kind).toBe('torrent');
    expect(remote.buff!.left).toBeGreaterThan(5);
    expect(remote.buff!.left).toBeLessThanOrEqual(6);
  });
});

describe('花海疾走的預測', () => {
  function sprintSetup() {
    const { net, host, clients } = setup(['小明']);
    clients[0].pickWeapon('seeder');
    net.flush();
    host.start();
    net.flush();
    const c = clients[0];
    const hostClient = () => host.game!.players.find((p) => p.id === c.selfId)!;
    // 校正量會先變成視覺偏移再慢慢歸零；每次取位置都讓時間往前走很久，取歸零後的位置
    let now = 0;
    const selfX = () => c.view((now += 60_000))!.players.find((p) => p.id === c.selfId)!.x;
    selfX(); // 第一次取畫面只記下時間，之後才會讓偏移歸零
    return { net, host, c, hostClient, selfX };
  }

  it('有延遲時，強化由房主施放；客戶端從快照得知後校正，位置和房主一致', () => {
    const { net, host, c, hostClient, selfX } = sprintSetup();
    hostClient().ult = 1;
    c.tick(move({ mx: 1, ult: true }));
    for (let i = 0; i < 6; i++) c.tick(move({ mx: 1 })); // 輸入還沒送到房主
    net.flush();
    for (let i = 0; i < 2; i++) host.tick(IDLE_INPUT); // 房主施放強化，快照帶回強化狀態
    net.flush();
    expect(hostClient().buff?.kind).toBe('sprint');
    const predicted = selfX(); // 用快照的強化狀態重播剩下的輸入
    for (let i = 0; i < 5; i++) host.tick(IDLE_INPUT);
    net.flush();
    expect(predicted).toBeCloseTo(hostClient().x, 3);
    expect(selfX()).toBeCloseTo(hostClient().x, 3);
  });

  it('強化在重播途中結束時，客戶端預測和房主一致', () => {
    const { net, host, c, hostClient, selfX } = sprintSetup();
    hostClient().ult = 1;
    tickAll(net, host, [c], [{ ult: true }]);
    hostClient().buff!.left = 0.1; // 再 3 格就結束
    for (let i = 0; i < 8; i++) c.tick(move({ mx: 1 }));
    net.flush();
    host.tick(IDLE_INPUT);
    net.flush();
    host.tick(IDLE_INPUT); // 確保有快照
    net.flush();
    const predicted = selfX();
    for (let i = 0; i < 6; i++) host.tick(IDLE_INPUT);
    net.flush();
    expect(hostClient().buff).toBeNull();
    expect(predicted).toBeCloseTo(hostClient().x, 3);
    expect(selfX()).toBeCloseTo(hostClient().x, 3);
  });
});

describe('深根穿刺的預測', () => {
  it('有延遲時，衝刺由房主施放；客戶端從快照得知後校正，位置和房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    clients[0].pickWeapon('drill');
    net.flush();
    host.start();
    net.flush();
    const c = clients[0];
    const hostClient = () => host.game!.players.find((p) => p.id === c.selfId)!;
    let now = 0;
    const self = () => c.view((now += 60_000))!.players.find((p) => p.id === c.selfId)!;
    self();
    hostClient().ult = 1;
    c.tick(move({ ult: true, aim: -Math.PI / 2 }));
    for (let i = 0; i < 6; i++) c.tick(move({ mx: 1 })); // 衝刺期間的移動輸入會被忽略
    net.flush();
    for (let i = 0; i < 2; i++) host.tick(IDLE_INPUT); // 房主施放並開始衝刺
    net.flush();
    expect(hostClient().dash).not.toBeNull();
    const predicted = self();
    for (let i = 0; i < 5; i++) host.tick(IDLE_INPUT); // 處理完剩下的 5 個輸入（衝刺還在途中）
    net.flush();
    expect(predicted.x).toBeCloseTo(hostClient().x, 3);
    expect(predicted.y).toBeCloseTo(hostClient().y, 3);
    expect(self().y).toBeCloseTo(hostClient().y, 3);
    for (let i = 0; i < 8; i++) tickAll(net, host, clients, [{ mx: 1 }]); // 衝刺結束，恢復走路
    expect(hostClient().dash).toBeNull();
    expect(self().x).toBeCloseTo(hostClient().x, 3);
    expect(self().y).toBeCloseTo(hostClient().y, 3);
  });

  it('客戶端看得到衝刺中的無敵，以及停擺中的巢穴', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('drill');
    net.flush();
    host.start();
    net.flush();
    const game = host.game!;
    const me = game.players[0];
    const nest = game.nests[1];
    me.x = nest.x;
    me.y = nest.y + 150;
    me.ult = 1;
    host.tick({ ...IDLE_INPUT, ult: true, aim: -Math.PI / 2 });
    net.flush();
    host.tick(IDLE_INPUT);
    net.flush();
    expect(clients[0].view(0)!.players.find((p) => p.id === 'h')!.invulnerable).toBe(true);
    for (let i = 0; i < 6; i++) tickAll(net, host, clients);
    const v = clients[0].view(0)!;
    expect(v.nests.find((n) => n.id === nest.id)!.stalled).toBe(true);
    expect(v.nests.filter((n) => n.stalled)).toHaveLength(1);
  });
});

describe('露珠瓶的同步', () => {
  it('客戶端看得到飛行中的水泡；結算時所有人收到的結果都帶有治療統計', () => {
    const { net, host, clients } = setup(['小明', '小華']);
    host.pickWeapon('dew');
    net.flush();
    host.start();
    net.flush();
    const game = host.game!;
    const [me, mate, other] = game.players;
    other.y -= 300; // 出生點在房主右邊，先移開，免得水泡先打到他
    mate.x = me.x + 150;
    mate.y = me.y;
    mate.hp = 40;
    mate.sinceHurt = 0;
    host.tick({ ...IDLE_INPUT, fire: true, aim: 0 });
    net.flush();
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    expect(clients[0].view(0)!.bubbles.length).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) tickAll(net, host, clients);
    const healed = me.stats.healed;
    expect(healed).toBeGreaterThan(0);
    game.timeLeft = 0.05;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    for (const c of clients) {
      expect(c.result!.players[0].stats.healed).toBe(healed);
      expect(c.result!.players[1].stats.healed).toBe(0);
    }
  });
});

describe('向日葵哨兵的同步', () => {
  it('客戶端看得到向日葵、它的血量和噴水方向；被打死後消失', () => {
    const { net, host, clients } = setup(['小明']);
    host.pickWeapon('spritzer');
    net.flush();
    host.start();
    net.flush();
    const game = host.game!;
    const me = game.players[0];
    me.ult = 1;
    host.tick({ ...IDLE_INPUT, ult: true, aim: 0, aimDist: 200 });
    net.flush();
    const flower = game.summons[0];
    flower.hp = 77;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    const seen = clients[0].view(0)!.summons;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: 'sunflower', hp: 77, maxHp: WEAPONS.spritzer.ult.hp, owner: me.id });
    expect(seen[0].x).toBeCloseTo(flower.x, 0);
    expect(seen[0].firing).toBe(false);
    flower.hp = 1;
    addEnemy(game, 'bug', flower.x + 20, flower.y).hp = 99999;
    for (let i = 0; i < 30; i++) tickAll(net, host, clients);
    expect(game.summons).toHaveLength(0);
    expect(clients[0].view(0)!.summons).toHaveLength(0);
  });
});

describe('對局同步', () => {
  it('房主開始後，所有客戶端進入對局，初始地面與房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    const c = clients[0];
    expect(c.phase).toBe('playing');
    expect(Array.from(c.ground!.cells)).toEqual(Array.from(host.game!.ground.cells));
    expect(c.view(0)!.players.map((p) => p.name)).toEqual(['房主', '小明']);
  });

  it('客戶端的輸入會進到房主的模擬，預測位置與房主一致', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    const c = clients[0];
    const hostPlayer = () => host.game!.players.find((p) => p.id === c.selfId)!;
    const x0 = hostPlayer().x;
    for (let i = 0; i < 20; i++) tickAll(net, host, clients, [{ mx: 1 }]);
    expect(hostPlayer().x).toBeGreaterThan(x0 + 50);
    const self = c.view(0)!.players.find((p) => p.id === c.selfId)!;
    expect(self.x).toBeCloseTo(hostPlayer().x, 3);
    expect(self.y).toBeCloseTo(hostPlayer().y, 3);
  });

  it('有延遲時客戶端會先預測移動，房主追上後兩邊一致', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    const c = clients[0];
    const selfX = () => c.view(0)!.players.find((p) => p.id === c.selfId)!.x;
    const x0 = selfX();
    for (let i = 0; i < 5; i++) c.tick(move({ mx: 1 })); // 輸入還沒送到房主
    expect(selfX()).toBeGreaterThan(x0 + 20);
    net.flush();
    for (let i = 0; i < 5; i++) host.tick(IDLE_INPUT);
    net.flush();
    const hp = host.game!.players.find((p) => p.id === c.selfId)!;
    expect(selfX()).toBeCloseTo(hp.x, 3);
  });

  it('房主的地面變化會同步到客戶端', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    for (let i = 0; i < 45; i++) {
      clients[0].tick(move({ fire: true, aim: -Math.PI / 2 }));
      net.flush();
      host.tick(move({ fire: true, aim: 0 }));
      net.flush();
    }
    for (let i = 0; i < 10; i++) tickAll(net, host, clients);
    const g = host.game!.ground;
    expect(g.purifiedCount).toBeGreaterThan(200);
    expect(Array.from(clients[0].ground!.cells)).toEqual(Array.from(g.cells));
  });

  it('快照頻率約為每秒 20 次', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    let snaps = 0;
    clients[0].onSnapshot = () => snaps++;
    for (let i = 0; i < CONFIG.tickRate; i++) {
      host.tick(IDLE_INPUT);
      net.flush();
    }
    expect(snaps).toBe(CONFIG.snapshotRate);
  });

  it('客戶端在對局中斷線，房主把他的角色移除，遊戲繼續', () => {
    const { net, host, clients } = setup(['小明', '小華']);
    host.start();
    net.flush();
    clients[0].close();
    net.flush();
    host.tick(IDLE_INPUT);
    net.flush();
    expect(host.game!.players.map((p) => p.name)).toEqual(['房主', '小華']);
    expect(host.phase).toBe('playing');
    expect(clients[1].view(0)!.players.map((p) => p.name)).toEqual(['房主', '小華']);
  });

  it('房主斷線，客戶端回到主選單並得知房主離開', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    host.close();
    net.flush();
    expect(clients[0].phase).toBe('closed');
    expect(clients[0].closedReason).toBe('host-left');
  });
});

describe('結算', () => {
  it('時間到後所有人收到同一份結算，房主可以帶大家回大廳再來一場', () => {
    const { net, host, clients } = setup(['小明']);
    host.start();
    net.flush();
    host.game!.timeLeft = 0.05;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    expect(host.phase).toBe('results');
    expect(clients[0].phase).toBe('results');
    expect(clients[0].result).toEqual(host.result);
    expect(clients[0].result!.players.map((p) => p.name)).toEqual(['房主', '小明']);

    host.backToLobby();
    net.flush();
    expect(host.phase).toBe('lobby');
    expect(clients[0].phase).toBe('lobby');
    host.start();
    net.flush();
    expect(clients[0].phase).toBe('playing');
  });
});

describe('不可信的客戶端訊息', () => {
  it('格式錯誤或數值異常的輸入不會弄壞房主的模擬', () => {
    const net = new MemoryNetwork();
    const endpoint = net.listen();
    const host = new HostSession(endpoint, '房主', { seed: 1 });
    const evil: Link = net.connect(endpoint);
    evil.send({ t: 'hello', name: { x: 1 }, v: APP_VERSION, w: 'balloon' });
    net.flush();
    host.start();
    net.flush();
    const bad = [null, 42, { t: 'input' }, { t: 'input', i: null }, { t: 'input', i: { mx: NaN, my: 'x', aim: Infinity, seq: 'z', fire: 1 } }];
    expect(() => {
      for (const m of bad) evil.send(m);
      net.flush();
      for (let i = 0; i < 10; i++) host.tick(IDLE_INPUT);
    }).not.toThrow();
    const odd = [NaN, Infinity, -Infinity, 1e308, -50, '300', null];
    expect(() => {
      for (const d of odd) evil.send({ t: 'input', i: { seq: 99, mx: 0, my: 0, aim: 0, aimDist: d, fire: true, ult: true } });
      net.flush();
      for (let i = 0; i < 60; i++) host.tick(IDLE_INPUT);
    }).not.toThrow();
    const p = host.game!.players.find((x) => x.id !== 'h')!;
    expect(p.name).toBe('園丁');
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.lastSeq)).toBe(true);
    expect(host.game!.ground.purifiedCount).toBeGreaterThan(0);
    expect(host.game!.projectiles.every((d) => Number.isFinite(d.x) && Number.isFinite(d.y))).toBe(true);
  });
});

describe('結算中有人離開', () => {
  it('其他客戶端仍停在結算階段，直到房主真的回到大廳', () => {
    const { net, host, clients } = setup(['小明', '小華']);
    host.start();
    net.flush();
    host.game!.timeLeft = 0.05;
    for (let i = 0; i < 3; i++) tickAll(net, host, clients);
    clients[0].close();
    net.flush();
    expect(host.phase).toBe('results');
    expect(clients[1].phase).toBe('results');
    expect(clients[1].lobby.map((p) => p.name)).toEqual(['房主', '小華']);
    host.backToLobby();
    net.flush();
    expect(clients[1].phase).toBe('lobby');
  });
});
