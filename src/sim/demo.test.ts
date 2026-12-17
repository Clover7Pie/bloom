import { describe, expect, it } from 'vitest';
import { CONFIG, WEAPONS } from '../config';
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
    const castTicks = Math.round(0.5 * CONFIG.tickRate);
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
  it('還沒有腳本的武器沒有示範', () => {
    expect(hasDemo('can')).toBe(true);
    expect(hasDemo('hose')).toBe(false);
    expect(createDemo('hose', 'fire')).toBeNull();
  });
});
