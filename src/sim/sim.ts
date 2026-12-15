import { CONFIG, difficultyFor } from '../config';
import { BLOCKED, Ground, PURIFIED, WITHERED } from './ground';
import { MAIN_MAP, type MapDef } from './map';
import { movePlayer, resolveCircle, type Circle } from './movement';
import { randRange } from './rng';
import {
  IDLE_INPUT,
  type Enemy,
  type EnemyKind,
  type GameState,
  type Nest,
  type Player,
  type PlayerInput,
  type PlayerSlot,
} from './types';

export interface CreateGameOptions {
  players: PlayerSlot[];
  seed: number;
  map?: MapDef;
}

export function spawnPoint(map: MapDef, index: number): { x: number; y: number } {
  const offsets = [
    [0, 0],
    [-50, 10],
    [50, 10],
    [0, 50],
  ];
  const [ox, oy] = offsets[index % offsets.length];
  return { x: map.spawn.x + ox, y: map.spawn.y + oy };
}

export function createGame({ players, seed, map = MAIN_MAP }: CreateGameOptions): GameState {
  const ground = new Ground(map, CONFIG.cellSize);
  if (map.spawn.radius > 0) ground.paint(map.spawn.x, map.spawn.y, map.spawn.radius, PURIFIED);
  ground.drainChanges(); // 初始狀態雙方都能自己算出來，不需要傳

  const state: GameState = {
    tick: 0,
    timeLeft: CONFIG.matchDuration,
    phase: 'playing',
    map,
    ground,
    players: [],
    enemies: [],
    nests: [],
    droplets: [],
    spores: [],
    events: [],
    nextId: 1,
    rng: seed | 0,
    difficulty: difficultyFor(players.length),
    result: null,
  };
  for (const slot of players) state.players.push(newPlayer(slot, spawnPoint(map, slot.color)));
  for (const n of map.nests) {
    const hp = Math.round(CONFIG.nestBaseHp * state.difficulty.nestHp);
    state.nests.push({
      id: state.nextId++,
      x: n.x,
      y: n.y,
      hp,
      maxHp: hp,
      alive: true,
      spawnTimer: CONFIG.nestSpawnFirstDelay,
      spawnIndex: 0,
      spreadAcc: 0,
    });
  }
  return state;
}

function newPlayer(slot: PlayerSlot, at: { x: number; y: number }): Player {
  return {
    ...slot,
    x: at.x,
    y: at.y,
    aim: 0,
    hp: CONFIG.maxHp,
    water: CONFIG.waterMax,
    ult: 0,
    submerged: false,
    spraying: false,
    downed: false,
    respawnTimer: 0,
    sprayCooldown: 0,
    sinceHurt: 999,
    lastSeq: 0,
    stats: { purified: 0, kills: 0, nestDamage: 0, downs: 0 },
  };
}

/** 推進一格模擬。inputs 以玩家 id 為鍵；沒給的玩家視為不動。 */
export function step(state: GameState, inputs: Record<string, PlayerInput>): void {
  if (state.phase !== 'playing') return;
  const dt = 1 / CONFIG.tickRate;
  state.tick++;

  for (const p of state.players) updatePlayer(state, p, inputs[p.id] ?? IDLE_INPUT, dt);
  for (const n of state.nests) if (n.alive) updateNest(state, n, dt);
  for (const e of [...state.enemies]) updateEnemy(state, e, dt);
  updateDroplets(state, dt);
  updateSpores(state, dt);

  state.timeLeft -= dt;
  if (state.timeLeft <= 1e-6) endMatch(state);
}

// ── 怪物 ──

/** 直接放一隻怪物（測試與除錯用；正式對局由巢穴生成）。 */
export function addEnemy(state: GameState, kind: EnemyKind, x: number, y: number, nestId = 0): Enemy {
  const e: Enemy = {
    id: state.nextId++,
    kind,
    x,
    y,
    hp: kind === 'bug' ? CONFIG.bugHp : CONFIG.spitterHp,
    nestId,
    attackCd: kind === 'spitter' ? CONFIG.spitterCooldown * 0.5 : 0,
    retarget: 0,
    goalX: x,
    goalY: y,
    vx: 0,
    vy: 0,
    stuck: 0,
    detour: 0,
    detourAngle: 0,
  };
  state.enemies.push(e);
  return e;
}

/** 範圍內最近、看得見（沒倒地、沒潛入）的玩家。 */
function nearestVisible(state: GameState, x: number, y: number, range: number): Player | null {
  let best: Player | null = null;
  let bestD = range * range;
  for (const p of state.players) {
    if (p.downed || p.submerged) continue;
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** 在範圍內找一格淨化地。pickNearest=false 時隨機挑一格。 */
function findPurifiedCell(state: GameState, x: number, y: number, range: number, pickNearest: boolean) {
  const g = state.ground;
  const s = g.cellSize;
  const c0 = Math.max(0, Math.floor((x - range) / s));
  const c1 = Math.min(g.cols - 1, Math.floor((x + range) / s));
  const r0 = Math.max(0, Math.floor((y - range) / s));
  const r1 = Math.min(g.rows - 1, Math.floor((y + range) / s));
  let best: { x: number; y: number } | null = null;
  let bestScore = Infinity;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (g.cells[r * g.cols + c] !== PURIFIED) continue;
      const cx = (c + 0.5) * s;
      const cy = (r + 0.5) * s;
      const d = Math.hypot(cx - x, cy - y);
      if (d > range) continue;
      const score = pickNearest ? d + randRange(state, 0, 90) : randRange(state, 0, 1);
      if (score < bestScore) {
        bestScore = score;
        best = { x: cx, y: cy };
      }
    }
  }
  return best;
}

function updateEnemy(state: GameState, e: Enemy, dt: number) {
  const r = enemyRadius(e);
  // 擊退
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  const decay = Math.exp(-6 * dt);
  e.vx *= decay;
  e.vy *= decay;
  e.attackCd -= dt;

  if (e.kind === 'bug') {
    const target = nearestVisible(state, e.x, e.y, CONFIG.bugAggroRange);
    if (target) {
      e.goalX = target.x;
      e.goalY = target.y;
    } else {
      e.retarget -= dt;
      const reached = Math.hypot(e.goalX - e.x, e.goalY - e.y) < 8;
      if (e.retarget <= 0 || reached) {
        e.retarget = CONFIG.bugRetargetInterval;
        const cell = findPurifiedCell(state, e.x, e.y, CONFIG.bugHuntRadius, true);
        if (cell) {
          e.goalX = cell.x;
          e.goalY = cell.y;
        } else {
          const a = randRange(state, 0, Math.PI * 2);
          e.goalX = e.x + Math.cos(a) * 120;
          e.goalY = e.y + Math.sin(a) * 120;
        }
      }
    }
    const dx = e.goalX - e.x;
    const dy = e.goalY - e.y;
    const dist = Math.hypot(dx, dy);
    const stopAt = target ? r + CONFIG.playerRadius : 2;
    const speed = CONFIG.bugSpeed * (state.ground.at(e.x, e.y) === PURIFIED ? CONFIG.enemySlowOnPurified : 1);
    if (dist > stopAt) moveEnemy(state, e, Math.atan2(dy, dx), Math.min(dist - stopAt, speed * dt), dt);
    else resolveCircle(e, r, state.map, nestSolids(state));
    state.ground.paint(e.x, e.y, CONFIG.bugTrailRadius, WITHERED);

    if (target && e.attackCd <= 0 && Math.hypot(target.x - e.x, target.y - e.y) <= r + CONFIG.playerRadius + 4) {
      e.attackCd = CONFIG.bugAttackCooldown;
      hurtPlayer(state, target, CONFIG.bugDamage);
    }
    return;
  }

  // 孢子噴吐者：站著不動，朝玩家或淨化地吐孢子
  resolveCircle(e, r, state.map, nestSolids(state));
  if (e.attackCd > 0) return;
  const target = nearestVisible(state, e.x, e.y, CONFIG.spitterRange);
  const aim = target ? { x: target.x, y: target.y } : findPurifiedCell(state, e.x, e.y, CONFIG.spitterRange, false);
  if (!aim) {
    e.attackCd = 0.5;
    return;
  }
  e.attackCd = CONFIG.spitterCooldown;
  const dx = aim.x - e.x;
  const dy = aim.y - e.y;
  const dist = Math.max(1, Math.hypot(dx, dy));
  state.spores.push({
    id: state.nextId++,
    x: e.x,
    y: e.y,
    vx: (dx / dist) * CONFIG.sporeSpeed,
    vy: (dy / dist) * CONFIG.sporeSpeed,
    life: dist / CONFIG.sporeSpeed,
  });
  state.events.push({ type: 'sporeShot', x: e.x, y: e.y });
}

/** 朝 angle 走 stepLen；被擋住一陣子就沿著垂直方向繞路。 */
function moveEnemy(state: GameState, e: Enemy, angle: number, stepLen: number, dt: number) {
  const r = enemyRadius(e);
  const solids = nestSolids(state);
  if (e.detour > 0) {
    e.detour -= dt;
    angle = e.detourAngle;
  }
  const x0 = e.x;
  const y0 = e.y;
  e.x += Math.cos(angle) * stepLen;
  e.y += Math.sin(angle) * stepLen;
  resolveCircle(e, r, state.map, solids);
  const progress = (e.x - x0) * Math.cos(angle) + (e.y - y0) * Math.sin(angle);
  if (progress >= stepLen * 0.4) {
    e.stuck = 0;
    return;
  }
  e.stuck += dt;
  if (e.stuck < 0.25) return;
  // 試探左右兩側，挑走得通的那邊
  e.stuck = 0;
  const options = [angle + Math.PI / 2, angle - Math.PI / 2];
  if (randRange(state, 0, 1) < 0.5) options.reverse();
  const free = options.find((a) => {
    const probe = { x: e.x + Math.cos(a) * 40, y: e.y + Math.sin(a) * 40 };
    return !resolveCircle(probe, r, state.map, solids);
  });
  e.detourAngle = free ?? options[0];
  e.detour = 1.1;
}

function updateSpores(state: GameState, dt: number) {
  const out = [];
  for (const sp of state.spores) {
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.life -= dt;
    if (sp.life > 0) {
      out.push(sp);
      continue;
    }
    state.ground.paint(sp.x, sp.y, CONFIG.sporeWitherRadius, WITHERED);
    for (const p of state.players) {
      if (Math.hypot(p.x - sp.x, p.y - sp.y) <= CONFIG.sporeDamageRadius + CONFIG.playerRadius) {
        hurtPlayer(state, p, CONFIG.sporeDamage);
      }
    }
    state.events.push({ type: 'sporeLand', x: sp.x, y: sp.y });
  }
  state.spores = out;
}

// ── 玩家受傷與復活 ──

function hurtPlayer(state: GameState, p: Player, amount: number) {
  if (p.downed) return;
  p.hp -= amount;
  p.sinceHurt = 0;
  state.events.push({ type: 'playerHurt', id: p.id });
  if (p.hp > 0) return;
  p.hp = 0;
  p.downed = true;
  p.submerged = false;
  p.spraying = false;
  p.respawnTimer = CONFIG.respawnTime;
  p.stats.downs++;
  state.events.push({ type: 'playerDown', id: p.id, x: p.x, y: p.y });
}

// ── 巢穴 ──

function updateNest(state: GameState, n: Nest, dt: number) {
  const g = state.ground;
  n.spreadAcc += CONFIG.nestSpreadPerSec * state.difficulty.spread * dt;
  const nearNest = CONFIG.nestRadius + CONFIG.cellSize * 1.5;
  while (n.spreadAcc >= 1) {
    n.spreadAcc -= 1;
    // 距離用 R*u（而非 R*sqrt(u)），讓抽樣集中在巢穴附近
    const a = randRange(state, 0, Math.PI * 2);
    const d = randRange(state, 0, CONFIG.nestSpreadRadius);
    const i = g.indexAt(n.x + Math.cos(a) * d, n.y + Math.sin(a) * d);
    if (i < 0 || g.cells[i] !== PURIFIED) continue;
    if (d <= nearNest || g.hasWitheredNeighbor(i)) g.setIndex(i, WITHERED);
  }

  n.spawnTimer -= dt;
  if (n.spawnTimer <= 0) {
    const mine = state.enemies.filter((e) => e.nestId === n.id).length;
    if (mine < state.difficulty.spawnCap) {
      const pattern = CONFIG.nestSpawnPattern;
      spawnEnemy(state, n, pattern[n.spawnIndex++ % pattern.length]);
      n.spawnTimer = CONFIG.nestSpawnInterval;
    } else {
      n.spawnTimer = 1;
    }
  }
}

function spawnEnemy(state: GameState, n: Nest, kind: EnemyKind) {
  const a = randRange(state, 0, Math.PI * 2);
  const d = CONFIG.nestRadius + randRange(state, 30, 90);
  const pos = { x: n.x + Math.cos(a) * d, y: n.y + Math.sin(a) * d };
  const r = kind === 'bug' ? CONFIG.bugRadius : CONFIG.spitterRadius;
  resolveCircle(pos, r, state.map, nestSolids(state));
  addEnemy(state, kind, pos.x, pos.y, n.id);
  state.events.push({ type: 'enemySpawn', x: pos.x, y: pos.y });
}

function damageNest(state: GameState, n: Nest, amount: number, byId: string) {
  if (!n.alive) return;
  const dealt = Math.min(n.hp, amount);
  n.hp -= dealt;
  const by = state.players.find((p) => p.id === byId);
  if (by) by.stats.nestDamage += dealt;
  if (n.hp <= 0) {
    n.alive = false;
    purifyBy(state, byId, n.x, n.y, CONFIG.nestBurstRadius);
    state.events.push({ type: 'nestDestroyed', x: n.x, y: n.y });
  }
}

function damageEnemy(state: GameState, e: Enemy, amount: number, byId: string) {
  if (e.hp <= 0) return;
  e.hp -= amount;
  if (e.hp > 0) return;
  state.enemies = state.enemies.filter((x) => x !== e);
  const by = state.players.find((p) => p.id === byId);
  if (by) by.stats.kills++;
  state.events.push({ type: 'enemyKilled', x: e.x, y: e.y, kind: e.kind });
}

export function enemyRadius(e: Enemy): number {
  return e.kind === 'bug' ? CONFIG.bugRadius : CONFIG.spitterRadius;
}

function updatePlayer(state: GameState, p: Player, input: PlayerInput, dt: number) {
  p.aim = input.aim;
  p.lastSeq = Math.max(p.lastSeq, input.seq);

  if (p.downed) {
    p.spraying = false;
    p.respawnTimer -= dt;
    if (p.respawnTimer > 0) return;
    const at = spawnPoint(state.map, p.color); // 用顏色當出生點編號，有人離開也不會錯位
    p.x = at.x;
    p.y = at.y;
    p.hp = CONFIG.maxHp;
    p.water = CONFIG.waterMax;
    p.downed = false;
    p.sinceHurt = 999;
    state.events.push({ type: 'playerRespawn', id: p.id });
    return;
  }

  p.sinceHurt += dt;
  if (p.sinceHurt >= CONFIG.regenDelay) p.hp = Math.min(CONFIG.maxHp, p.hp + CONFIG.regenPerSec * dt);

  movePlayer(p, input, state.ground, state.map, nestSolids(state), dt);
  if (input.ult && p.ult >= 1) castUlt(state, p);

  if (p.submerged) {
    p.spraying = false;
    p.sprayCooldown = Math.max(0, p.sprayCooldown - dt);
    p.water = Math.min(CONFIG.waterMax, p.water + CONFIG.waterRefillSubmerged * dt);
    return;
  }

  p.spraying = input.fire && p.water >= CONFIG.waterPerDroplet;
  p.sprayCooldown -= dt;
  if (p.spraying) {
    while (p.sprayCooldown <= 0 && p.water >= CONFIG.waterPerDroplet) {
      p.sprayCooldown += CONFIG.sprayInterval;
      p.water -= CONFIG.waterPerDroplet;
      const a = input.aim + randRange(state, -CONFIG.dropletSpread, CONFIG.dropletSpread);
      const reach = CONFIG.sprayRange * randRange(state, CONFIG.dropletMinReach, 1);
      state.droplets.push({
        x: p.x + Math.cos(a) * CONFIG.playerRadius,
        y: p.y + Math.sin(a) * CONFIG.playerRadius,
        vx: Math.cos(a) * CONFIG.dropletSpeed,
        vy: Math.sin(a) * CONFIG.dropletSpeed,
        life: reach / CONFIG.dropletSpeed,
        owner: p.id,
      });
    }
  } else {
    p.sprayCooldown = Math.max(0, p.sprayCooldown);
    p.water = Math.min(CONFIG.waterMax, p.water + CONFIG.waterRefillIdle * dt);
  }
}

export function nestSolids(state: GameState): Circle[] {
  return state.nests.filter((n) => n.alive).map((n) => ({ x: n.x, y: n.y, r: CONFIG.nestRadius }));
}

function purifyBy(state: GameState, ownerId: string, x: number, y: number, r: number, chargeUlt = true) {
  const n = state.ground.paint(x, y, r, PURIFIED);
  if (n === 0) return;
  const owner = state.players.find((p) => p.id === ownerId);
  if (!owner) return;
  owner.stats.purified += n;
  if (chargeUlt) owner.ult = Math.min(1, owner.ult + n / CONFIG.ultCellsToCharge);
}

// ── 大絕 ──

function castUlt(state: GameState, p: Player) {
  p.ult = 0;
  purifyBy(state, p.id, p.x, p.y, CONFIG.ultRadius, false);
  for (const e of [...state.enemies]) {
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > CONFIG.ultDamageRadius + enemyRadius(e)) continue;
    const k = d > 0.01 ? CONFIG.ultKnockback / d : 0;
    e.vx += dx * k;
    e.vy += dy * k;
    damageEnemy(state, e, CONFIG.ultDamage, p.id);
  }
  for (const n of state.nests) {
    if (n.alive && Math.hypot(n.x - p.x, n.y - p.y) <= CONFIG.ultRadius + CONFIG.nestRadius) {
      damageNest(state, n, CONFIG.ultNestDamage, p.id);
    }
  }
  state.events.push({ type: 'ult', x: p.x, y: p.y, by: p.id });
}

// ── 計分 ──

/** 依淨化率給星數；0 代表未過關。 */
export function starsFor(coverage: number): number {
  let stars = 0;
  for (const t of CONFIG.starThresholds) if (coverage >= t - 1e-9) stars++;
  return stars;
}

function endMatch(state: GameState) {
  state.phase = 'ended';
  state.timeLeft = 0;
  const coverage = state.ground.coverage();
  const stars = starsFor(coverage);
  state.result = {
    coverage,
    stars,
    cleared: stars > 0,
    players: state.players.map((p) => ({ id: p.id, name: p.name, color: p.color, stats: { ...p.stats } })),
  };
  state.events.push({ type: 'end' });
}

function updateDroplets(state: GameState, dt: number) {
  const out = [];
  next: for (const d of state.droplets) {
    const px = d.x;
    const py = d.y;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.life -= dt;

    if (state.ground.at(d.x, d.y) === BLOCKED) {
      purifyBy(state, d.owner, px, py, CONFIG.dropletSplatRadius * 0.6);
      continue;
    }
    for (const n of state.nests) {
      const r = CONFIG.nestRadius + CONFIG.dropletRadius;
      if (n.alive && (d.x - n.x) ** 2 + (d.y - n.y) ** 2 < r * r) {
        damageNest(state, n, CONFIG.dropletDamage, d.owner);
        continue next;
      }
    }
    for (const e of state.enemies) {
      const r = enemyRadius(e) + CONFIG.dropletRadius;
      if ((d.x - e.x) ** 2 + (d.y - e.y) ** 2 < r * r) {
        state.events.push({ type: 'enemyHit', x: d.x, y: d.y });
        damageEnemy(state, e, CONFIG.dropletDamage, d.owner);
        purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletTrailRadius * 1.5);
        continue next;
      }
    }
    if (d.life <= 0) {
      purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletSplatRadius);
      continue;
    }
    purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletTrailRadius);
    out.push(d);
  }
  state.droplets = out;
}
