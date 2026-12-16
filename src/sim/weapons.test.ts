import { describe, expect, it } from 'vitest';
import { CONFIG, WEAPONS, type WeaponId } from '../config';
import { applyRoot, applySlow, applyVuln, hurtPlayer } from './combat';
import { PURIFIED, WITHERED } from './ground';
import { makeMap } from './map';
import { addEnemy, createGame, step } from './sim';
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
const DONE: WeaponId[] = ['can', 'balloon', 'hose', 'jet', 'seeder', 'mister', 'blower', 'drill', 'dew', 'spritzer'];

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

/** 把玩家放到 (x, y)，回傳玩家。 */
function placeAt(s: GameState, x: number, y: number) {
  const p = s.players[0];
  p.x = x;
  p.y = y;
  return p;
}

describe('水球投擲器', () => {
  const B = WEAPONS.balloon;

  it('水球落在滑鼠指的位置，飛行途中不會淨化地面', () => {
    const s = openGame('balloon');
    placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0, aimDist: 200 }) });
    run(s, DT_TICKS(1.2));
    expect(s.ground.at(600, 400)).toBe(PURIFIED);
    expect(s.ground.at(600, 400 + B.fire.splashRadius - 8)).toBe(PURIFIED);
    expect(s.ground.at(480, 400)).not.toBe(PURIFIED);
  });

  it('滑鼠超出射程時，水球落在最遠處（300）', () => {
    const s = openGame('balloon');
    placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0, aimDist: 1000 }) });
    run(s, DT_TICKS(1.5));
    expect(s.ground.at(700, 400)).toBe(PURIFIED);
    expect(s.ground.at(900, 400)).not.toBe(PURIFIED);
  });

  it('落地時對範圍內的每隻怪物造成傷害', () => {
    const s = openGame('balloon');
    placeAt(s, 400, 400);
    const a = addEnemy(s, 'spitter', 610, 400);
    const b = addEnemy(s, 'spitter', 590, 420);
    a.hp = b.hp = 999;
    step(s, { a: input({ fire: true, aim: 0, aimDist: 200 }) });
    run(s, DT_TICKS(1.2));
    expect(a.hp).toBe(999 - B.fire.damage);
    expect(b.hp).toBe(999 - B.fire.damage);
  });

  it('打巢穴的傷害是 1.5 倍', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 700, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'balloon' }], seed: 5, map });
    placeAt(s, 450, 400);
    const hp = s.nests[0].hp;
    step(s, { a: input({ fire: true, aim: 0, aimDist: 250 }) });
    run(s, DT_TICKS(1.2));
    expect(s.nests[0].hp).toBe(hp - B.fire.damage * 1.5);
  });

  it('每丟一顆都會消耗生命水，沒水就丟不出去', () => {
    const s = openGame('balloon');
    const p = placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0, aimDist: 200 }) });
    expect(p.water).toBeCloseTo(B.waterMax - B.fire.water, 5);
    p.water = 0;
    run(s, DT_TICKS(0.6), { a: input({ fire: true, aim: Math.PI / 2, aimDist: 200 }) });
    expect(s.ground.at(400, 600)).not.toBe(PURIFIED); // 沒水，往下丟不出去
    expect(s.ground.at(600, 400)).toBe(PURIFIED); // 已經丟出去的第一顆照樣落地
  });
});

describe('大絕：豪雨轟炸', () => {
  const U = WEAPONS.balloon.ult;

  function rainGame() {
    const s = openGame('balloon');
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    return { s, p };
  }

  it('在滑鼠位置降下水球雨：範圍內淨化並傷害怪物，而且不集氣', () => {
    const { s, p } = rainGame();
    const bug = addEnemy(s, 'spitter', 700, 400);
    bug.hp = 9999;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    run(s, DT_TICKS(U.duration + 0.6));
    expect(bug.hp).toBeLessThan(9999 - WEAPONS.balloon.fire.damage * 3);
    let purified = 0;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      if (s.ground.at(700 + Math.cos(a) * 80, 400 + Math.sin(a) * 80) === PURIFIED) purified++;
    }
    expect(purified).toBeGreaterThanOrEqual(8);
    expect(s.ground.at(700 + U.radius + 80, 400)).not.toBe(PURIFIED);
    expect(p.ult).toBe(0);
    expect(p.stats.purified).toBeGreaterThan(200);
  });

  it('3 秒內剛好落下 18 顆水球', () => {
    const { s } = rainGame();
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    run(s, DT_TICKS(U.duration + 1));
    expect(s.events.filter((e) => e.type === 'splash')).toHaveLength(18);
  });

  it('滑鼠超出施放距離時，放在最遠處', () => {
    const { s } = rainGame();
    step(s, { a: input({ ult: true, aim: 0, aimDist: 5000 }) });
    run(s, DT_TICKS(U.duration + 0.6));
    const far = 400 + WEAPONS.balloon.castRange;
    expect(s.ground.at(far, 400)).toBe(PURIFIED);
    expect(s.ground.at(far + U.radius + 80, 400)).not.toBe(PURIFIED);
  });

  it('施放者倒地或離開後，水球雨照常落完', () => {
    for (const leave of ['down', 'gone'] as const) {
      const { s, p } = rainGame();
      step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
      if (leave === 'down') {
        p.hp = 0;
        p.downed = true;
        p.respawnTimer = 99;
      } else {
        s.players = [];
      }
      const before = s.ground.purifiedCount;
      run(s, DT_TICKS(U.duration + 0.6));
      expect(s.ground.purifiedCount).toBeGreaterThan(before + 150);
    }
  });
});

describe('澆花水管', () => {
  const H = WEAPONS.hose;

  it('水柱沿瞄準方向淨化一條長直線，射程之外和兩側不淨化', () => {
    const s = openGame('hose');
    placeAt(s, 400, 400);
    run(s, DT_TICKS(0.3), { a: input({ fire: true, aim: 0 }) });
    expect(s.ground.at(520, 400)).toBe(PURIFIED);
    expect(s.ground.at(400 + H.fire.range - 10, 400)).toBe(PURIFIED);
    expect(s.ground.at(400 + H.fire.range + 40, 400)).not.toBe(PURIFIED);
    expect(s.ground.at(520, 460)).not.toBe(PURIFIED);
  });

  it('瞄準突然轉 90 度時，水柱不會立刻轉到位，而是慢慢甩過去', () => {
    const s = openGame('hose');
    placeAt(s, 400, 400);
    run(s, DT_TICKS(0.2), { a: input({ fire: true, aim: 0 }) });
    run(s, 2, { a: input({ fire: true, aim: Math.PI / 2 }) });
    expect(s.ground.at(400, 600)).not.toBe(PURIFIED);
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: Math.PI / 2 }) });
    expect(s.ground.at(400, 600)).toBe(PURIFIED);
  });

  it('沒在噴的時候，水柱方向直接跟著瞄準', () => {
    const s = openGame('hose');
    placeAt(s, 400, 400);
    run(s, DT_TICKS(0.2), { a: input({ fire: true, aim: 0 }) });
    run(s, 2, { a: input({ aim: Math.PI / 2 }) });
    run(s, 2, { a: input({ fire: true, aim: Math.PI / 2 }) });
    expect(s.ground.at(400, 600)).toBe(PURIFIED);
  });

  it('倒地期間水柱方向也跟著瞄準，復活後從新的方向開始噴', () => {
    const s = openGame('hose');
    const p = placeAt(s, 400, 400);
    run(s, DT_TICKS(0.2), { a: input({ fire: true, aim: 0 }) });
    p.hp = 0;
    p.downed = true;
    p.respawnTimer = 0.2;
    while (p.downed) step(s, { a: input({ aim: Math.PI / 2 }) }); // 倒地期間把瞄準轉向下方
    run(s, 2, { a: input({ fire: true, aim: Math.PI / 2 }) }); // 一復活就馬上噴
    expect(s.ground.at(p.x, p.y + 150)).toBe(PURIFIED);
  });

  it('水柱會被石牆擋住', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 0 }, obstacles: [{ x: 520, y: 300, w: 32, h: 200, kind: 'wall' }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'hose' }], seed: 1, map });
    placeAt(s, 400, 400);
    run(s, DT_TICKS(0.3), { a: input({ fire: true, aim: 0 }) });
    expect(s.ground.at(480, 400)).toBe(PURIFIED);
    expect(s.ground.at(600, 400)).not.toBe(PURIFIED);
  });

  it('水柱穿過怪物，對沿線每隻怪物持續造成傷害', () => {
    const s = openGame('hose');
    placeAt(s, 400, 400);
    const a = addEnemy(s, 'spitter', 500, 400);
    const b = addEnemy(s, 'spitter', 600, 400);
    a.hp = b.hp = 999;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(a.hp).toBeCloseTo(999 - H.fire.dps, 0);
    expect(b.hp).toBeCloseTo(999 - H.fire.dps, 0);
  });

  it('水柱打到巢穴會持續扣血，而且不會穿過巢穴', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 560, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'hose' }], seed: 1, map });
    placeAt(s, 400, 400);
    const hp = s.nests[0].hp;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(s.nests[0].hp).toBeCloseTo(hp - H.fire.dps, 0);
    expect(s.ground.at(640, 400)).not.toBe(PURIFIED);
  });

  it('噴的時候持續耗水，沒水就停', () => {
    const s = openGame('hose');
    const p = placeAt(s, 400, 400);
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(p.water).toBeCloseTo(H.waterMax - H.fire.waterPerSec, 0);
    p.water = 0;
    run(s, 2, { a: input({ fire: true, aim: Math.PI / 2 }) });
    expect(p.spraying).toBe(false);
    expect(s.ground.at(400, 560)).not.toBe(PURIFIED);
  });
});

describe('大絕：大地脈流', () => {
  const U = WEAPONS.hose.ult;

  it('朝瞄準方向衝出一道又寬又長的洪流：整條淨化並傷害怪物，怪物被推往兩側，而且不集氣', () => {
    const s = openGame('hose', { width: 2000 });
    const p = placeAt(s, 300, 400);
    p.ult = 1;
    // 用孢子噴吐者：枯萎蟲走過的地會變回枯土，會干擾淨化的檢查
    const up = addEnemy(s, 'spitter', 700, 380);
    const down = addEnemy(s, 'spitter', 700, 420);
    up.hp = down.hp = 999;
    step(s, { a: input({ ult: true, aim: 0 }) });
    expect(s.ground.at(300 + U.length - 30, 400)).toBe(PURIFIED);
    expect(s.ground.at(700, 400 + U.width / 2 - 10)).toBe(PURIFIED);
    expect(s.ground.at(700, 400 + U.width / 2 + 40)).not.toBe(PURIFIED);
    expect(up.hp).toBe(999 - U.damage);
    expect(down.hp).toBe(999 - U.damage);
    expect(up.vy).toBeLessThan(0);
    expect(down.vy).toBeGreaterThan(0);
    expect(p.ult).toBe(0);
    expect(p.stats.purified).toBeGreaterThan(200); // 700 × 90 的長條約 250 格
  });
});

describe('高壓水槍', () => {
  const J = WEAPONS.jet;

  /** 一排 3 隻不會動的孢子噴吐者，回傳牠們。 */
  function row(s: GameState) {
    return [500, 560, 620].map((x) => {
      const e = addEnemy(s, 'spitter', x, 400);
      e.hp = 999;
      return e;
    });
  }

  it('一發水彈穿過第一隻怪、打中第二隻後消失', () => {
    const s = openGame('jet');
    placeAt(s, 400, 400);
    const [a, b, c] = row(s);
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.6));
    expect(a.hp).toBe(999 - J.fire.damage);
    expect(b.hp).toBe(999 - J.fire.damage);
    expect(c.hp).toBe(999);
  });

  it('同一格內擠在一起的怪，水彈依沿線由近到遠打，穿透次數用完就停', () => {
    const s = openGame('jet');
    placeAt(s, 400, 400);
    // 故意由遠到近加入，讓怪物清單的順序和彈道上的遠近相反
    const [far, mid, near] = [515, 505, 495].map((x) => {
      const e = addEnemy(s, 'spitter', x, 400);
      e.hp = 999;
      return e;
    });
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.6));
    expect(near.hp).toBe(999 - J.fire.damage);
    expect(mid.hp).toBe(999 - J.fire.damage);
    expect(far.hp).toBe(999);
  });

  it('水彈沿途淨化一條細線，落在射程盡頭', () => {
    const s = openGame('jet');
    placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.6));
    expect(s.ground.at(560, 400)).toBe(PURIFIED);
    expect(s.ground.at(400 + J.fire.range - 10, 400)).toBe(PURIFIED);
    expect(s.ground.at(560, 440)).not.toBe(PURIFIED);
    // 水彈從身體邊緣射出、飛 range 遠，落地水花半徑 splashRadius；再遠就不會淨化
    expect(s.ground.at(400 + CONFIG.playerRadius + J.fire.range + J.fire.splashRadius + 24, 400)).not.toBe(PURIFIED);
  });

  it('每發都消耗生命水', () => {
    const s = openGame('jet');
    const p = placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0 }) });
    expect(p.water).toBeCloseTo(J.waterMax - J.fire.water, 5);
  });
});

describe('大絕：激流穿透', () => {
  const J = WEAPONS.jet;

  function torrentGame() {
    const s = openGame('jet', { width: 2400 });
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0 }) });
    return { s, p };
  }

  const shots = (s: GameState) => s.events.filter((e) => e.type === 'shot').length;

  it('強化期間射速加倍', () => {
    const normal = openGame('jet');
    placeAt(normal, 400, 400);
    run(normal, DT_TICKS(3), { a: input({ fire: true, aim: 0 }) });
    const { s, p } = torrentGame();
    p.water = 1e9;
    run(s, DT_TICKS(3), { a: input({ fire: true, aim: 0 }) });
    expect(shots(normal)).toBeGreaterThanOrEqual(11); // 每秒 4 發
    expect(shots(s)).toBeGreaterThanOrEqual(shots(normal) * 2 - 1);
    expect(shots(s)).toBeLessThanOrEqual(shots(normal) * 2 + 1);
  });

  it('強化期間每發穿透所有怪物，命中處爆出一圈淨化；爆出的淨化不集氣，但記入淨化統計', () => {
    const { s, p } = torrentGame();
    const row = [500, 560, 620].map((x) => {
      const e = addEnemy(s, 'spitter', x, 400);
      e.hp = 999;
      return e;
    });
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.6));
    for (const e of row) expect(e.hp).toBe(999 - J.fire.damage);
    expect(s.ground.at(560, 400 + J.ult.burstRadius - 12)).toBe(PURIFIED);
    expect(p.stats.purified).toBeGreaterThan(20);
  });

  it('強化期間射出的水彈，淨化都不集氣（避免大絕連鎖）；強化結束後恢復集氣', () => {
    const { s, p } = torrentGame();
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0.6, mx: 1 }) });
    expect(p.stats.purified).toBeGreaterThan(100);
    expect(p.ult).toBe(0);
    run(s, DT_TICKS(J.ult.duration));
    expect(p.buff).toBeNull();
    p.water = J.waterMax;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: -0.6, mx: 1 }) });
    expect(p.ult).toBeGreaterThan(0);
  });

  it('6 秒後強化結束，穿透恢復成 1 隻', () => {
    const { s } = torrentGame();
    run(s, DT_TICKS(J.ult.duration + 0.2));
    const row = [500, 560, 620].map((x) => {
      const e = addEnemy(s, 'spitter', x, 400);
      e.hp = 999;
      return e;
    });
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.6));
    expect(row.map((e) => e.hp)).toEqual([999 - J.fire.damage, 999 - J.fire.damage, 999]);
  });

  it('倒地時強化立刻結束', () => {
    const { s, p } = torrentGame();
    expect(p.buff).toMatchObject({ kind: 'torrent' });
    p.hp = 1;
    addEnemy(s, 'bug', p.x + 20, p.y);
    run(s, 3);
    expect(p.downed).toBe(true);
    expect(p.buff).toBeNull();
  });
});

describe('播種推車', () => {
  const S = WEAPONS.seeder;

  it('不按左鍵就不淨化，走過的路照樣是枯土', () => {
    const s = openGame('seeder');
    placeAt(s, 600, 400);
    const before = s.ground.purifiedCount;
    run(s, DT_TICKS(1), { a: input({ mx: 1 }) });
    expect(s.ground.purifiedCount).toBe(before);
    expect(s.ground.at(650, 400)).not.toBe(PURIFIED);
  });

  it('邊走邊按住左鍵，會淨化經過的路徑（腳邊一圈）', () => {
    const s = openGame('seeder');
    const p = placeAt(s, 600, 400);
    run(s, DT_TICKS(1), { a: input({ mx: 1, fire: true }) });
    expect(p.x).toBeGreaterThan(700);
    for (const x of [620, 660, 700]) expect(s.ground.at(x, 400)).toBe(PURIFIED);
    expect(s.ground.at(660, 400 + S.fire.radius - 10)).toBe(PURIFIED);
    expect(s.ground.at(660, 400 + S.fire.radius + 20)).not.toBe(PURIFIED);
    expect(p.ult).toBeGreaterThan(0); // 主武器的淨化照常集氣
  });

  it('腳邊對貼身的怪物造成微弱的持續傷害，範圍外的不受影響', () => {
    const s = openGame('seeder');
    placeAt(s, 600, 400);
    const near = addEnemy(s, 'spitter', 640, 400);
    const far = addEnemy(s, 'spitter', 600, 400 + S.fire.radius + 60);
    near.hp = far.hp = 999;
    run(s, DT_TICKS(1), { a: input({ fire: true }) });
    expect(near.hp).toBeCloseTo(999 - S.fire.dps, 0);
    expect(far.hp).toBe(999);
  });

  it('撒種會持續耗水，沒水就撒不出來', () => {
    const s = openGame('seeder');
    const p = placeAt(s, 600, 400);
    run(s, DT_TICKS(1), { a: input({ fire: true }) });
    expect(p.water).toBeCloseTo(S.waterMax - S.fire.waterPerSec, 0);
    p.water = 0;
    placeAt(s, 1000, 400);
    run(s, 2, { a: input({ fire: true }) });
    expect(p.spraying).toBe(false);
    expect(s.ground.at(1000, 400)).not.toBe(PURIFIED);
  });

  it('平常移速比噴壺快 15%', () => {
    const s = openGame('seeder');
    s.ground.paint(800, 200, 300, PURIFIED);
    const p = placeAt(s, 700, 200);
    run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
    expect(p.x - 700).toBeCloseTo(CONFIG.speedNormal * 1.15 * 0.5, 0);
  });
});

describe('大絕：花海疾走', () => {
  const S = WEAPONS.seeder;

  function rushGame() {
    const s = openGame('seeder', { width: 4000 });
    const p = placeAt(s, 600, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true }) });
    return { s, p };
  }

  it('強化期間移速 ×1.6', () => {
    const { s, p } = rushGame();
    expect(p.buff).toMatchObject({ kind: 'sprint' });
    s.ground.paint(1000, 400, 600, PURIFIED);
    p.x = 700;
    run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
    expect(p.x - 700).toBeCloseTo(CONFIG.speedNormal * 1.15 * S.ult.speedMul * 0.5, 0);
  });

  it('走過的路徑淨化半徑變成 110，不按左鍵也會淨化；路徑的淨化不集氣，但記入淨化統計', () => {
    const { s, p } = rushGame();
    run(s, DT_TICKS(1), { a: input({ mx: 1 }) });
    expect(p.x).toBeGreaterThan(800);
    expect(s.ground.at(750, 400 + S.ult.radius - 12)).toBe(PURIFIED);
    expect(s.ground.at(750, 400 + S.ult.radius + 20)).not.toBe(PURIFIED);
    expect(p.stats.purified).toBeGreaterThan(200);
    expect(p.ult).toBe(0);
  });

  it('強化期間按住左鍵撒種也不集氣', () => {
    const { s, p } = rushGame();
    run(s, DT_TICKS(2), { a: input({ mx: 1, fire: true }) });
    expect(p.ult).toBe(0);
  });

  it('撞到怪物會把牠撞飛並造成傷害', () => {
    const { s, p } = rushGame();
    const e = addEnemy(s, 'spitter', p.x + 60, p.y + 8);
    e.hp = 999;
    const y0 = e.y;
    run(s, DT_TICKS(0.3), { a: input({ mx: 1 }) });
    expect(e.hp).toBe(999 - S.ult.ramDamage);
    expect(e.y - y0).toBeGreaterThan(15); // 被往側面撞開
  });

  it('沒有強化時，走路碰到怪物不會撞飛', () => {
    const s = openGame('seeder');
    const p = placeAt(s, 600, 400);
    const e = addEnemy(s, 'spitter', p.x + 40, p.y + 8);
    e.hp = 999;
    run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
    expect(e.hp).toBe(999);
  });

  it('8 秒後強化結束，移速恢復', () => {
    const { s, p } = rushGame();
    run(s, DT_TICKS(S.ult.duration) - 2);
    expect(p.buff).not.toBeNull();
    run(s, 2);
    expect(p.buff).toBeNull();
    s.ground.paint(1000, 400, 600, PURIFIED);
    p.x = 700;
    run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
    expect(p.x - 700).toBeCloseTo(CONFIG.speedNormal * 1.15 * 0.5, 0);
  });

  it('不無敵；倒地時強化立刻結束', () => {
    const { s, p } = rushGame();
    p.hp = 1;
    p.sinceHurt = 0; // 剛受過傷，不會馬上回血
    // 用遠處的孢子噴吐者打他：貼身的枯萎蟲會先被撞飛
    addEnemy(s, 'spitter', p.x + 200, p.y);
    for (let i = 0; i < DT_TICKS(4) && !p.downed; i++) step(s, {});
    expect(p.downed).toBe(true);
    expect(p.buff).toBeNull();
  });
});

describe('霧化噴頭', () => {
  const M = WEAPONS.mister;

  it('寬扇形的淨化寬而短：射程內左右都淨化，射程外和扇形兩側之外不淨化', () => {
    const s = openGame('mister');
    placeAt(s, 600, 400);
    run(s, DT_TICKS(0.3), { a: input({ fire: true, aim: 0 }) });
    const at = (deg: number, d: number) => s.ground.at(600 + Math.cos((deg * Math.PI) / 180) * d, 400 + Math.sin((deg * Math.PI) / 180) * d);
    for (const deg of [-28, 0, 28]) expect(at(deg, M.fire.range - 15)).toBe(PURIFIED); // 約 70° 的寬扇形
    expect(at(0, M.fire.range + 30)).not.toBe(PURIFIED); // 射程很短
    expect(at(60, 90)).not.toBe(PURIFIED); // 扇形外
    expect(at(180, 60)).not.toBe(PURIFIED); // 背後
  });

  it('扇形裡的每隻怪物都受到低傷害，扇形外的不受影響', () => {
    const s = openGame('mister');
    placeAt(s, 600, 400);
    const a = addEnemy(s, 'spitter', 680, 430);
    const b = addEnemy(s, 'spitter', 690, 370);
    const out = addEnemy(s, 'spitter', 600, 500);
    a.hp = b.hp = out.hp = 999;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(a.hp).toBeCloseTo(999 - M.fire.dps, 0);
    expect(b.hp).toBeCloseTo(999 - M.fire.dps, 0);
    expect(out.hp).toBe(999);
  });

  it('巢穴的身體碰到扇形就會受傷，即使中心在扇形外', () => {
    const a = (45 * Math.PI) / 180; // 扇形左右各約 35°，巢穴中心在扇形外
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 600 + Math.cos(a) * 110, y: 400 + Math.sin(a) * 110 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'mister' }], seed: 1, map });
    placeAt(s, 600, 400);
    const hp = s.nests[0].hp;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(s.nests[0].hp).toBeCloseTo(hp - M.fire.dps, 0);
  });

  it('噴的時候持續耗水，沒水就停', () => {
    const s = openGame('mister');
    const p = placeAt(s, 600, 400);
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(p.water).toBeCloseTo(M.waterMax - M.fire.waterPerSec, 0);
    p.water = 0;
    run(s, 2, { a: input({ fire: true, aim: Math.PI / 2 }) });
    expect(p.spraying).toBe(false);
    expect(s.ground.at(600, 480)).not.toBe(PURIFIED);
  });
});

describe('大絕：晨霧', () => {
  const U = WEAPONS.mister.ult;

  /** 施放者在 (400, 400)，霧放在 (700, 400)。 */
  function fogGame() {
    const s = openGame('mister');
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    return { s, p };
  }

  /** 讓一隻枯萎蟲朝左邊（霧外）的玩家走 0.5 秒，回傳牠走了多遠。 */
  function bugWalk(s: GameState, x: number) {
    const bug = addEnemy(s, 'bug', x, 400);
    const target = s.players[0];
    target.x = x - 300;
    target.y = 400;
    const x0 = bug.x;
    run(s, DT_TICKS(0.5));
    return x0 - bug.x;
  }

  it('在滑鼠位置放下霧，霧裡的地面逐漸淨化；霧的淨化不集氣，但記入淨化統計', () => {
    const { s, p } = fogGame();
    expect(s.zones).toHaveLength(1);
    expect(s.zones[0]).toMatchObject({ kind: 'fog', x: 700, y: 400, r: U.radius });
    run(s, DT_TICKS(1));
    const early = p.stats.purified;
    run(s, DT_TICKS(U.duration - 1));
    expect(p.stats.purified).toBeGreaterThan(early + 200);
    expect(p.ult).toBe(0);
    let inside = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      if (s.ground.at(700 + Math.cos(a) * 120, 400 + Math.sin(a) * 120) === PURIFIED) inside++;
    }
    expect(inside).toBeGreaterThanOrEqual(10);
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      expect(s.ground.at(700 + Math.cos(a) * (U.radius + 10), 400 + Math.sin(a) * (U.radius + 10))).not.toBe(PURIFIED); // 只淨化霧裡
    }
  });

  it('霧持續 10 秒後消失', () => {
    const { s } = fogGame();
    run(s, DT_TICKS(U.duration) - 2);
    expect(s.zones).toHaveLength(1);
    run(s, 3);
    expect(s.zones).toHaveLength(0);
  });

  it('滑鼠超出施放距離時，霧放在最遠處', () => {
    const s = openGame('mister');
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 5000 }) });
    expect(s.zones[0].x).toBeCloseTo(400 + WEAPONS.mister.castRange, 5);
  });

  it('霧裡的怪物減速 50%', () => {
    const free = openGame('mister');
    const normal = bugWalk(free, 600);
    const { s } = fogGame();
    const slowed = bugWalk(s, 600);
    expect(normal).toBeGreaterThan(40);
    expect(slowed).toBeLessThan(normal * 0.6);
    expect(slowed).toBeGreaterThan(normal * 0.4);
    expect(s.enemies[0].slow).toBe(U.slow);
  });

  it('兩塊霧重疊時，減速仍是 50%', () => {
    const { s: one } = fogGame();
    const single = bugWalk(one, 600);
    const { s: two, p } = fogGame();
    p.ult = 1;
    step(two, { a: input({ ult: true, aim: 0, aimDist: 320 }) });
    expect(two.zones).toHaveLength(2);
    const double = bugWalk(two, 600);
    expect(two.enemies[0].slow).toBe(U.slow);
    expect(double).toBeGreaterThan(single * 0.9);
    expect(double).toBeLessThan(single * 1.1);
  });

  it('站在霧裡的玩家不會被枯萎蟲追，霧外的會', () => {
    for (const inFog of [true, false]) {
      const { s, p } = fogGame();
      p.x = inFog ? 700 : 700 + U.radius + 200;
      p.y = 400;
      addEnemy(s, 'bug', p.x - 60, 400);
      run(s, DT_TICKS(2));
      expect(s.events.some((e) => e.type === 'playerHurt')).toBe(!inFog);
    }
  });

  it('在霧裡仍然可以正常噴灑', () => {
    const { s, p } = fogGame();
    p.x = 700;
    p.y = 400;
    const water = p.water;
    run(s, DT_TICKS(0.5), { a: input({ fire: true, aim: 0 }) });
    expect(p.spraying).toBe(true);
    expect(p.water).toBeLessThan(water);
  });

  it('施放者倒地或離開後，霧照常存在到時間結束', () => {
    for (const leave of ['down', 'gone'] as const) {
      const { s, p } = fogGame();
      if (leave === 'down') {
        p.hp = 0;
        p.downed = true;
        p.respawnTimer = 99;
      } else {
        s.players = [];
      }
      const before = s.ground.purifiedCount;
      run(s, DT_TICKS(U.duration - 1));
      expect(s.zones).toHaveLength(1);
      expect(s.ground.purifiedCount).toBeGreaterThan(before + 200);
    }
  });
});

describe('怪物的減速狀態', () => {
  it('同類不疊加：倍率取最大值，時間取較長的那個', () => {
    const s = openGame('can');
    const e = addEnemy(s, 'spitter', 900, 400);
    applySlow(e, 0.3, 2);
    applySlow(e, 0.5, 1);
    expect(e.slow).toBe(0.5);
    expect(e.slowLeft).toBe(2);
    applySlow(e, 0.2, 3);
    expect(e.slow).toBe(0.5);
    expect(e.slowLeft).toBe(3);
  });

  it('時間到就恢復正常速度', () => {
    const s = openGame('can');
    const e = addEnemy(s, 'spitter', 900, 400);
    applySlow(e, 0.5, 0.5);
    run(s, DT_TICKS(0.6));
    expect(e.slow).toBe(0);
  });
});

describe('吹葉機', () => {
  const B = WEAPONS.blower;

  it('錐形強風把範圍內的怪物往外推開', () => {
    const blown = openGame('blower');
    placeAt(blown, 600, 400);
    const e = addEnemy(blown, 'bug', 700, 400);
    run(blown, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(e.x).toBeGreaterThan(720); // 被吹得比原本更遠
    const idle = openGame('blower');
    placeAt(idle, 600, 400);
    const f = addEnemy(idle, 'bug', 700, 400);
    run(idle, DT_TICKS(1));
    expect(f.x).toBeLessThan(660); // 沒吹的話牠會走過來
  });

  it('錐形範圍淨化、低傷害；範圍外不受影響', () => {
    const s = openGame('blower');
    placeAt(s, 600, 400);
    const a = addEnemy(s, 'spitter', 700, 400);
    const out = addEnemy(s, 'spitter', 600, 520);
    a.hp = out.hp = 999;
    run(s, DT_TICKS(0.3), { a: input({ fire: true, aim: 0 }) });
    expect(s.ground.at(600 + B.fire.range - 15, 400)).toBe(PURIFIED);
    expect(s.ground.at(600 + B.fire.range + 30, 400)).not.toBe(PURIFIED);
    expect(s.ground.at(600, 520)).not.toBe(PURIFIED);
    expect(a.hp).toBeLessThan(999);
    expect(a.hp).toBeGreaterThan(999 - 10);
    expect(out.hp).toBe(999);
  });

  it('錐形範圍內的孢子直接消失：不落地、不造成傷害，並送出事件', () => {
    const s = openGame('blower');
    const p = placeAt(s, 600, 400);
    addEnemy(s, 'spitter', 900, 400);
    let blown = 0;
    let landed = 0;
    for (let i = 0; i < DT_TICKS(6); i++) {
      step(s, { a: input({ fire: true, aim: 0 }) });
      blown += s.events.filter((e) => e.type === 'sporeBlown').length;
      landed += s.events.filter((e) => e.type === 'sporeLand').length;
      s.events.length = 0;
      p.water = B.waterMax;
    }
    expect(blown).toBeGreaterThanOrEqual(2);
    expect(landed).toBe(0);
    expect(p.hp).toBe(CONFIG.maxHp);
  });

  it('對巢穴沒有推力，但照樣造成低傷害', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 700, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'blower' }], seed: 1, map });
    placeAt(s, 600, 400);
    const hp = s.nests[0].hp;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(s.nests[0].x).toBe(700);
    expect(s.nests[0].hp).toBeCloseTo(hp - B.fire.dps, 0);
  });
});

describe('大絕：藤蔓牢籠', () => {
  const U = WEAPONS.blower.ult;

  /** 吹葉機玩家在 (400, 400)，在 (700, 400) 放藤蔓牢籠。 */
  function cageGame(extra: WeaponId[] = []) {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 400, y: 400, radius: 0 } });
    const players = [{ id: 'a', name: '阿花', color: 0, weapon: 'blower' as WeaponId }, ...extra.map((w, i) => ({ id: `p${i}`, name: '隊友', color: i + 1, weapon: w }))];
    const s = createGame({ players, seed: 1, map });
    const p = s.players[0];
    p.x = 400;
    p.y = 400;
    p.ult = 1;
    return { s, p, cast: () => step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) }) };
  }

  it('範圍內的怪物被定身 5 秒：不移動也不攻擊；時間到後恢復', () => {
    const { s, p, cast } = cageGame();
    const bug = addEnemy(s, 'bug', 700, 400);
    const free = addEnemy(s, 'bug', 1500, 400); // 範圍外、也在仇恨範圍外，自己四處走
    cast();
    const victim = s.players[0];
    victim.x = 730; // 走到被定身的蟲旁邊，也不會被咬
    victim.y = 400;
    const fx = free.x;
    run(s, DT_TICKS(U.duration - 0.5));
    expect(bug.x).toBeCloseTo(700, 5);
    expect(bug.y).toBeCloseTo(400, 5);
    expect(s.events.some((e) => e.type === 'playerHurt')).toBe(false);
    expect(Math.abs(free.x - fx)).toBeGreaterThan(20);
    run(s, DT_TICKS(1.5));
    expect(p.hp).toBeLessThan(CONFIG.maxHp); // 定身結束，牠咬上來了
  });

  it('被定身的孢子噴吐者也不吐孢子', () => {
    const { s, cast } = cageGame();
    addEnemy(s, 'spitter', 700, 400);
    cast();
    run(s, DT_TICKS(U.duration - 0.5));
    expect(s.spores).toHaveLength(0);
    expect(s.events.some((e) => e.type === 'sporeShot')).toBe(false);
  });

  it('易傷期間受到的傷害 +50%', () => {
    const { s, cast } = cageGame(['jet']);
    const caged = addEnemy(s, 'spitter', 700, 400);
    caged.hp = 999;
    cast();
    const ally = s.players[1];
    ally.x = 600;
    ally.y = 400;
    step(s, { p0: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.5));
    expect(caged.hp).toBe(999 - WEAPONS.jet.fire.damage * U.vulnMul);
  });

  it('範圍內的巢穴這段時間不生怪，但照常蔓延；時間到後恢復生怪', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 400, y: 400, radius: 0 }, nests: [{ x: 700, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'blower' }], seed: 2, map });
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    s.nests[0].spawnTimer = 0.5;
    s.ground.paint(700, 400, 300, PURIFIED);
    const green = s.ground.purifiedCount;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    run(s, DT_TICKS(U.duration - 0.3));
    expect(s.enemies).toHaveLength(0);
    expect(s.ground.purifiedCount).toBeLessThan(green - 10); // 照常蔓延
    run(s, DT_TICKS(1));
    expect(s.enemies.length).toBeGreaterThan(0);
  });

  it('滑鼠超出施放距離時，放在最遠處', () => {
    const { s } = cageGame();
    const far = addEnemy(s, 'spitter', 400 + WEAPONS.blower.castRange + 100, 400);
    const beyond = addEnemy(s, 'spitter', 400 + WEAPONS.blower.castRange + U.radius + 60, 400);
    s.players[0].ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 5000 }) });
    expect(far.rootLeft).toBeGreaterThan(0);
    expect(beyond.rootLeft).toBe(0);
  });
});

describe('怪物的定身與易傷狀態', () => {
  it('同類不疊加：時間取剩餘時間和新時間中較長的那個', () => {
    const s = openGame('can');
    const e = addEnemy(s, 'spitter', 900, 400);
    applyRoot(e, 3);
    applyRoot(e, 1);
    expect(e.rootLeft).toBe(3);
    applyRoot(e, 4);
    expect(e.rootLeft).toBe(4);
    applyVuln(e, 2);
    applyVuln(e, 1);
    expect(e.vulnLeft).toBe(2);
  });
});

describe('鑽根機', () => {
  const D = WEAPONS.drill;

  it('很短的水柱：射程 90 內淨化，再遠就不淨化', () => {
    const s = openGame('drill');
    placeAt(s, 400, 400);
    run(s, DT_TICKS(0.3), { a: input({ fire: true, aim: 0 }) });
    expect(s.ground.at(400 + D.fire.range - 10, 400)).toBe(PURIFIED);
    expect(s.ground.at(400 + D.fire.range + D.fire.tipRadius + 20, 400)).not.toBe(PURIFIED);
  });

  it('打巢穴的傷害是 2.5 倍，打怪物是普通傷害', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 100, y: 400, radius: 60 }, nests: [{ x: 480, y: 400 }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'drill' }], seed: 1, map });
    placeAt(s, 400, 300);
    const hp = s.nests[0].hp;
    run(s, DT_TICKS(1), { a: input({ fire: true, aim: Math.atan2(100, 80) }) });
    expect(s.nests[0].hp).toBeCloseTo(hp - D.fire.dps * 2.5, 0);
    const t = openGame('drill');
    placeAt(t, 400, 400);
    const e = addEnemy(t, 'spitter', 460, 400);
    e.hp = 999;
    run(t, DT_TICKS(1), { a: input({ fire: true, aim: 0 }) });
    expect(e.hp).toBeCloseTo(999 - D.fire.dps, 0);
  });
});

describe('大絕：深根穿刺', () => {
  const U = WEAPONS.drill.ult;

  function dashGame(opts: Parameters<typeof makeMap>[0] = { width: 1600, height: 800 }) {
    const map = makeMap({ spawn: { x: 400, y: 400, radius: 0 }, ...opts });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'drill' }], seed: 1, map });
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    const cast = () => step(s, { a: input({ ult: true, aim: 0 }) });
    return { s, p, cast };
  }

  it('朝瞄準方向衝刺 320：路徑淨化並傷害怪物；路徑的淨化不集氣', () => {
    const { s, p, cast } = dashGame();
    const e = addEnemy(s, 'spitter', 560, 410);
    e.hp = 999;
    cast();
    run(s, DT_TICKS(0.6));
    expect(p.x).toBeCloseTo(400 + U.distance, 0);
    expect(p.dash).toBeNull();
    expect(s.ground.at(500, 400 + U.pathRadius - 12)).toBe(PURIFIED);
    expect(s.ground.at(500, 400 + U.pathRadius + 24)).not.toBe(PURIFIED);
    expect(e.hp).toBe(999 - U.damage);
    expect(p.stats.purified).toBeGreaterThan(50);
    expect(p.ult).toBe(0);
  });

  it('衝刺時忽略移動輸入', () => {
    const { s, p, cast } = dashGame();
    cast();
    run(s, DT_TICKS(0.6), { a: input({ my: 1 }) });
    expect(p.x).toBeCloseTo(400 + U.distance, 0);
  });

  it('撞到石牆就停下', () => {
    const { s, p, cast } = dashGame({ width: 1600, height: 800, obstacles: [{ x: 560, y: 300, w: 32, h: 200, kind: 'wall' }] });
    cast();
    run(s, DT_TICKS(0.6));
    expect(p.dash).toBeNull();
    expect(p.x).toBeLessThanOrEqual(560 - CONFIG.playerRadius + 0.01);
    expect(p.x).toBeGreaterThan(520);
  });

  it('貼著石牆平行衝刺，不會被當成撞牆', () => {
    for (const wy of [300.3, 300.7, 301.1, 299.9]) {
      const wall = { x: 300, y: wy, w: 600, h: 32.3, kind: 'wall' as const };
      const { s, p, cast } = dashGame({ width: 1600, height: 800, obstacles: [wall] });
      p.y = wall.y + wall.h + CONFIG.playerRadius + 3;
      run(s, 3, { a: input({ my: -1 }) }); // 走過去貼著牆，讓碰撞把位置推到牆邊
      const y = p.y;
      cast();
      run(s, DT_TICKS(0.6));
      expect(p.x - 400).toBeCloseTo(U.distance, 0);
      expect(p.y).toBeCloseTo(y, 5);
    }
  });

  it('貼著巢穴往側面衝刺，不會被當成撞到巢穴', () => {
    const { s, p, cast } = dashGame({ width: 1600, height: 800, nests: [{ x: 500.37, y: 300.21 }] });
    p.x = 500.37;
    p.y = 300.21 + CONFIG.nestRadius + CONFIG.playerRadius + 3;
    run(s, 3, { a: input({ my: -1 }) }); // 貼上巢穴
    const hp = s.nests[0].hp;
    cast();
    run(s, DT_TICKS(0.6));
    expect(s.nests[0].hp).toBe(hp);
    expect(s.nests[0].stallLeft).toBe(0);
  });

  it('撞牆提早停下時，無敵也跟著結束', () => {
    const { s, p, cast } = dashGame({ width: 1600, height: 800, obstacles: [{ x: 430, y: 300, w: 32, h: 200, kind: 'wall' }] });
    cast();
    step(s, {});
    step(s, {});
    expect(p.dash).toBeNull();
    p.hp = 50;
    hurtPlayer(s, p, 5);
    expect(p.hp).toBe(45);
  });

  it('撞到地圖邊界就停下', () => {
    const { s, p, cast } = dashGame({ width: 600, height: 800 });
    cast();
    run(s, DT_TICKS(0.6));
    expect(p.dash).toBeNull();
    expect(p.x).toBeCloseTo(600 - CONFIG.playerRadius, 5);
  });

  it('衝刺途中無敵，不受任何傷害；無敵結束後照常受傷', () => {
    const { s, p, cast } = dashGame();
    p.hp = 1;
    p.sinceHurt = 0;
    const bug = addEnemy(s, 'bug', 420, 400); // 施放的那一格就貼在身上
    bug.hp = 9999;
    cast();
    run(s, DT_TICKS(0.25));
    expect(p.hp).toBe(1);
    expect(p.downed).toBe(false);
    expect(s.events.some((e) => e.type === 'playerHurt')).toBe(false);
    run(s, DT_TICKS(0.3));
    expect(p.invulnLeft).toBe(0);
    hurtPlayer(s, p, 5);
    expect(p.downed).toBe(true);
  });

  it('撞到巢穴時停下，造成 400 傷害；巢穴 8 秒內不蔓延也不生怪，時間到後恢復', () => {
    const { s, p, cast } = dashGame({ width: 1600, height: 800, nests: [{ x: 700, y: 400 }] });
    const n = s.nests[0];
    n.hp = 2000;
    n.spawnTimer = 0.5;
    cast();
    run(s, DT_TICKS(0.5));
    expect(p.dash).toBeNull();
    expect(p.x).toBeLessThan(700 - CONFIG.nestRadius - CONFIG.playerRadius + 1);
    expect(n.hp).toBe(2000 - U.nestDamage);
    expect(s.events.some((e) => e.type === 'dashNest')).toBe(true);
    p.x = 100; // 走開，免得自己的淨化干擾
    s.ground.paint(700, 400, 300, PURIFIED);
    const green = s.ground.purifiedCount;
    run(s, DT_TICKS(U.stall - 1));
    expect(s.enemies).toHaveLength(0);
    expect(s.ground.purifiedCount).toBe(green);
    run(s, DT_TICKS(2));
    expect(s.enemies.length).toBeGreaterThan(0);
    expect(s.ground.purifiedCount).toBeLessThan(green);
  });

  it('巢穴的停擺取較長的時間', () => {
    const { s, cast } = dashGame({ width: 1600, height: 800, nests: [{ x: 700, y: 400 }] });
    s.nests[0].stallLeft = 20;
    cast();
    run(s, DT_TICKS(0.5));
    expect(s.nests[0].stallLeft).toBeGreaterThan(19);
  });

  it('衝刺途中受到致命傷害也不會倒地，衝刺照常進行', () => {
    const { s, p, cast } = dashGame();
    cast();
    expect(p.dash).not.toBeNull();
    hurtPlayer(s, p, 999);
    expect(p.downed).toBe(false);
    expect(p.dash).not.toBeNull();
    run(s, DT_TICKS(0.6));
    expect(p.x).toBeCloseTo(400 + U.distance, 0);
  });
});

describe('露珠瓶', () => {
  const W = WEAPONS.dew;

  /** 露珠瓶玩家 a 在 (400, 400)，隊友 b（噴壺）在 (600, 400)。 */
  function teamGame() {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 400, y: 400, radius: 0 } });
    const s = createGame({
      players: [
        { id: 'a', name: '阿花', color: 0, weapon: 'dew' },
        { id: 'b', name: '阿草', color: 1, weapon: 'can' },
      ],
      seed: 1,
      map,
    });
    const [a, b] = s.players;
    a.x = 400;
    a.y = 400;
    b.x = 600;
    b.y = 400;
    return { s, a, b };
  }

  const shoot = (s: GameState) => {
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(1.5));
  };

  it('水泡打到隊友時幫他回 15 血、補 20 水，記入治療統計', () => {
    const { s, a, b } = teamGame();
    b.hp = 50;
    b.water = 30;
    b.sinceHurt = 0;
    shoot(s);
    expect(b.hp).toBe(50 + W.fire.heal);
    expect(b.water).toBeCloseTo(30 + W.fire.refill + (CONFIG.waterRefillIdle * (DT_TICKS(1.5) + 1)) / CONFIG.tickRate, 5);
    expect(a.stats.healed).toBe(W.fire.heal + W.fire.refill);
    expect(s.events.some((e) => e.type === 'healed' && e.id === 'b')).toBe(true);
  });

  it('補到上限後，多的部分不算進治療統計', () => {
    const { s, a, b } = teamGame();
    b.hp = CONFIG.maxHp - 5;
    b.water = WEAPONS.can.waterMax; // 水已經滿了
    b.sinceHurt = 0;
    shoot(s);
    expect(b.hp).toBe(CONFIG.maxHp);
    expect(a.stats.healed).toBe(5);
  });

  it('打到怪物時讓牠減速', () => {
    const s = openGame('dew');
    placeAt(s, 400, 400);
    const e = addEnemy(s, 'spitter', 560, 400);
    e.hp = 999;
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(0.8));
    expect(e.slow).toBe(W.fire.slow);
    expect(e.hp).toBe(999 - W.fire.damage);
  });

  it('落地時淨化一圈（飛行途中不淨化）', () => {
    const s = openGame('dew');
    placeAt(s, 400, 400);
    step(s, { a: input({ fire: true, aim: 0 }) });
    run(s, DT_TICKS(2));
    const land = 400 + CONFIG.playerRadius + W.fire.range;
    expect(s.ground.at(land, 400 + W.fire.splashRadius - 10)).toBe(PURIFIED);
    expect(s.ground.at(land, 400 + W.fire.splashRadius + 16)).not.toBe(PURIFIED);
    expect(s.ground.at(land - 120, 400)).not.toBe(PURIFIED); // 飛行途中不淨化
  });

  it('其他武器打到隊友沒有任何效果', () => {
    const { s, b } = teamGame();
    s.players[0].weapon = 'jet';
    b.hp = 50;
    b.sinceHurt = 0;
    shoot(s);
    expect(b.hp).toBe(50);
  });

  it('水泡不會補到自己，也不會補到倒地的隊友', () => {
    const { s, a, b } = teamGame();
    a.hp = 50;
    a.sinceHurt = 0;
    b.hp = 0;
    b.downed = true;
    b.respawnTimer = 99;
    shoot(s);
    expect(a.hp).toBe(50);
    expect(b.hp).toBe(0);
    expect(a.stats.healed).toBe(0);
  });
});

describe('大絕：甘霖', () => {
  function graceGame() {
    const map = makeMap({ width: 3000, height: 800, spawn: { x: 400, y: 400, radius: 0 } });
    const s = createGame({
      players: [
        { id: 'a', name: '阿花', color: 0, weapon: 'dew' },
        { id: 'b', name: '阿草', color: 1, weapon: 'can' },
        { id: 'c', name: '阿樹', color: 2, weapon: 'drill' },
      ],
      seed: 1,
      map,
    });
    const [a, b, c] = s.players;
    a.ult = 1;
    return { s, a, b, c };
  }

  it('不分距離，全隊（包含自己）回滿血和水；甘霖的補給記入治療統計', () => {
    const { s, a, b } = graceGame();
    a.hp = 40;
    a.water = 10;
    b.x = 2800; // 很遠
    b.hp = 30;
    b.water = 50;
    step(s, { a: input({ ult: true }) });
    expect(a.hp).toBe(CONFIG.maxHp);
    expect(a.water).toBe(WEAPONS.dew.waterMax);
    expect(b.hp).toBe(CONFIG.maxHp);
    expect(b.water).toBe(WEAPONS.can.waterMax);
    expect(a.stats.healed).toBeGreaterThanOrEqual(70 + 50);
    expect(s.events.filter((e) => e.type === 'blessed')).toHaveLength(3);
  });

  it('倒地的隊友在原地立刻復活，1.5 秒內不受傷', () => {
    const { s, c } = graceGame();
    c.x = 1500;
    c.y = 300;
    c.hp = 0;
    c.downed = true;
    c.respawnTimer = 3;
    step(s, { a: input({ ult: true }) });
    expect(c.downed).toBe(false);
    expect(c.x).toBe(1500);
    expect(c.y).toBe(300);
    expect(c.hp).toBe(CONFIG.maxHp);
    expect(c.water).toBe(WEAPONS.drill.waterMax);
    expect(s.events.some((e) => e.type === 'playerRespawn' && e.id === 'c')).toBe(true);
    run(s, DT_TICKS(1.4));
    hurtPlayer(s, c, 30);
    expect(c.hp).toBe(CONFIG.maxHp);
    run(s, DT_TICKS(0.2));
    hurtPlayer(s, c, 30);
    expect(c.hp).toBe(CONFIG.maxHp - 30);
  });
});

describe('連發噴瓶', () => {
  const F = WEAPONS.spritzer.fire;

  /** 朝右連射 sec 秒，回傳看過的每一發水滴（第一次出現時的位置與方向）。 */
  function shoot(s: GameState, sec: number) {
    const seen = new Map<number, { x: number; y: number; a: number; far: number }>();
    const p = s.players[0];
    for (let i = 0; i < DT_TICKS(sec); i++) {
      step(s, { a: input({ fire: true, aim: 0 }) });
      for (const b of s.projectiles) {
        if (b.kind !== 'spritz') continue;
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        const got = seen.get(b.id);
        if (got) got.far = Math.max(got.far, d);
        else seen.set(b.id, { x: b.x, y: b.y, a: Math.atan2(b.vy, b.vx), far: d });
      }
    }
    return [...seen.values()];
  }

  it('按住攻擊每秒射出 20 發，散布比噴壺大', () => {
    const s = openGame('spritzer');
    placeAt(s, 400, 400);
    const shots = shoot(s, 1);
    expect(shots.length).toBeGreaterThanOrEqual(19);
    expect(shots.length).toBeLessThanOrEqual(21);
    const widest = Math.max(...shots.map((d) => Math.abs(d.a)));
    expect(widest).toBeGreaterThan(CONFIG.dropletSpread * 1.3);
    expect(widest).toBeLessThanOrEqual(F.spread + 1e-9);
  });

  it('射程 170：水滴不會飛超過射程', () => {
    const s = openGame('spritzer');
    placeAt(s, 400, 400);
    const shots = shoot(s, 1);
    expect(Math.max(...shots.map((d) => d.far))).toBeLessThanOrEqual(F.range + 1e-6);
    expect(Math.max(...shots.map((d) => d.far))).toBeGreaterThan(F.range * 0.85);
  });

  it('單發傷害 5', () => {
    const s = openGame('spritzer');
    placeAt(s, 400, 400);
    const bug = addEnemy(s, 'bug', 470, 400);
    applyRoot(bug, 99);
    bug.hp = 1000;
    shoot(s, 0.5);
    const lost = 1000 - bug.hp;
    expect(lost).toBeGreaterThan(0);
    expect(lost % F.damage).toBe(0);
  });

  it('移速比噴壺快一成', () => {
    const s = openGame('spritzer');
    s.ground.paint(800, 200, 300, PURIFIED);
    const p = placeAt(s, 700, 200);
    run(s, DT_TICKS(0.5), { a: input({ mx: 1 }) });
    expect(p.x - 700).toBeCloseTo(CONFIG.speedNormal * 1.1 * 0.5, 0);
  });
});

describe('大絕：向日葵哨兵', () => {
  const U = WEAPONS.spritzer.ult;

  /** 施放者在 (400, 400)，向日葵種在 (700, 400)。 */
  function flowerGame() {
    const s = openGame('spritzer');
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    return { s, p, f: s.summons[0] };
  }

  it('在滑鼠位置種下向日葵，血量 150，存在 15 秒後消失', () => {
    const { s, p } = flowerGame();
    expect(s.summons).toHaveLength(1);
    expect(s.summons[0]).toMatchObject({ kind: 'sunflower', x: 700, y: 400, hp: U.hp, owner: p.id });
    run(s, DT_TICKS(U.duration) - 2);
    expect(s.summons).toHaveLength(1);
    run(s, 3);
    expect(s.summons).toHaveLength(0);
    expect(s.events.some((e) => e.type === 'summonGone' && !e.killed)).toBe(true);
  });

  it('滑鼠超出施放距離時，向日葵種在最遠處', () => {
    const s = openGame('spritzer');
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 5000 }) });
    expect(s.summons[0].x).toBeCloseTo(400 + WEAPONS.spritzer.castRange, 5);
  });

  it('滑鼠指在石牆上時，向日葵種在牆前面的空地上', () => {
    const map = makeMap({ width: 1600, height: 800, spawn: { x: 200, y: 400, radius: 100 }, obstacles: [{ x: 650, y: 300, w: 100, h: 200, kind: 'wall' }] });
    const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon: 'spritzer' }], seed: 1, map });
    const p = placeAt(s, 400, 400);
    p.ult = 1;
    step(s, { a: input({ ult: true, aim: 0, aimDist: 300 }) });
    const f = s.summons[0];
    expect(f.y).toBe(400);
    expect(f.x).toBeLessThanOrEqual(650 - U.radius);
    expect(f.x).toBeGreaterThan(650 - U.radius - 10);
  });

  it('自動朝範圍內的怪物噴水，擊殺記在擁有者身上', () => {
    const { s, p } = flowerGame();
    const bug = addEnemy(s, 'bug', 700 + U.range - 20, 400);
    applyRoot(bug, 99);
    run(s, DT_TICKS(6));
    expect(s.enemies).toHaveLength(0);
    expect(p.stats.kills).toBe(1);
  });

  it('範圍外的怪物不打', () => {
    const { s } = flowerGame();
    const bug = addEnemy(s, 'bug', 700 + U.range + 60, 400);
    applyRoot(bug, 99);
    run(s, DT_TICKS(2));
    expect(bug.hp).toBe(CONFIG.bugHp);
  });

  it('持續淨化周圍；淨化不集氣，但記入擁有者的淨化統計', () => {
    const { s, p } = flowerGame();
    expect(p.stats.purified).toBeGreaterThan(50); // 種下就淨化一圈
    s.ground.paint(700, 400, U.auraRadius + 20, WITHERED); // 被枯萎回去之後，會再淨化回來
    const before = p.stats.purified;
    run(s, DT_TICKS(1));
    expect(p.ult).toBe(0);
    expect(p.stats.purified).toBeGreaterThan(before + 50);
    expect(s.ground.at(700 + U.auraRadius - 15, 400)).toBe(PURIFIED);
    expect(s.ground.at(700, 400 - U.auraRadius + 15)).toBe(PURIFIED);
  });

  it('附近同時有玩家和向日葵時，枯萎蟲去咬向日葵', () => {
    const { s, p, f } = flowerGame();
    p.x = 620;
    p.y = 470;
    const bug = addEnemy(s, 'bug', 640, 500); // 離玩家比較近
    bug.hp = 99999;
    run(s, DT_TICKS(3));
    expect(f.hp).toBeLessThan(U.hp);
    expect(s.events.some((e) => e.type === 'playerHurt')).toBe(false);
    expect(Math.hypot(bug.x - f.x, bug.y - f.y)).toBeLessThan(Math.hypot(bug.x - p.x, bug.y - p.y));
  });

  it('孢子打到向日葵會扣血', () => {
    const { s, p, f } = flowerGame();
    p.x = 100; // 玩家離孢子噴吐者很遠
    const spitter = addEnemy(s, 'spitter', 700, 400 - U.range - 80);
    spitter.hp = 99999;
    run(s, DT_TICKS(4));
    expect(s.events.some((e) => e.type === 'sporeLand')).toBe(true);
    expect(f.hp).toBeLessThan(U.hp);
  });

  it('被打死就提早消失並送出事件', () => {
    const { s, f } = flowerGame();
    f.hp = 5;
    const bug = addEnemy(s, 'bug', 740, 400);
    bug.hp = 99999;
    run(s, DT_TICKS(2));
    expect(s.summons).toHaveLength(0);
    expect(s.events.some((e) => e.type === 'summonGone' && e.killed && e.kind === 'sunflower')).toBe(true);
  });

  it('擁有者倒地後照常存在並記入統計；擁有者離開後照常存在，但不記給任何人', () => {
    for (const leave of ['down', 'gone'] as const) {
      const { s, p } = flowerGame();
      if (leave === 'down') {
        p.hp = 0;
        p.downed = true;
        p.respawnTimer = 99;
      } else {
        s.players = [];
      }
      const kills = p.stats.kills;
      const bug = addEnemy(s, 'bug', 700 + U.range - 20, 400);
      applyRoot(bug, 99);
      const before = s.ground.purifiedCount;
      run(s, DT_TICKS(6));
      expect(s.summons).toHaveLength(1);
      expect(s.enemies).toHaveLength(0);
      expect(s.ground.purifiedCount).toBeGreaterThan(before);
      expect(p.stats.kills).toBe(leave === 'down' ? kills + 1 : kills);
    }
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
