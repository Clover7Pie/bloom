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
    expect(hasDemo('hose')).toBe(false);
    expect(createDemo('hose', 'fire')).toBeNull();
  });
});
