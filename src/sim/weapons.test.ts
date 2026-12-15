import { describe, expect, it } from 'vitest';
import { CONFIG, type WeaponId } from '../config';
import { PURIFIED } from './ground';
import { makeMap } from './map';
import { createGame, step } from './sim';
import { IDLE_INPUT, type GameState, type PlayerInput } from './types';

const DT_TICKS = (sec: number) => Math.round(sec * CONFIG.tickRate);

function input(p: Partial<PlayerInput>): PlayerInput {
  return { ...IDLE_INPUT, ...p };
}

function run(state: GameState, ticks: number, inputs: Record<string, PlayerInput> = {}) {
  for (let i = 0; i < ticks; i++) step(state, inputs);
}

/** 空曠的測試地圖：沒有巢穴，出生點在左側。 */
function openGame(weapon: WeaponId, opts: { width?: number; height?: number } = {}) {
  const map = makeMap({ width: opts.width ?? 1600, height: opts.height ?? 800, spawn: { x: 200, y: 400, radius: 100 } });
  return createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon }], seed: 1, map });
}

/**
 * 淨化吞吐量：從滿水量開始，在空曠枯土上邊往右走、邊左右掃動瞄準、邊持續攻擊 6 秒，
 * 回傳淨化的格數。所有武器用同一套動作量測，才能互相比較。
 */
function throughput(weapon: WeaponId): number {
  const map = makeMap({ width: 3200, height: 1200, spawn: { x: 200, y: 600, radius: 0 } });
  const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon }], seed: 3, map });
  const ticks = DT_TICKS(6);
  for (let i = 0; i < ticks; i++) {
    const t = i / CONFIG.tickRate;
    const aim = Math.sin((t * Math.PI * 2) / 1.5) * 0.9;
    step(s, { a: input({ mx: 1, aim, aimDist: 220, fire: true }) });
  }
  return s.ground.purifiedCount;
}

/** 已經實作完成的武器；吞吐量要在噴壺的 ±25% 內。 */
const DONE: WeaponId[] = ['can'];

describe('選武器', () => {
  it('開局時每個玩家拿到自己選的武器，起始水量等於該武器的水量上限', () => {
    const map = makeMap({ width: 800, height: 600 });
    const s = createGame({
      players: [
        { id: 'a', name: '阿花', color: 0, weapon: 'can' },
        { id: 'b', name: '阿草', color: 1, weapon: 'drill' },
      ],
      seed: 1,
      map,
    });
    expect(s.players.map((p) => p.weapon)).toEqual(['can', 'drill']);
    expect(s.players[0].water).toBe(100);
    expect(s.players[1].water).toBe(130);
  });

  it('武器的移速倍率會生效：鑽根機在淨化地上比噴壺慢一成', () => {
    const walk = (weapon: WeaponId) => {
      const s = openGame(weapon);
      s.ground.paint(800, 200, 300, PURIFIED);
      const p = s.players[0];
      p.x = 700;
      p.y = 200;
      run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
      return p.x - 700;
    };
    expect(walk('can')).toBeCloseTo(CONFIG.speedNormal * 0.5, 0);
    expect(walk('drill')).toBeCloseTo(CONFIG.speedNormal * 0.9 * 0.5, 0);
  });

  it('潛入的速度不受武器影響', () => {
    const s = openGame('drill');
    s.ground.paint(800, 200, 300, PURIFIED);
    const p = s.players[0];
    p.x = 700;
    p.y = 200;
    run(s, DT_TICKS(0.5), { a: input({ mx: 1, sub: true }) });
    expect(p.x - 700).toBeCloseTo(CONFIG.speedSubmerged * 0.5, 0);
  });

  it('生命水回復的上限是該武器的水量上限', () => {
    const s = openGame('drill');
    s.players[0].water = 120;
    run(s, DT_TICKS(3));
    expect(s.players[0].water).toBe(130);
  });
});

describe('集氣', () => {
  it('每把武器集滿大絕所需的淨化格數不同（高壓水槍 800 格、露珠瓶 1200 格）', () => {
    for (const [weapon, cells] of [
      ['jet', 800],
      ['dew', 1200],
    ] as const) {
      const s = openGame(weapon);
      run(s, DT_TICKS(1.5), { a: input({ fire: true, aim: 0, aimDist: 200 }) });
      const p = s.players[0];
      expect(p.stats.purified).toBeGreaterThan(20);
      expect(p.ult).toBeCloseTo(p.stats.purified / cells, 5);
    }
  });

  it('大絕產生的淨化不集氣，但會記入淨化統計', () => {
    const s = openGame('can');
    const p = s.players[0];
    p.x = 800;
    p.y = 400;
    p.ult = 1;
    const before = p.stats.purified;
    step(s, { a: input({ ult: true }) });
    expect(p.stats.purified).toBeGreaterThan(before + 100);
    expect(p.ult).toBe(0);
  });

  it('大絕拆掉巢穴時，巢穴爆開的淨化仍然會集氣', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 900, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'can' }], seed: 5, map });
    const p = s.players[0];
    p.x = 760;
    p.y = 400;
    p.ult = 1;
    s.nests[0].hp = 10;
    step(s, { a: input({ ult: true }) });
    expect(s.nests[0].alive).toBe(false);
    expect(p.ult).toBeGreaterThan(0);
  });
});

describe('結算', () => {
  it('結算結果帶有每個人的武器', () => {
    const s = openGame('balloon');
    s.timeLeft = 0.01;
    run(s, 2);
    expect(s.result!.players[0].weapon).toBe('balloon');
  });
});

describe('淨化吞吐量', () => {
  const base = throughput('can');

  it('噴壺有穩定的基準值', () => {
    expect(base).toBeGreaterThan(300);
    expect(throughput('can')).toBe(base);
  });

  for (const w of DONE) {
    it(`${w} 的淨化量在噴壺的 ±25% 內`, () => {
      const n = throughput(w);
      expect(n).toBeGreaterThanOrEqual(base * 0.75);
      expect(n).toBeLessThanOrEqual(base * 1.25);
    });
  }
});
