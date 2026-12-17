import { describe, expect, it } from 'vitest';
import { CONFIG, WEAPON_IDS, WEAPONS } from '../config';
import { createDemo, DEMO_MATE_ID, DEMO_SCRIPTS, hasDemo, ULT_SETTLE_SECONDS, type Demo } from './demo';
import type { GameEvent } from './types';

/** 推進到這一輪結束（停在最後一格，還沒重置），順便收集這一輪發出的事件。 */
function runOneCycle(demo: Demo): GameEvent[] {
  const events: GameEvent[] = [];
  const limit = 60 * CONFIG.tickRate; // 防呆：一輪不該超過 60 秒
  for (let i = 0; i < limit && !demo.finished; i++) {
    demo.step();
    events.push(...demo.drainEvents());
  }
  expect(demo.finished).toBe(true);
  return events;
}

const nestHp = (demo: Demo) => demo.game.nests.reduce((sum, n) => sum + n.hp, 0);

describe('噴壺的主武器示範', () => {
  it('跑完一輪後地面有被淨化，也打到了怪物', () => {
    const demo = createDemo('can', 'fire')!;
    const events = runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
    expect(events.some((e) => e.type === 'enemyHit')).toBe(true);
    expect(events.some((e) => e.type === 'enemyKilled')).toBe(true);
  });

  it('場上怪物被打死後會補上新的，一輪裡一直有東西可以打', () => {
    const demo = createDemo('can', 'fire')!;
    const initial = demo.game.enemies.length;
    let emptyTicks = 0;
    while (!demo.finished) {
      demo.step();
      if (demo.game.enemies.length === 0) emptyTicks++;
    }
    expect(initial).toBeGreaterThan(1);
    expect(emptyTicks).toBe(0);
  });
});

describe('噴壺的大絕示範', () => {
  it('開場大絕就是集滿的，一輪裡發出一次大絕施放事件並打到巢穴', () => {
    const demo = createDemo('can', 'ult')!;
    expect(demo.game.players[0].ult).toBe(1);
    const nestBefore = nestHp(demo);
    const events = runOneCycle(demo);
    const casts = events.filter((e) => e.type === 'ult');
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'can' });
    expect(nestHp(demo)).toBeLessThan(nestBefore);
  });

  it('效果結束後還會多停一下才算播完', () => {
    const demo = createDemo('can', 'ult')!;
    let castTick = -1;
    while (!demo.finished) {
      demo.step();
      if (castTick < 0 && demo.drainEvents().some((e) => e.type === 'ult')) castTick = demo.game.tick;
    }
    expect(castTick).toBeGreaterThan(0);
    expect((demo.game.tick - castTick) / CONFIG.tickRate).toBeGreaterThanOrEqual(ULT_SETTLE_SECONDS);
  });
});

describe('水球投擲器的示範', () => {
  it('主武器：水球打到巢穴，巢穴血量下降', () => {
    const demo = createDemo('balloon', 'fire')!;
    const nestBefore = nestHp(demo);
    const events = runOneCycle(demo);
    expect(events.some((e) => e.type === 'shot' && e.weapon === 'balloon')).toBe(true);
    expect(nestHp(demo)).toBeLessThan(nestBefore);
  });

  it('大絕：豪雨轟炸有施放事件，並把一大片枯土淨化', () => {
    const demo = createDemo('balloon', 'ult')!;
    const events = runOneCycle(demo);
    const casts = events.filter((e) => e.type === 'ult');
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'balloon' });
    // 水球雨半徑 180、18 顆水球：至少淨化 300 格（每格 16x16）
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(300);
    expect(events.filter((e) => e.type === 'splash').length).toBeGreaterThanOrEqual(18);
  });
});

describe('鑽根機的示範', () => {
  it('主武器：貼著巢穴猛鑽，巢穴血量下降', () => {
    const demo = createDemo('drill', 'fire')!;
    const nestBefore = nestHp(demo);
    runOneCycle(demo);
    expect(nestHp(demo)).toBeLessThan(nestBefore);
  });

  it('大絕：深根穿刺衝刺撞上巢穴，讓它停擺', () => {
    const demo = createDemo('drill', 'ult')!;
    const nestBefore = nestHp(demo);
    expect(demo.game.nests[0].stallLeft).toBe(0);
    const events = runOneCycle(demo);
    expect(events.filter((e) => e.type === 'ult')).toHaveLength(1);
    expect(events.some((e) => e.type === 'dashNest')).toBe(true);
    expect(demo.game.nests[0].stallLeft).toBeGreaterThan(0);
    expect(nestHp(demo)).toBeLessThan(nestBefore);
  });
});

describe('吹葉機的示範', () => {
  const distFromPlayer = (demo: Demo, id: number) => {
    const e = demo.game.enemies.find((q) => q.id === id)!;
    const p = demo.game.players[0];
    return Math.hypot(e.x - p.x, e.y - p.y);
  };

  it('場景裡有孢子噴吐者，才看得到吹散孢子', () => {
    expect(createDemo('blower', 'fire')!.game.enemies.some((e) => e.kind === 'spitter')).toBe(true);
    expect(createDemo('blower', 'ult')!.game.enemies.some((e) => e.kind === 'spitter')).toBe(true);
  });

  it('主武器：錐形強風把怪物推開，距離比一開始更遠', () => {
    const demo = createDemo('blower', 'fire')!;
    const bugs = demo.game.enemies.filter((e) => e.kind === 'bug').map((e) => e.id);
    const start = bugs.map((id) => distFromPlayer(demo, id));
    let farthest = 0;
    while (!demo.finished) {
      demo.step();
      bugs.forEach((id, i) => {
        if (demo.game.enemies.some((e) => e.id === id)) farthest = Math.max(farthest, distFromPlayer(demo, id) - start[i]);
      });
    }
    expect(farthest).toBeGreaterThan(40); // 怪物自己只會朝玩家靠近，變遠只可能是被吹的
  });

  it('主武器：吹散空中的孢子', () => {
    const demo = createDemo('blower', 'fire')!;
    const events = runOneCycle(demo);
    expect(events.some((e) => e.type === 'sporeShot')).toBe(true);
    expect(events.some((e) => e.type === 'sporeBlown')).toBe(true);
  });

  it('大絕：藤蔓牢籠有施放事件，施放後怪物被定身、定身期間動也不動', () => {
    const demo = createDemo('blower', 'ult')!;
    const events: GameEvent[] = [];
    const castTicks = Math.round(DEMO_SCRIPTS.blower!.ult.castAt * CONFIG.tickRate);
    for (let i = 0; i < castTicks + 3; i++) {
      demo.step();
      events.push(...demo.drainEvents());
    }
    expect(events.filter((e) => e.type === 'ult')).toHaveLength(1);
    expect(events.some((e) => e.type === 'vines')).toBe(true);
    const frozen = demo.game.enemies.map((e) => ({ id: e.id, x: e.x, y: e.y }));
    expect(frozen.length).toBeGreaterThanOrEqual(3);
    expect(demo.game.enemies.every((e) => e.rootLeft > 0)).toBe(true);
    runOneCycle(demo);
    expect(demo.game.enemies.every((e) => e.rootLeft > 0)).toBe(true); // 這一輪播完時定身還沒結束
    for (const f of frozen) {
      const e = demo.game.enemies.find((q) => q.id === f.id)!;
      expect([e.x, e.y]).toEqual([f.x, f.y]);
    }
  });
});

const mateOf = (demo: Demo) => demo.game.players.find((p) => p.id === DEMO_MATE_ID)!;

describe('露珠瓶的示範', () => {
  it('主武器：受傷的隊友被水泡打到，血量上升、水量補充', () => {
    const demo = createDemo('dew', 'fire')!;
    const before = { hp: mateOf(demo).hp, water: mateOf(demo).water };
    expect(before.hp).toBeLessThan(CONFIG.maxHp);
    const events = runOneCycle(demo);
    expect(events.some((e) => e.type === 'healed' && e.id === DEMO_MATE_ID)).toBe(true);
    expect(mateOf(demo).hp).toBeGreaterThan(before.hp);
    expect(mateOf(demo).water).toBeGreaterThan(before.water);
  });

  it('主武器：打到怪物會讓牠減速', () => {
    const demo = createDemo('dew', 'fire')!;
    let slowed = false;
    while (!demo.finished) {
      demo.step();
      if (demo.game.enemies.some((e) => e.slowLeft > 0)) slowed = true;
    }
    expect(slowed).toBe(true);
  });

  it('大絕：甘霖讓倒地的隊友在原地復活並回滿血', () => {
    const demo = createDemo('dew', 'ult')!;
    const mate = mateOf(demo);
    expect(mate.downed).toBe(true);
    const spot = { x: mate.x, y: mate.y };
    const events = runOneCycle(demo);
    expect(events.filter((e) => e.type === 'ult')).toHaveLength(1);
    expect(events.some((e) => e.type === 'playerRespawn' && e.id === DEMO_MATE_ID)).toBe(true);
    expect(mate.downed).toBe(false);
    expect(mate.hp).toBe(CONFIG.maxHp);
    expect(mate.x).toBe(spot.x);
    expect(mate.y).toBe(spot.y);
  });
});

describe('示範裡的隊友', () => {
  it('施放甘霖之前，倒地的隊友一直倒著，血量與水量都是初始值', () => {
    const demo = createDemo('dew', 'ult')!;
    const castTick = 0.5 * CONFIG.tickRate;
    for (let i = 0; i < castTick - 1; i++) demo.step(); // 大絕施放的前一格
    const mate = mateOf(demo);
    expect(mate.downed).toBe(true);
    expect(mate.hp).toBe(0);
    expect(mate.water).toBeLessThan(WEAPONS.can.waterMax);
  });

  it('旁邊有怪物在咬的隊友：沒被補給就不會掉血、不會倒地，也不會有受傷或倒地的事件', () => {
    // 臨時換掉噴壺的示範：隊友殘血、遠離玩家，旁邊有一隻蟲只會去咬他（蟲咬一口 18，隊友只剩 10 血）
    const original = DEMO_SCRIPTS.can!;
    DEMO_SCRIPTS.can = { ...original, bugs: [{ x: 470, y: 60 }], mate: { at: { x: 440, y: 60 }, hp: 10, water: 10 } };
    try {
      const demo = createDemo('can', 'fire')!;
      const mate = mateOf(demo);
      const events: GameEvent[] = [];
      let closest = Infinity;
      let everDowned = false;
      while (!demo.finished) {
        demo.step();
        events.push(...demo.drainEvents());
        everDowned ||= mate.downed;
        for (const e of demo.game.enemies) closest = Math.min(closest, Math.hypot(e.x - mate.x, e.y - mate.y));
      }
      expect(closest).toBeLessThan(CONFIG.bugRadius + CONFIG.playerRadius + 4); // 蟲確實貼到他身上、咬得到
      expect(mate.hp).toBe(10);
      expect(everDowned).toBe(false); // 整輪都沒倒過（不能只看最後：倒地的人 4 秒後會自己復活）
      expect(mate.water).toBe(10);
      expect(events.some((e) => (e.type === 'playerHurt' || e.type === 'playerDown') && e.id === DEMO_MATE_ID)).toBe(false);
    } finally {
      DEMO_SCRIPTS.can = original;
    }
  });

  it('隊友沒被補給時血量與水量維持原樣，不會自己回血回水', () => {
    const demo = createDemo('dew', 'fire')!;
    const before = { hp: mateOf(demo).hp, water: mateOf(demo).water };
    for (let i = 0; i < 8; i++) demo.step(); // 水泡還在路上（約 0.45 秒才會飄到隊友身上）
    expect(mateOf(demo).hp).toBe(before.hp);
    expect(mateOf(demo).water).toBe(before.water);
  });

  it('重置之後隊友回到初始狀態', () => {
    const demo = createDemo('dew', 'fire')!;
    const initial = { hp: mateOf(demo).hp, water: mateOf(demo).water, downed: mateOf(demo).downed };
    runOneCycle(demo);
    expect(mateOf(demo).hp).not.toBe(initial.hp);
    demo.reset();
    expect({ hp: mateOf(demo).hp, water: mateOf(demo).water, downed: mateOf(demo).downed }).toEqual(initial);
  });

  it('示範玩家還是 players[0]，沒有隊友的示範只有 1 位玩家', () => {
    expect(createDemo('can', 'fire')!.game.players).toHaveLength(1);
    const demo = createDemo('dew', 'fire')!;
    expect(demo.game.players).toHaveLength(2);
    expect(demo.game.players[0].id).not.toBe(DEMO_MATE_ID);
  });
});

describe('示範的重置與循環', () => {
  it.each(['fire', 'ult'] as const)('%s：重置後場景回到初始狀態，不會累積', (kind) => {
    const demo = createDemo('can', kind)!;
    const initial = {
      purified: demo.game.ground.purifiedCount,
      enemies: demo.game.enemies.map((e) => e.hp),
      nests: demo.game.nests.map((n) => n.hp),
      ult: demo.game.players[0].ult,
    };
    runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(initial.purified);
    demo.reset();
    expect(demo.game.tick).toBe(0);
    expect(demo.game.ground.purifiedCount).toBe(initial.purified);
    expect(demo.game.enemies.map((e) => e.hp)).toEqual(initial.enemies);
    expect(demo.game.nests.map((n) => n.hp)).toEqual(initial.nests);
    expect(demo.game.players[0].ult).toBe(initial.ult);
  });

  it('播完之後繼續推進會自動重置、重新開始', () => {
    const demo = createDemo('can', 'fire')!;
    runOneCycle(demo);
    expect(demo.cycle).toBe(0);
    demo.step();
    expect(demo.cycle).toBe(1);
    expect(demo.finished).toBe(false);
    expect(demo.game.tick).toBe(1);
  });

  it('每一輪長得一樣：第二輪的結果和第一輪相同', () => {
    const demo = createDemo('can', 'fire')!;
    runOneCycle(demo);
    const first = demo.game.ground.purifiedCount;
    demo.step(); // 播完後再推進一格就會重置、開始第二輪
    runOneCycle(demo);
    expect(demo.cycle).toBe(1);
    expect(demo.game.ground.purifiedCount).toBe(first);
  });

  it('起始地面全是枯土，場景有幾隻枯萎蟲和 1 個巢穴', () => {
    const demo = createDemo('can', 'fire')!;
    expect(demo.game.ground.purifiedCount).toBe(0);
    expect(demo.game.enemies.every((e) => e.kind === 'bug')).toBe(true);
    expect(demo.game.enemies.length).toBeGreaterThanOrEqual(2);
    expect(demo.game.nests).toHaveLength(1);
  });
});

describe('示範的獨立性', () => {
  it('兩段示範各自推進，互不影響', () => {
    const fire = createDemo('can', 'fire')!;
    const ult = createDemo('can', 'ult')!;
    for (let i = 0; i < 60; i++) fire.step();
    expect(ult.game.tick).toBe(0);
    expect(ult.game.ground.purifiedCount).toBe(0);
    expect(fire.game).not.toBe(ult.game);
  });

  it('變化的地面格子與事件取出後就清空', () => {
    const demo = createDemo('can', 'fire')!;
    for (let i = 0; i < 30; i++) demo.step();
    expect(demo.takeChangedCells().length).toBeGreaterThan(0);
    expect(demo.takeChangedCells()).toEqual([]);
    demo.drainEvents();
    expect(demo.drainEvents()).toEqual([]);
  });
});

describe('示範表', () => {
  it('10 把武器都有主武器與大絕示範', () => {
    for (const id of WEAPON_IDS) {
      expect(hasDemo(id), id).toBe(true);
      expect(createDemo(id, 'fire'), id).not.toBeNull();
      expect(createDemo(id, 'ult'), id).not.toBeNull();
    }
  });

  it('沒有腳本的武器沒有示範：hasDemo 為 false、createDemo 回傳 null', () => {
    const saved = DEMO_SCRIPTS.blower;
    delete DEMO_SCRIPTS.blower;
    try {
      expect(hasDemo('blower')).toBe(false);
      expect(createDemo('blower', 'fire')).toBeNull();
      expect(createDemo('blower', 'ult')).toBeNull();
      expect(hasDemo('can')).toBe(true);
    } finally {
      DEMO_SCRIPTS.blower = saved;
    }
  });

  it('每個指向型大絕示範，施放前至少有 1 秒讓畫面顯示落點預覽', () => {
    for (const id of WEAPON_IDS) {
      if (WEAPONS[id].castRange === 0) continue;
      expect(DEMO_SCRIPTS[id]!.ult.castAt, id).toBeGreaterThanOrEqual(1);
    }
  });
});

const killedCount = (events: GameEvent[]) => events.filter((e) => e.type === 'enemyKilled').length;
const hitCount = (events: GameEvent[]) => events.filter((e) => e.type === 'enemyHit').length;
const ultCasts = (events: GameEvent[]) => events.filter((e) => e.type === 'ult');

describe('澆花水管的主武器示範', () => {
  it('跑完一輪後地面有被淨化，也打到並打倒了怪物', () => {
    const demo = createDemo('hose', 'fire')!;
    const events = runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
    expect(hitCount(events)).toBeGreaterThan(0);
    expect(killedCount(events)).toBeGreaterThan(0);
  });

  it('瞄準方向突然轉向時，水柱會慢半拍：瞄準一轉過去，水柱落後很多，之後才慢慢追上', () => {
    const demo = createDemo('hose', 'fire')!;
    const p = demo.game.players[0];
    const lag = () => Math.abs(p.aim - p.beamAim);
    const tick = () => demo.step();
    // 推進到瞄準剛被甩到另一側的那一格（腳本把瞄準從 -0.6 甩到 +0.6，差 1.2 弧度）
    tick();
    const firstAim = p.aim;
    while (p.aim === firstAim) tick();
    expect(lag()).toBeGreaterThan(0.9); // 剛轉過去：水柱幾乎還在原處
    for (let i = 0; i < 3; i++) tick(); // 0.1 秒後
    expect(lag()).toBeGreaterThan(0.4); // 水柱追了一段，但還沒追上
    for (let i = 0; i < 15; i++) tick(); // 0.5 秒後
    expect(lag()).toBeLessThan(0.01); // 最後還是追上了
  });
});

describe('澆花水管的大絕示範', () => {
  it('發出一次大地脈流施放事件，整條路都被淨化', () => {
    const demo = createDemo('hose', 'ult')!;
    const events = runOneCycle(demo);
    const casts = ultCasts(events);
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'hose' });
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(150);
  });

  it('洪流把路上的怪物往兩側推開，而且怪物沒有被一下打死', () => {
    const demo = createDemo('hose', 'ult')!;
    const lineY = demo.game.players[0].y; // 大絕朝正右方，洪流中線就是玩家所在的水平線
    const lateral = () => Math.max(...demo.game.enemies.map((e) => Math.abs(e.y - lineY)));
    expect(lateral()).toBeLessThan(30); // 開場怪物都在洪流中線附近
    let widest = 0;
    while (!demo.finished) {
      demo.step();
      widest = Math.max(widest, lateral());
    }
    expect(widest).toBeGreaterThan(45); // 被推到洪流寬度（90）的一半之外
    expect(demo.game.enemies.length).toBeGreaterThanOrEqual(3);
  });
});

/** 推進到播完，回傳玩家每一格的位置（含開場位置）與每一格的移動速度（像素/秒）。 */
function trackPlayer(demo: Demo) {
  const p = demo.game.players[0];
  const path = [{ x: p.x, y: p.y }];
  const speeds: number[] = [];
  const events: GameEvent[] = [];
  while (!demo.finished) {
    const before = { x: p.x, y: p.y };
    demo.step();
    events.push(...demo.drainEvents());
    path.push({ x: p.x, y: p.y });
    speeds.push(Math.hypot(p.x - before.x, p.y - before.y) * CONFIG.tickRate);
  }
  return { path, speeds, events };
}

const insideScene = (demo: Demo, pt: { x: number; y: number }) => pt.x > 0 && pt.x < demo.size.width && pt.y > 0 && pt.y < demo.size.height;

describe('播種推車的主武器示範', () => {
  it('邊走邊撒：玩家一直在走，走過的地方被淨化，怪物被撒種打傷，而且不會走出場景', () => {
    const demo = createDemo('seeder', 'fire')!;
    const { path, events } = trackPlayer(demo);
    const start = path[0];
    expect(Math.max(...path.map((q) => Math.hypot(q.x - start.x, q.y - start.y)))).toBeGreaterThan(100);
    expect(path.every((q) => insideScene(demo, q))).toBe(true);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(150);
    expect(killedCount(events)).toBeGreaterThan(0);
  });

  it('示範一直有東西可以打：怪物被打倒後會補上新的', () => {
    const demo = createDemo('seeder', 'fire')!;
    let emptyTicks = 0;
    while (!demo.finished) {
      demo.step();
      if (demo.game.enemies.length === 0) emptyTicks++;
    }
    expect(emptyTicks).toBe(0);
  });
});

describe('播種推車的大絕示範', () => {
  it('發出一次花海疾走施放事件，疾走期間玩家比平常的移動速度快很多，而且不會跑出場景', () => {
    const demo = createDemo('seeder', 'ult')!;
    const { path, speeds, events } = trackPlayer(demo);
    const casts = ultCasts(events);
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'seeder' });
    // 在淨化地上、沒有疾走時，播種推車的最快速度約 195 像素/秒
    expect(Math.max(...speeds)).toBeGreaterThan(260);
    expect(path.every((q) => insideScene(demo, q))).toBe(true);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(300);
  });

  it('疾走時撞到怪物：怪物受傷，被撞飛出去', () => {
    const demo = createDemo('seeder', 'ult')!;
    const start = demo.game.enemies.map((e) => ({ x: e.x, y: e.y }));
    let maxHit = 0;
    let rammed = 0;
    while (!demo.finished) {
      demo.step();
      rammed += hitCount(demo.drainEvents());
      maxHit = Math.max(maxHit, ...demo.game.enemies.map((e) => Math.hypot(e.vx, e.vy)));
    }
    expect(rammed).toBeGreaterThanOrEqual(2);
    expect(maxHit).toBeGreaterThan(100); // 被撞飛的瞬間，怪物的速度遠高於自己走路的 125
    expect(demo.game.enemies.some((e) => e.hp < 55) || demo.game.enemies.length < start.length).toBe(true);
  });
});

describe('霧化噴頭的主武器示範', () => {
  it('跑完一輪後地面有被淨化，近身的怪物被水霧打到並被打倒', () => {
    const demo = createDemo('mister', 'fire')!;
    const events = runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
    expect(hitCount(events)).toBeGreaterThan(0);
    expect(killedCount(events)).toBeGreaterThan(0);
  });

  it('水霧是寬扇形：離玩家有一段距離、偏離瞄準線超過 0.3 弧度的怪物也會被打到', () => {
    const demo = createDemo('mister', 'fire')!;
    const p = demo.game.players[0];
    let widest = 0;
    while (!demo.finished) {
      demo.step();
      for (const e of demo.drainEvents()) {
        if (e.type !== 'enemyHit' || Math.hypot(e.x - p.x, e.y - p.y) < 60) continue; // 貼身的怪物身體很寬，看角度不準，只看遠一點的
        let off = Math.atan2(e.y - p.y, e.x - p.x) - p.aim;
        off = Math.atan2(Math.sin(off), Math.cos(off)); // 正規化到 [-π, π]
        widest = Math.max(widest, Math.abs(off));
      }
    }
    expect(widest).toBeGreaterThan(0.3);
  });
});

describe('霧化噴頭的大絕示範', () => {
  it('施放前面板就看得到落點：示範物件回報的瞄準點，就是之後晨霧放下的位置', () => {
    const demo = createDemo('mister', 'ult')!;
    const aim = demo.aimWorld;
    expect(aim).not.toBeNull();
    const p = demo.game.players[0];
    expect(aim!.x).toBeGreaterThan(p.x + 100); // 放在玩家前方一段距離，不是腳下
    runOneCycle(demo);
    const fog = demo.game.zones.find((z) => z.kind === 'fog')!;
    expect(fog).toBeDefined();
    expect(fog.x).toBeCloseTo(aim!.x, 5);
    expect(fog.y).toBeCloseTo(aim!.y, 5);
  });

  it('發出一次晨霧施放事件，霧裡的怪物被減速，地面被慢慢淨化', () => {
    const demo = createDemo('mister', 'ult')!;
    let slowed = 0;
    const events: GameEvent[] = [];
    while (!demo.finished) {
      demo.step();
      events.push(...demo.drainEvents());
      slowed = Math.max(slowed, demo.game.enemies.filter((e) => e.slow > 0).length);
    }
    const casts = ultCasts(events);
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'mister' });
    expect(slowed).toBeGreaterThanOrEqual(3);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(100);
  });
});

describe('高壓水槍的主武器示範', () => {
  it('跑完一輪後地面有被淨化，也打到並打倒了怪物', () => {
    const demo = createDemo('jet', 'fire')!;
    const events = runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
    expect(hitCount(events)).toBeGreaterThan(0);
    expect(killedCount(events)).toBeGreaterThan(0);
  });

  it('一般水彈只穿透 1 隻怪：打穿第一隻後還在飛，打到第二隻就消失，從來沒有同時打過 3 隻的水彈', () => {
    const demo = createDemo('jet', 'fire')!;
    let flyingAfterOne = 0;
    let mostHits = 0;
    while (!demo.finished) {
      demo.step();
      for (const b of demo.game.projectiles) {
        const n = b.hits?.length ?? 0;
        if (n === 1) flyingAfterOne++;
        mostHits = Math.max(mostHits, n);
      }
    }
    expect(flyingAfterOne).toBeGreaterThan(0);
    expect(mostHits).toBeLessThan(2); // 打到第二隻的那一格水彈就消失了，不會留在場上
  });
});

describe('高壓水槍的大絕示範', () => {
  it('發出一次激流穿透施放事件，射速比平常快很多', () => {
    const fire = createDemo('jet', 'fire')!;
    const shotsPerSecond = (demo: Demo, events: GameEvent[]) => events.filter((e) => e.type === 'shot').length / (demo.game.tick / CONFIG.tickRate);
    const fireRate = shotsPerSecond(fire, runOneCycle(fire));

    const ult = createDemo('jet', 'ult')!;
    const events = runOneCycle(ult);
    const casts = ultCasts(events);
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'jet' });
    expect(shotsPerSecond(ult, events)).toBeGreaterThan(fireRate * 1.5); // 整輪平均（含施放前與收尾的停頓）也明顯比較快
  });

  it('一發水彈穿透好幾隻怪，命中處爆開一圈淨化', () => {
    const demo = createDemo('jet', 'ult')!;
    let mostHits = 0;
    const events: GameEvent[] = [];
    while (!demo.finished) {
      demo.step();
      events.push(...demo.drainEvents());
      for (const b of demo.game.projectiles) mostHits = Math.max(mostHits, b.hits?.length ?? 0);
    }
    expect(mostHits).toBeGreaterThanOrEqual(3);
    expect(events.some((e) => e.type === 'splash')).toBe(true);
  });
});

describe('連發噴瓶的主武器示範', () => {
  it('跑完一輪後地面有被淨化，也打到並打倒了怪物', () => {
    const demo = createDemo('spritzer', 'fire')!;
    const events = runOneCycle(demo);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
    expect(hitCount(events)).toBeGreaterThan(0);
    expect(killedCount(events)).toBeGreaterThan(0);
  });

  it('散布很大：同一個瞄準方向射出的水滴，彈道角度分布超過 0.5 弧度', () => {
    const demo = createDemo('spritzer', 'fire')!;
    const seen = new Set<number>();
    const angles: number[] = [];
    while (!demo.finished) {
      demo.step();
      for (const b of demo.game.projectiles) {
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        angles.push(Math.atan2(b.vy, b.vx) - demo.game.players[0].aim);
      }
    }
    expect(angles.length).toBeGreaterThan(50);
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.5);
  });
});

describe('連發噴瓶的大絕示範', () => {
  it('施放前面板就看得到落點：示範物件回報的瞄準點，就是之後向日葵種下的位置', () => {
    const demo = createDemo('spritzer', 'ult')!;
    const aim = demo.aimWorld;
    const p = demo.game.players[0];
    expect(Math.hypot(aim.x - p.x, aim.y - p.y)).toBeGreaterThan(100); // 種在前方一段距離，不是腳下
    runOneCycle(demo);
    // 向日葵還在場上（持續 15 秒，示範只播幾秒）
    const sunflower = demo.game.summons[0];
    expect(sunflower).toBeDefined();
    expect(sunflower.x).toBeCloseTo(aim.x, 5);
    expect(sunflower.y).toBeCloseTo(aim.y, 5);
  });

  it('發出一次向日葵哨兵施放事件，向日葵自動攻擊怪物、淨化周圍', () => {
    const demo = createDemo('spritzer', 'ult')!;
    const events = runOneCycle(demo);
    const casts = ultCasts(events);
    expect(casts).toHaveLength(1);
    expect(casts[0]).toMatchObject({ weapon: 'spritzer' });
    expect(hitCount(events)).toBeGreaterThan(0); // 向日葵噴出的水打到怪物
    expect(killedCount(events)).toBeGreaterThan(0);
    expect(demo.game.ground.purifiedCount).toBeGreaterThan(50);
  });

  it('向日葵會吸引怪物：種下之後，每一隻怪物都離向日葵比離玩家近', () => {
    const demo = createDemo('spritzer', 'ult')!;
    for (let i = 0; i < 3 * CONFIG.tickRate; i++) demo.step(); // 施放後約 2 秒
    const [sunflower] = demo.game.summons;
    const p = demo.game.players[0];
    expect(sunflower).toBeDefined();
    expect(demo.game.enemies.length).toBeGreaterThan(0);
    for (const e of demo.game.enemies) {
      expect(Math.hypot(e.x - sunflower.x, e.y - sunflower.y)).toBeLessThan(Math.hypot(e.x - p.x, e.y - p.y));
    }
  });
});

describe('示範物件回報的瞄準點', () => {
  it('主武器示範：沒指定距離時，瞄準點在玩家朝瞄準方向 200 的地方', () => {
    const demo = createDemo('can', 'fire')!; // 噴壺主武器示範第 0 秒的瞄準角度是 0（正右方）
    const p = demo.game.players[0];
    expect(demo.aimWorld.x).toBeCloseTo(p.x + 200, 5);
    expect(demo.aimWorld.y).toBeCloseTo(p.y, 5);
  });

  it('跟著腳本的瞄準角度變：霧化噴頭的水霧左右掃動時，瞄準點也跟著動', () => {
    const demo = createDemo('mister', 'fire')!;
    const first = demo.aimWorld;
    for (let i = 0; i < 30; i++) demo.step();
    expect(Math.abs(demo.aimWorld.y - first.y)).toBeGreaterThan(20);
  });

  it('大絕示範：沒有指向性的大絕，瞄準點就在玩家腳下', () => {
    const demo = createDemo('hose', 'ult')!;
    const p = demo.game.players[0];
    expect(demo.aimWorld).toEqual({ x: p.x, y: p.y });
  });
});

describe('水球與吹葉機的落點預覽', () => {
  it('水球的豪雨轟炸：施放前回報的瞄準點，就是之後水球雨降下的位置', () => {
    const demo = createDemo('balloon', 'ult')!;
    const aim = demo.aimWorld;
    const p = demo.game.players[0];
    expect(Math.hypot(aim.x - p.x, aim.y - p.y)).toBeGreaterThan(100);
    let zone: { x: number; y: number } | undefined;
    while (!demo.finished && !zone) {
      demo.step();
      zone = demo.game.zones.find((z) => z.kind === 'rain');
    }
    expect(zone).toBeDefined();
    expect(zone!.x).toBeCloseTo(aim.x, 5);
    expect(zone!.y).toBeCloseTo(aim.y, 5);
  });

  it('吹葉機的藤蔓牢籠：施放前回報的瞄準點，就是之後牢籠罩下的位置', () => {
    const demo = createDemo('blower', 'ult')!;
    const aim = demo.aimWorld;
    const p = demo.game.players[0];
    expect(Math.hypot(aim.x - p.x, aim.y - p.y)).toBeGreaterThan(100);
    let vines: { x: number; y: number } | undefined;
    while (!demo.finished && !vines) {
      demo.step();
      vines = demo.drainEvents().find((e) => e.type === 'vines') as { x: number; y: number } | undefined;
    }
    expect(vines).toBeDefined();
    expect(vines!.x).toBeCloseTo(aim.x, 5);
    expect(vines!.y).toBeCloseTo(aim.y, 5);
  });
});
