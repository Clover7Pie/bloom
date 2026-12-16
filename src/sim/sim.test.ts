import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import { addEnemy, createGame, starsFor, step } from './sim';
import { PURIFIED, WITHERED } from './ground';
import { makeMap, MAIN_MAP } from './map';
import { IDLE_INPUT, type GameState, type PlayerInput, type PlayerSlot } from './types';

const DT_TICKS = (sec: number) => Math.round(sec * CONFIG.tickRate);
const one: PlayerSlot[] = [{ id: 'a', name: '阿花', color: 0, weapon: 'can' }];

function input(p: Partial<PlayerInput>): PlayerInput {
  return { ...IDLE_INPUT, ...p };
}

function run(state: GameState, ticks: number, inputs: Record<string, PlayerInput> = {}) {
  for (let i = 0; i < ticks; i++) step(state, inputs);
}

/** 空曠的測試地圖：沒有巢穴，出生點在左側。 */
function openGame(players = one) {
  const map = makeMap({ width: 1600, height: 800, spawn: { x: 200, y: 400, radius: 100 } });
  return createGame({ players, seed: 1, map });
}

describe('開局', () => {
  it('玩家出現在出生點，出生點周圍已經是淨化地，其他地方是枯土', () => {
    const s = createGame({ players: one, seed: 1 });
    const p = s.players[0];
    expect(Math.hypot(p.x - MAIN_MAP.spawn.x, p.y - MAIN_MAP.spawn.y)).toBeLessThan(MAIN_MAP.spawn.radius);
    expect(s.ground.at(MAIN_MAP.spawn.x, MAIN_MAP.spawn.y)).toBe(PURIFIED);
    expect(s.ground.at(1024, 700)).toBe(WITHERED);
    expect(s.nests).toHaveLength(3);
    expect(s.timeLeft).toBe(CONFIG.matchDuration);
    expect(p.hp).toBe(CONFIG.maxHp);
    expect(p.water).toBe(CONFIG.waterMax);
  });
});

describe('噴灑', () => {
  it('按住噴灑會把瞄準方向的地面淨化，並消耗生命水', () => {
    const s = openGame();
    const before = s.ground.purifiedCount;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    const p = s.players[0];
    expect(s.ground.purifiedCount).toBeGreaterThan(before + 30);
    // 噴灑射程末端（右方約 200px）已被淨化，左方遠處沒有
    expect(s.ground.at(p.x + CONFIG.sprayRange - 10, p.y)).toBe(PURIFIED);
    expect(s.ground.at(p.x - 180, p.y)).toBe(WITHERED);
    expect(p.water).toBeLessThan(CONFIG.waterMax - 5);
    expect(p.stats.purified).toBeGreaterThan(30);
  });

  it('生命水用完就噴不出來', () => {
    const s = openGame();
    s.players[0].water = 0;
    const before = s.ground.purifiedCount;
    run(s, 3, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.5));
    expect(s.ground.purifiedCount).toBe(before);
  });

  it('淨化地面會累積大絕', () => {
    const s = openGame();
    run(s, DT_TICKS(2), { a: input({ fire: true, aim: 0.3 }) });
    expect(s.players[0].ult).toBeGreaterThan(0);
  });
});

describe('移動與潛入', () => {
  /** 讓玩家從 (x,y) 往右走 sec 秒，回傳移動距離。 */
  function walk(s: GameState, x: number, y: number, sec: number, extra: Partial<PlayerInput> = {}) {
    const p = s.players[0];
    p.x = x;
    p.y = y;
    run(s, DT_TICKS(sec), { a: input({ mx: 1, ...extra }) });
    return p.x - x;
  }

  it('在枯土上走得比在淨化地上慢', () => {
    const s = openGame();
    s.ground.paint(800, 200, 300, PURIFIED);
    const onGreen = walk(s, 700, 200, 0.5);
    const onDry = walk(s, 700, 650, 0.5);
    expect(onGreen).toBeCloseTo(CONFIG.speedNormal * 0.5, 0);
    expect(onDry).toBeCloseTo(CONFIG.speedWithered * 0.5, 0);
  });

  it('在淨化地上按住潛入：移動更快、不能噴、生命水快速回復', () => {
    const s = openGame();
    s.ground.paint(800, 200, 300, PURIFIED);
    s.players[0].water = 10;
    const before = s.ground.purifiedCount;
    const dist = walk(s, 700, 200, 0.5, { sub: true, fire: true });
    const p = s.players[0];
    expect(p.submerged).toBe(true);
    expect(dist).toBeCloseTo(CONFIG.speedSubmerged * 0.5, 0);
    expect(s.ground.purifiedCount).toBe(before);
    expect(p.water).toBeCloseTo(10 + CONFIG.waterRefillSubmerged * 0.5, 0);
  });

  it('在枯土上按潛入沒有效果', () => {
    const s = openGame();
    walk(s, 700, 650, 0.2, { sub: true });
    expect(s.players[0].submerged).toBe(false);
  });

  it('走出淨化地就會自動現身', () => {
    const s = openGame();
    s.ground.paint(700, 200, 40, PURIFIED);
    walk(s, 700, 200, 1, { sub: true });
    expect(s.players[0].submerged).toBe(false);
  });

  it('牆壁會擋住移動，也不能走出地圖', () => {
    const map = makeMap({
      width: 800,
      height: 400,
      spawn: { x: 100, y: 200, radius: 0 },
      obstacles: [{ x: 300, y: 0, w: 32, h: 400, kind: 'wall' }],
    });
    const s = createGame({ players: one, seed: 1, map });
    run(s, DT_TICKS(3), { a: input({ mx: 1 }) });
    expect(s.players[0].x).toBeLessThanOrEqual(300 - CONFIG.playerRadius + 0.01);
    run(s, DT_TICKS(3), { a: input({ mx: -1, my: -1 }) });
    expect(s.players[0].x).toBeGreaterThanOrEqual(CONFIG.playerRadius - 0.01);
    expect(s.players[0].y).toBeGreaterThanOrEqual(CONFIG.playerRadius - 0.01);
  });
});

describe('枯萎之巢', () => {
  function nestGame(players = one) {
    const map = makeMap({
      width: 1600,
      height: 800,
      spawn: { x: 100, y: 400, radius: 60 },
      nests: [{ x: 800, y: 400 }],
    });
    return createGame({ players, seed: 7, map });
  }

  it('巢穴會讓附近的淨化地慢慢回長成枯土', () => {
    const s = nestGame();
    s.ground.paint(800, 400, 300, PURIFIED);
    const before = s.ground.purifiedCount;
    run(s, DT_TICKS(10));
    expect(s.ground.purifiedCount).toBeLessThan(before - 20);
    // 巢穴範圍外的淨化地不受影響（出生點）
    expect(s.ground.at(100, 400)).toBe(PURIFIED);
  });

  it('會定期生出怪物，數量有上限', () => {
    const s = nestGame();
    run(s, DT_TICKS(CONFIG.nestSpawnFirstDelay + 0.1));
    expect(s.enemies.length).toBe(1);
    run(s, DT_TICKS(60));
    expect(s.enemies.length).toBe(CONFIG.difficulty[0].spawnCap);
  });

  it('噴灑打到巢穴會扣血，打掉後周圍一次淨化，而且不再回長', () => {
    const s = nestGame();
    const nest = s.nests[0];
    nest.hp = 30;
    const p = s.players[0];
    p.x = 690;
    p.y = 400;
    run(s, DT_TICKS(1.5), { a: input({ fire: true, aim: 0 }) });
    expect(nest.alive).toBe(false);
    expect(p.stats.nestDamage).toBeGreaterThanOrEqual(30);
    expect(s.events.some((e) => e.type === 'nestDestroyed')).toBe(true);
    expect(s.ground.at(800, 400 - CONFIG.nestBurstRadius + 20)).toBe(PURIFIED);
    const after = s.ground.purifiedCount;
    s.enemies.length = 0; // 排除怪物的影響，只看巢穴本身
    run(s, DT_TICKS(10));
    expect(s.ground.purifiedCount).toBe(after);
  });

  it('人數越多，巢穴血量越高、怪物上限越多', () => {
    const four: PlayerSlot[] = [0, 1, 2, 3].map((i) => ({ id: `p${i}`, name: `P${i}`, color: i, weapon: 'can' }));
    const solo = nestGame(one);
    const squad = nestGame(four);
    expect(squad.nests[0].maxHp).toBeGreaterThan(solo.nests[0].maxHp);
    expect(squad.difficulty.spawnCap).toBeGreaterThan(solo.difficulty.spawnCap);
  });
});

describe('怪物與玩家血量', () => {
  function arena() {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 } });
    return createGame({ players: one, seed: 3, map });
  }

  it('枯萎蟲會追看得見的玩家，碰到就扣血', () => {
    const s = arena();
    const p = s.players[0];
    p.x = 600;
    p.y = 400;
    const bug = addEnemy(s, 'bug', 850, 400);
    run(s, DT_TICKS(2.5));
    expect(Math.hypot(bug.x - p.x, bug.y - p.y)).toBeLessThan(CONFIG.bugRadius + CONFIG.playerRadius + 10);
    expect(p.hp).toBeLessThan(CONFIG.maxHp);
    expect(s.events.some((e) => e.type === 'playerHurt')).toBe(true);
  });

  it('枯萎蟲被牆擋住時會繞過去', () => {
    const map = makeMap({
      width: 1200,
      height: 800,
      spawn: { x: 100, y: 700, radius: 0 },
      obstacles: [{ x: 400, y: 384, w: 240, h: 32, kind: 'wall' }],
    });
    const s = createGame({ players: one, seed: 3, map });
    const p = s.players[0];
    p.x = 520;
    p.y = 520; // 牆的下方
    const bug = addEnemy(s, 'bug', 520, 250); // 牆的上方，正對著玩家
    run(s, DT_TICKS(6));
    expect(Math.hypot(bug.x - p.x, bug.y - p.y)).toBeLessThan(CONFIG.bugRadius + CONFIG.playerRadius + 10);
  });

  it('玩家潛入時枯萎蟲看不到他，改去破壞附近的淨化地', () => {
    const s = arena();
    const p = s.players[0];
    p.x = 600;
    p.y = 400;
    s.ground.paint(600, 400, 120, PURIFIED);
    s.ground.paint(950, 250, 60, PURIFIED); // 另一塊淨化地
    const before = s.ground.purifiedCount;
    addEnemy(s, 'bug', 850, 400);
    run(s, DT_TICKS(4), { a: input({ sub: true }) });
    expect(p.hp).toBe(CONFIG.maxHp);
    expect(s.ground.purifiedCount).toBeLessThan(before);
  });

  it('枯萎蟲走過的淨化地會變回枯土', () => {
    const s = arena();
    s.ground.paint(800, 400, 100, PURIFIED);
    const bug = addEnemy(s, 'bug', 800, 400);
    s.players[0].submerged = false;
    s.players[0].x = 1500; // 太遠，不會被追
    run(s, 2);
    expect(s.ground.at(bug.x, bug.y)).toBe(WITHERED);
  });

  it('孢子噴吐者會朝射程內的玩家吐孢子，落點變枯土並造成傷害', () => {
    const s = arena();
    const p = s.players[0];
    p.x = 600;
    p.y = 400;
    s.ground.paint(600, 400, 80, PURIFIED);
    addEnemy(s, 'spitter', 850, 400);
    run(s, DT_TICKS(CONFIG.spitterCooldown + 1.5));
    expect(s.events.some((e) => e.type === 'sporeLand')).toBe(true);
    expect(p.hp).toBeLessThan(CONFIG.maxHp);
    expect(s.ground.at(600, 400)).toBe(WITHERED);
  });

  it('噴灑可以打倒怪物，並記入擊倒數', () => {
    const s = arena();
    const p = s.players[0];
    p.x = 600;
    p.y = 400;
    addEnemy(s, 'spitter', 720, 400);
    run(s, DT_TICKS(2), { a: input({ fire: true, aim: 0 }) });
    expect(s.enemies).toHaveLength(0);
    expect(p.stats.kills).toBe(1);
  });

  it('血量歸零會倒地，幾秒後在出生點滿血復活', () => {
    const s = arena();
    const p = s.players[0];
    p.x = 600;
    p.y = 400;
    p.hp = 5;
    addEnemy(s, 'bug', 625, 400);
    run(s, DT_TICKS(1));
    expect(p.downed).toBe(true);
    expect(p.stats.downs).toBe(1);
    s.enemies.length = 0;
    run(s, DT_TICKS(CONFIG.respawnTime + 0.2));
    expect(p.downed).toBe(false);
    expect(p.hp).toBe(CONFIG.maxHp);
    expect(Math.hypot(p.x - 100, p.y - 400)).toBeLessThan(60);
  });

  it('一段時間沒受傷會自動回血', () => {
    const s = arena();
    const p = s.players[0];
    p.hp = 40;
    p.sinceHurt = 0;
    run(s, DT_TICKS(CONFIG.regenDelay - 0.5));
    expect(p.hp).toBe(40);
    run(s, DT_TICKS(2));
    expect(p.hp).toBeGreaterThan(60);
  });
});

describe('大絕：生命綻放', () => {
  function ultGame() {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 900, y: 400 }] });
    const s = createGame({ players: one, seed: 5, map });
    const p = s.players[0];
    p.x = 760;
    p.y = 400;
    return { s, p };
  }

  it('還沒集滿時按下沒有效果', () => {
    const { s, p } = ultGame();
    p.ult = 0.9;
    const before = s.ground.purifiedCount;
    step(s, { a: input({ ult: true }) });
    expect(p.ult).toBeCloseTo(0.9);
    expect(s.ground.purifiedCount).toBe(before);
  });

  it('集滿後施放：大範圍淨化、打傷並震退怪物、傷到巢穴，然後歸零', () => {
    const { s, p } = ultGame();
    p.ult = 1;
    const bug = addEnemy(s, 'bug', 700, 400);
    bug.hp = 999;
    const nestHp = s.nests[0].hp;
    step(s, { a: input({ ult: true }) });
    expect(p.ult).toBe(0);
    expect(s.ground.at(760, 400 - CONFIG.ultRadius + 20)).toBe(PURIFIED);
    expect(bug.hp).toBeLessThanOrEqual(999 - CONFIG.ultDamage);
    expect(bug.vx).toBeLessThan(0); // 往左被震開
    expect(s.nests[0].hp).toBe(nestHp - CONFIG.ultNestDamage);
    expect(s.events.some((e) => e.type === 'ult')).toBe(true);
  });
});

describe('對局結束與計分', () => {
  it('淨化率決定星數：未滿 70% 失敗，70/80/90% 分別 1/2/3 星', () => {
    expect(starsFor(0.69)).toBe(0);
    expect(starsFor(0.7)).toBe(1);
    expect(starsFor(0.84)).toBe(2);
    expect(starsFor(0.9)).toBe(3);
  });

  it('時間到就結束對局，結算全隊淨化率、星數與個人數據', () => {
    const map = makeMap({ width: 320, height: 320, spawn: { x: 160, y: 160, radius: 0 } });
    const s = createGame({ players: one, seed: 1, map });
    s.ground.paint(160, 160, 400, PURIFIED); // 整張地圖淨化
    s.players[0].stats.kills = 3;
    run(s, DT_TICKS(CONFIG.matchDuration) + 5);
    expect(s.phase).toBe('ended');
    expect(s.timeLeft).toBe(0);
    expect(s.result).toMatchObject({ coverage: 1, stars: 3, cleared: true });
    expect(s.result!.players[0]).toMatchObject({ id: 'a', name: '阿花', stats: { kills: 3 } });
    expect(s.events.some((e) => e.type === 'end')).toBe(true);
  });

  it('時間到時淨化不足就是失敗', () => {
    const s = openGame();
    s.timeLeft = 0.01;
    run(s, 2);
    expect(s.result).toMatchObject({ stars: 0, cleared: false });
  });
});
