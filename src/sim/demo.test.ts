import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import { createDemo, hasDemo, ULT_SETTLE_SECONDS, type Demo } from './demo';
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
  it('還沒有腳本的武器沒有示範', () => {
    expect(hasDemo('can')).toBe(true);
    expect(hasDemo('blower')).toBe(false);
    expect(createDemo('blower', 'fire')).toBeNull();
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

  it('瞄準方向突然轉向時，水柱會慢半拍：瞄準已經轉過去，水柱還在半路', () => {
    const demo = createDemo('hose', 'fire')!;
    let maxLag = 0;
    while (!demo.finished) {
      demo.step();
      const p = demo.game.players[0];
      maxLag = Math.max(maxLag, Math.abs(p.aim - p.beamAim));
    }
    expect(maxLag).toBeGreaterThan(0.5); // 弧度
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

  it('水霧是寬扇形：同時打到玩家兩側（偏離瞄準方向很多）的怪物', () => {
    const demo = createDemo('mister', 'fire')!;
    const p = demo.game.players[0];
    const hitAngles = new Set<number>();
    while (!demo.finished) {
      demo.step();
      for (const e of demo.drainEvents()) {
        if (e.type !== 'enemyHit') continue;
        const off = Math.atan2(e.y - p.y, e.x - p.x) - p.aim;
        hitAngles.add(Math.sign(off));
      }
    }
    expect(hitAngles.has(1) && hitAngles.has(-1)).toBe(true); // 瞄準線的兩邊都打到過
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
