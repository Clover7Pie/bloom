// 各武器的主武器與大絕。模擬主迴圈只呼叫 fireWeapon / castUlt / updateProjectiles，
// 依玩家的武器分派到各自的行為。
import { CONFIG, WEAPONS, type WeaponId } from '../config';
import { BLOCKED, type Ground } from './ground';
import { applyRoot, applySlow, applyVuln, damageEnemy, damageNest, distToSegment, enemyRadius, purifyBy, purifyLine, purifySector } from './combat';
import { stepDash } from './movement';
import { randRange } from './rng';
import type { GameState, Player, PlayerInput, Projectile, Zone } from './types';

/** 這一格按住攻擊時的行為（已確定玩家沒倒地、沒潛入）。回傳這一格是否真的在攻擊。 */
export function fireWeapon(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  switch (p.weapon) {
    case 'balloon':
      return fireBalloon(state, p, input, dt);
    case 'jet':
      return fireJet(state, p, input, dt);
    case 'hose':
      if (p.water < minWaterToFire(p.weapon)) return false;
      p.beamAim = nextBeamAim(p.weapon, p.beamAim, input.aim, true);
      return fireBeam(state, p, p.beamAim, dt, HOSE.fire);
    case 'seeder':
      return fireSeeder(state, p, dt);
    case 'mister':
      return fireMister(state, p, input, dt);
    case 'blower':
      return fireBlower(state, p, input, dt);
    case 'dew':
      return fireDew(state, p, input, dt);
    case 'drill':
      if (p.water < minWaterToFire(p.weapon)) return false;
      p.beamAim = input.aim; // 鑽根機的水柱很短，直接跟著瞄準
      return fireBeam(state, p, p.beamAim, dt, DRILL.fire);
    default:
      return fireCan(state, p, input, dt);
  }
}

/** 施放大絕（已確定集滿）。 */
export function castUlt(state: GameState, p: Player, input: PlayerInput) {
  p.ult = 0;
  switch (p.weapon) {
    case 'balloon':
      rainUlt(state, p, input);
      break;
    case 'hose':
      riverUlt(state, p, input);
      break;
    case 'jet':
      p.buff = { kind: 'torrent', left: JET.ult.duration };
      break;
    case 'seeder':
      p.buff = { kind: 'sprint', left: SEEDER.ult.duration, rams: [] };
      break;
    case 'mister':
      fogUlt(state, p, input);
      break;
    case 'blower':
      cageUlt(state, p, input);
      break;
    case 'dew':
      graceUlt(state, p);
      break;
    case 'drill':
      p.dash = { dx: Math.cos(input.aim), dy: Math.sin(input.aim), left: DRILL.ult.distance, hits: [] }; // 衝刺途中無敵
      break;
    default:
      bloomUlt(state, p);
  }
  state.events.push({ type: 'ult', x: p.x, y: p.y, by: p.id, weapon: p.weapon, angle: input.aim });
}

// ── 噴壺 ──

function fireCan(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  if (p.water < CONFIG.waterPerDroplet) return false;
  p.sprayCooldown -= dt;
  while (p.sprayCooldown <= 0 && p.water >= CONFIG.waterPerDroplet) {
    p.sprayCooldown += CONFIG.sprayInterval;
    p.water -= CONFIG.waterPerDroplet;
    const a = input.aim + randRange(state, -CONFIG.dropletSpread, CONFIG.dropletSpread);
    const reach = CONFIG.sprayRange * randRange(state, CONFIG.dropletMinReach, 1);
    const life = reach / CONFIG.dropletSpeed;
    state.projectiles.push({
      id: state.nextId++,
      kind: 'drop',
      x: p.x + Math.cos(a) * CONFIG.playerRadius,
      y: p.y + Math.sin(a) * CONFIG.playerRadius,
      vx: Math.cos(a) * CONFIG.dropletSpeed,
      vy: Math.sin(a) * CONFIG.dropletSpeed,
      life,
      maxLife: life,
      owner: p.id,
      fromUlt: false,
      falling: false,
    });
  }
  return true;
}

/** 生命綻放：以自身為中心的大圓，淨化、傷害、擊退，也打巢穴。 */
function bloomUlt(state: GameState, p: Player) {
  purifyBy(state, p.id, p.x, p.y, CONFIG.ultRadius, true);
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
}

// ── 水柱（澆花水管、鑽根機共用）──

export interface BeamParams {
  range: number;
  width: number; // 沿線的淨化與命中半徑
  tipRadius: number; // 末端的淨化半徑
  dps: number;
  nestMul: number; // 打巢穴的傷害倍率
  waterPerSec: number;
}

/** 角度 from 往 to 轉，最多轉 maxStep（走最短的方向）。 */
export function turnToward(from: number, to: number, maxStep: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= maxStep) return to;
  return from + Math.sign(d) * maxStep;
}

/**
 * 水柱從 (x, y) 朝 angle 射出 range 遠，碰到石牆、地圖邊界或巢穴就停下。
 * 回傳終點與擋住它的巢穴索引（-1 = 沒有）。畫面也用它來畫水柱。
 */
export function beamEnd(
  ground: Ground,
  nests: readonly { x: number; y: number; alive: boolean }[],
  x: number,
  y: number,
  angle: number,
  range: number,
): { x: number; y: number; nest: number } {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let len = range;
  const stepLen = ground.cellSize / 2;
  for (let t = stepLen; t <= range; t += stepLen) {
    if (ground.at(x + dx * t, y + dy * t) === BLOCKED) {
      len = Math.max(0, t - stepLen / 2);
      break;
    }
  }
  let nest = -1;
  const R = CONFIG.nestRadius;
  nests.forEach((n, i) => {
    if (!n.alive) return;
    const proj = (n.x - x) * dx + (n.y - y) * dy;
    if (proj <= 0) return;
    const perp2 = (n.x - x) ** 2 + (n.y - y) ** 2 - proj * proj;
    if (perp2 > R * R) return;
    const hit = proj - Math.sqrt(R * R - perp2);
    if (hit < len) {
      len = Math.max(0, hit);
      nest = i;
    }
  });
  return { x: x + dx * len, y: y + dy * len, nest };
}

/** 噴一格水柱：沿線淨化、傷害沿線所有怪物、打擋住它的巢穴。沒水就噴不出來。 */
function fireBeam(state: GameState, p: Player, angle: number, dt: number, b: BeamParams): boolean {
  const cost = b.waterPerSec * dt;
  if (p.water < cost) return false;
  p.water -= cost;
  const end = beamEnd(state.ground, state.nests, p.x, p.y, angle, b.range);
  const sx = p.x + Math.cos(angle) * CONFIG.playerRadius;
  const sy = p.y + Math.sin(angle) * CONFIG.playerRadius;
  purifyLine(state, p.id, sx, sy, end.x, end.y, b.width);
  purifyBy(state, p.id, end.x, end.y, b.tipRadius);
  const hitFx = state.tick % 6 === 0;
  for (const e of [...state.enemies]) {
    if (distToSegment(e.x, e.y, p.x, p.y, end.x, end.y) > b.width + enemyRadius(e)) continue;
    if (hitFx) state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    damageEnemy(state, e, b.dps * dt, p.id);
  }
  if (end.nest >= 0) damageNest(state, state.nests[end.nest], b.dps * b.nestMul * dt, p.id);
  return true;
}

// ── 澆花水管 ──

const HOSE = WEAPONS.hose;

/**
 * 下一格的水柱角度：在噴就以有限轉速追向瞄準，沒在噴（包括倒地、潛入、沒水）就直接跟著瞄準。
 * 房主模擬與客戶端預測共用，兩邊才會算出一樣的角度。
 */
export function nextBeamAim(weapon: WeaponId, beamAim: number, aim: number, spraying: boolean): number {
  if (!spraying || weapon !== 'hose') return aim;
  return turnToward(beamAim, aim, HOSE.fire.turnRate / CONFIG.tickRate);
}

/** 大地脈流：朝瞄準方向的長條洪流，淨化整條、傷害並把怪物推往兩側。 */
function riverUlt(state: GameState, p: Player, input: PlayerInput) {
  const u = HOSE.ult;
  const dx = Math.cos(input.aim);
  const dy = Math.sin(input.aim);
  const x1 = p.x + dx * u.length;
  const y1 = p.y + dy * u.length;
  const half = u.width / 2;
  purifyLine(state, p.id, p.x, p.y, x1, y1, half, true);
  for (const e of [...state.enemies]) {
    if (distToSegment(e.x, e.y, p.x, p.y, x1, y1) > half + enemyRadius(e)) continue;
    const side = dx * (e.y - p.y) - dy * (e.x - p.x) >= 0 ? 1 : -1;
    e.vx += -dy * side * u.push;
    e.vy += dx * side * u.push;
    damageEnemy(state, e, u.damage, p.id);
  }
}

// ── 高壓水槍 ──

const JET = WEAPONS.jet;

function fireJet(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  const f = JET.fire;
  if (p.water < f.water) return false;
  const torrent = p.buff?.kind === 'torrent';
  const interval = torrent ? f.interval / JET.ult.rateMul : f.interval;
  p.sprayCooldown -= dt;
  while (p.sprayCooldown <= 0 && p.water >= f.water) {
    p.sprayCooldown += interval;
    p.water -= f.water;
    const dx = Math.cos(input.aim);
    const dy = Math.sin(input.aim);
    const life = f.range / f.speed;
    state.projectiles.push({
      id: state.nextId++,
      kind: 'jet',
      x: p.x + dx * CONFIG.playerRadius,
      y: p.y + dy * CONFIG.playerRadius,
      vx: dx * f.speed,
      vy: dy * f.speed,
      life,
      maxLife: life,
      owner: p.id,
      fromUlt: torrent, // 激流穿透期間射出的水彈，淨化不集氣（避免大絕連鎖）
      falling: false,
      pierce: torrent ? Number.MAX_SAFE_INTEGER : f.pierce,
      hits: [],
      burst: torrent ? JET.ult.burstRadius : 0,
    });
    state.events.push({ type: 'shot', by: p.id, weapon: p.weapon, x: p.x, y: p.y, a: input.aim });
  }
  return true;
}

/** 激流穿透期間的爆點（大絕產生的淨化，不集氣）。 */
function jetBurst(state: GameState, b: Projectile, x: number, y: number) {
  if (!b.burst) return;
  purifyBy(state, b.owner, x, y, b.burst, true);
  state.events.push({ type: 'splash', x, y, r: b.burst });
}

/**
 * 高壓水彈：沿途淨化細線，穿透怪物（每隻只打一次），撞牆、打到巢穴或穿透次數用完就消失。
 * 一格內飛過的線段上，怪物、石牆、巢穴依沿線距離由近到遠結算。
 * 激流穿透期間射出的水彈 fromUlt = true，淨化全部不集氣。
 */
function updateJet(state: GameState, b: Projectile, dt: number): boolean {
  const f = JET.fire;
  const x0 = b.x;
  const y0 = b.y;
  const move = Math.min(dt, b.life); // 最後一格只飛到射程盡頭，不超過
  b.x += b.vx * move;
  b.y += b.vy * move;
  b.life -= dt;
  const len = Math.hypot(b.x - x0, b.y - y0);
  const ux = len > 0 ? (b.x - x0) / len : 0;
  const uy = len > 0 ? (b.y - y0) / len : 0;
  const at = (t: number) => ({ x: x0 + ux * t, y: y0 + uy * t });

  // 這段線段上最先碰到的石牆或地圖邊界
  let wallT = Infinity;
  const stepLen = state.ground.cellSize / 2;
  for (let t = stepLen; ; t += stepLen) {
    const tt = Math.min(t, len); // 每半格取樣一次，最後一次剛好取在線段終點
    const q = at(tt);
    if (state.ground.at(q.x, q.y) === BLOCKED) {
      wallT = Math.max(0, tt - stepLen / 2);
      break;
    }
    if (tt >= len) break;
  }
  // 這段線段上最先碰到的巢穴
  let nestT = Infinity;
  let nestHit = -1;
  const R = CONFIG.nestRadius + CONFIG.dropletRadius;
  state.nests.forEach((n, k) => {
    if (!n.alive) return;
    const proj = (n.x - x0) * ux + (n.y - y0) * uy;
    const perp2 = (n.x - x0) ** 2 + (n.y - y0) ** 2 - proj * proj;
    if (perp2 > R * R) return;
    const t = Math.max(0, proj - Math.sqrt(R * R - perp2));
    if (t <= len && t < nestT) {
      nestT = t;
      nestHit = k;
    }
  });
  const stopT = Math.min(wallT, nestT);

  // 線段上可以打到的怪物，依沿線距離排序
  const hits = (b.hits ??= []);
  const targets = state.enemies
    .filter((e) => !hits.includes(e.id) && distToSegment(e.x, e.y, x0, y0, b.x, b.y) <= enemyRadius(e) + CONFIG.dropletRadius)
    .map((e) => ({ e, t: Math.max(0, Math.min(len, (e.x - x0) * ux + (e.y - y0) * uy)) }))
    .filter((c) => c.t <= stopT)
    .sort((a, c) => a.t - c.t);
  for (const { e, t } of targets) {
    hits.push(e.id);
    state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    jetBurst(state, b, e.x, e.y);
    damageEnemy(state, e, f.damage, b.owner);
    b.pierce = (b.pierce ?? 0) - 1;
    if (b.pierce < 0) {
      const q = at(t);
      purifyLine(state, b.owner, x0, y0, q.x, q.y, f.trailRadius, b.fromUlt);
      return false;
    }
  }

  if (stopT <= len) {
    const q = at(stopT);
    purifyLine(state, b.owner, x0, y0, q.x, q.y, f.trailRadius, b.fromUlt);
    if (nestHit >= 0 && nestT <= wallT) damageNest(state, state.nests[nestHit], f.damage, b.owner);
    else purifyBy(state, b.owner, q.x, q.y, f.splashRadius * 0.6, b.fromUlt);
    jetBurst(state, b, q.x, q.y);
    return false;
  }
  purifyLine(state, b.owner, x0, y0, b.x, b.y, f.trailRadius, b.fromUlt);
  if (b.life <= 0) {
    purifyBy(state, b.owner, b.x, b.y, f.splashRadius, b.fromUlt);
    jetBurst(state, b, b.x, b.y);
    return false;
  }
  return true;
}

// ── 播種推車 ──

const SEEDER = WEAPONS.seeder;

/** 在腳邊撒種：淨化腳邊一圈，對圈內的怪物造成微弱的持續傷害。疾走期間的淨化不集氣。 */
function fireSeeder(state: GameState, p: Player, dt: number): boolean {
  const f = SEEDER.fire;
  const cost = f.waterPerSec * dt;
  if (p.water < cost) return false;
  p.water -= cost;
  purifyBy(state, p.id, p.x, p.y, f.radius, p.buff?.kind === 'sprint');
  for (const e of [...state.enemies]) {
    if (Math.hypot(e.x - p.x, e.y - p.y) > f.radius + enemyRadius(e)) continue;
    damageEnemy(state, e, f.dps * dt, p.id);
  }
  return true;
}

/**
 * 自身強化每一格的效果（移動之後呼叫，潛入時也照常）。
 * 花海疾走：腳下一大圈淨化（不集氣），撞到的怪物往側面撞飛並受傷。
 */
export function updateBuff(state: GameState, p: Player, input: PlayerInput, dt: number) {
  const b = p.buff;
  if (b?.kind !== 'sprint') return;
  const u = SEEDER.ult;
  purifyBy(state, p.id, p.x, p.y, u.radius, true);
  const rams = (b.rams ??= []);
  for (const r of rams) r.cd -= dt;
  b.rams = rams.filter((r) => r.cd > 0);
  const len = Math.hypot(input.mx, input.my);
  for (const e of [...state.enemies]) {
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > CONFIG.playerRadius + enemyRadius(e) + 4 || b.rams.some((r) => r.id === e.id)) continue;
    b.rams.push({ id: e.id, cd: u.ramCooldown });
    const [px, py] = ramDirection(dx, dy, len > 0 ? input.mx / len : 0, len > 0 ? input.my / len : 0);
    e.vx += px * u.ramPush;
    e.vy += py * u.ramPush;
    state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    damageEnemy(state, e, u.ramDamage, p.id);
  }
}

/** 撞飛的方向：往怪物所在的那一側推開，再帶一點前進方向，像犁一樣把路清開。(fx, fy) = 前進方向，(0, 0) = 沒在走。 */
function ramDirection(dx: number, dy: number, fx: number, fy: number): [number, number] {
  const d = Math.hypot(dx, dy);
  if (fx === 0 && fy === 0) return d > 0.01 ? [dx / d, dy / d] : [1, 0];
  const along = dx * fx + dy * fy;
  let sx = dx - along * fx;
  let sy = dy - along * fy;
  const s = Math.hypot(sx, sy);
  if (s < 0.01) {
    // 正前方：固定往左手邊推
    sx = fy;
    sy = -fx;
  } else {
    sx /= s;
    sy /= s;
  }
  const x = sx + fx * 0.5;
  const y = sy + fy * 0.5;
  const n = Math.hypot(x, y);
  return [x / n, y / n];
}

// ── 霧化噴頭 ──

const MISTER = WEAPONS.mister;

/**
 * 圓心在 (dx, dy)、半徑 r 的圓，身體有沒有碰到以 angle 為中心、左右各 halfAngle 的扇形（只看角度，距離另外判斷）。
 * 圓心在扇形外時，只要和中心線的夾角不超過 halfAngle 加上這個圓所張開的半角，就算碰到。
 */
function withinAngle(dx: number, dy: number, r: number, angle: number, halfAngle: number): boolean {
  const d = Math.hypot(dx, dy);
  if (d <= r) return true;
  const widened = Math.min(Math.PI, halfAngle + Math.asin(r / d));
  return dx * Math.cos(angle) + dy * Math.sin(angle) >= d * Math.cos(widened);
}

/** (x, y) 這個半徑 r 的圓，身體有沒有碰到玩家朝 aim 噴出的扇形。 */
function inCone(p: Player, aim: number, cone: ConeParams, x: number, y: number, r: number): boolean {
  const dx = x - p.x;
  const dy = y - p.y;
  return Math.hypot(dx, dy) <= cone.range + r && withinAngle(dx, dy, r, aim, cone.halfAngle);
}

interface ConeParams {
  range: number;
  halfAngle: number;
  dps: number;
  waterPerSec: number;
}

/**
 * 扇形武器噴一格（霧化噴頭、吹葉機共用）：以扇形範圍淨化，對身體碰到扇形的怪物與巢穴造成低傷害。
 * 回傳這一格打到的怪物（已排除被打死的）；沒水就噴不出來，回傳 null。
 */
function fireCone(state: GameState, p: Player, aim: number, dt: number, cone: ConeParams) {
  const cost = cone.waterPerSec * dt;
  if (p.water < cost) return null;
  p.water -= cost;
  purifySector(state, p.id, p.x, p.y, cone.range, aim, cone.halfAngle);
  const hitFx = state.tick % 6 === 0;
  const hit = state.enemies.filter((e) => inCone(p, aim, cone, e.x, e.y, enemyRadius(e)));
  for (const e of hit) {
    if (hitFx) state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    damageEnemy(state, e, cone.dps * dt, p.id);
  }
  for (const n of state.nests) {
    if (n.alive && inCone(p, aim, cone, n.x, n.y, CONFIG.nestRadius)) damageNest(state, n, cone.dps * dt, p.id);
  }
  return hit.filter((e) => e.hp > 0);
}

/** 寬扇形的水霧。 */
function fireMister(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  return fireCone(state, p, input.aim, dt, MISTER.fire) !== null;
}

/** 晨霧：在指向位置放一塊霧（場地效果）。 */
function fogUlt(state: GameState, p: Player, input: PlayerInput) {
  const c = aimPoint(p, input.aim, input.aimDist, 0, MISTER.castRange);
  state.zones.push({ id: state.nextId++, kind: 'fog', x: c.x, y: c.y, r: MISTER.ult.radius, left: MISTER.ult.duration, owner: p.id, spawned: 0 });
}

/** 晨霧每一格：霧裡的怪物減速，地面一處一處慢慢淨化（大絕產生的，不集氣）。 */
function updateFog(state: GameState, z: Zone) {
  const u = MISTER.ult;
  for (const e of state.enemies) {
    if (Math.hypot(e.x - z.x, e.y - z.y) <= z.r + enemyRadius(e)) applySlow(e, u.slow, u.slowLinger);
  }
  const elapsed = u.duration - z.left;
  const due = Math.floor(elapsed * u.dropsPerSec + 1e-6);
  while (z.spawned < due) {
    z.spawned++;
    const a = randRange(state, 0, Math.PI * 2);
    const d = Math.max(0, z.r - u.dropRadius) * Math.sqrt(randRange(state, 0, 1)); // 整個淨化圓都落在霧裡
    purifyBy(state, z.owner, z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, u.dropRadius, true);
  }
}

// ── 吹葉機 ──

const BLOWER = WEAPONS.blower;

/** 錐形強風：淨化與低傷害，把錐形裡的怪物往外推，吹散錐形裡的孢子。對巢穴沒有推力。 */
function fireBlower(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  const f = BLOWER.fire;
  const hit = fireCone(state, p, input.aim, dt, f);
  if (!hit) return false;
  for (const e of hit) {
    if (e.rootLeft > 0) continue; // 被藤蔓定住的推不動
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    const d = Math.hypot(dx, dy);
    const [ux, uy] = d > 0.01 ? [dx / d, dy / d] : [Math.cos(input.aim), Math.sin(input.aim)];
    e.vx += ux * f.push * dt;
    e.vy += uy * f.push * dt;
  }
  state.spores = state.spores.filter((sp) => {
    if (!inCone(p, input.aim, f, sp.x, sp.y, 0)) return true;
    state.events.push({ type: 'sporeBlown', x: sp.x, y: sp.y });
    return false;
  });
  return true;
}

/** 藤蔓牢籠：指向位置範圍內的怪物定身並易傷，範圍內的巢穴這段時間不生怪。 */
function cageUlt(state: GameState, p: Player, input: PlayerInput) {
  const u = BLOWER.ult;
  const c = aimPoint(p, input.aim, input.aimDist, 0, BLOWER.castRange);
  for (const e of state.enemies) {
    if (Math.hypot(e.x - c.x, e.y - c.y) > u.radius + enemyRadius(e)) continue;
    applyRoot(e, u.duration);
    applyVuln(e, u.duration);
  }
  for (const n of state.nests) {
    if (n.alive && Math.hypot(n.x - c.x, n.y - c.y) <= u.radius + CONFIG.nestRadius) n.noSpawnLeft = Math.max(n.noSpawnLeft, u.duration);
  }
  state.events.push({ type: 'vines', x: c.x, y: c.y, r: u.radius });
}

// ── 鑽根機 ──

const DRILL = WEAPONS.drill;

/**
 * 深根穿刺的衝刺一格：推進（共用的移動模組），沿路淨化（不集氣）並打路上的怪物（每隻一次）；
 * 撞到巢穴就對它造成重創並讓它停擺。衝完或撞到東西就結束。
 */
export function dashPlayer(state: GameState, p: Player, dt: number) {
  const dash = p.dash!;
  const u = DRILL.ult;
  const x0 = p.x;
  const y0 = p.y;
  const alive = state.nests.filter((n) => n.alive);
  const hitNest = stepDash(p, dash, state.map, alive.map((n) => ({ x: n.x, y: n.y, r: CONFIG.nestRadius })), dt);
  purifyLine(state, p.id, x0, y0, p.x, p.y, u.pathRadius, true);
  const hits = (dash.hits ??= []);
  for (const e of [...state.enemies]) {
    if (hits.includes(e.id) || distToSegment(e.x, e.y, x0, y0, p.x, p.y) > CONFIG.playerRadius + enemyRadius(e) + u.hitRadius) continue;
    hits.push(e.id);
    state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    damageEnemy(state, e, u.damage, p.id);
  }
  if (hitNest >= 0) {
    const n = alive[hitNest];
    n.stallLeft = Math.max(n.stallLeft, u.stall);
    state.events.push({ type: 'dashNest', x: n.x, y: n.y });
    damageNest(state, n, u.nestDamage, p.id);
  }
  if (dash.left <= 0) p.dash = null;
}

// ── 露珠瓶 ──

const DEW = WEAPONS.dew;

function fireDew(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  const f = DEW.fire;
  if (p.water < f.water) return false;
  p.sprayCooldown -= dt;
  while (p.sprayCooldown <= 0 && p.water >= f.water) {
    p.sprayCooldown += f.interval;
    p.water -= f.water;
    const dx = Math.cos(input.aim);
    const dy = Math.sin(input.aim);
    const life = f.range / f.speed;
    state.projectiles.push({
      id: state.nextId++,
      kind: 'bubble',
      x: p.x + dx * CONFIG.playerRadius,
      y: p.y + dy * CONFIG.playerRadius,
      vx: dx * f.speed,
      vy: dy * f.speed,
      life,
      maxLife: life,
      owner: p.id,
      fromUlt: false,
      falling: false,
    });
    state.events.push({ type: 'shot', by: p.id, weapon: p.weapon, x: p.x, y: p.y, a: input.aim });
  }
  return true;
}

/** 補給一個玩家：回血、補水，不超過上限。回傳實際補了多少（血量 + 水量）。 */
function refill(p: Player, hp: number, water: number): number {
  const gotHp = Math.max(0, Math.min(hp, CONFIG.maxHp - p.hp));
  const gotWater = Math.max(0, Math.min(water, waterMaxOf(p) - p.water));
  p.hp += gotHp;
  p.water += gotWater;
  return gotHp + gotWater;
}

/** 記下 byId 補給隊友的量（補自己不算）。 */
function creditHeal(state: GameState, byId: string, target: Player, amount: number) {
  if (target.id === byId || amount <= 0) return;
  const by = state.players.find((q) => q.id === byId);
  if (by) by.stats.healed += amount;
}

/** 水泡破掉：淨化一圈。 */
function popBubble(state: GameState, b: Projectile) {
  purifyBy(state, b.owner, b.x, b.y, DEW.fire.splashRadius, b.fromUlt);
  state.events.push({ type: 'splash', x: b.x, y: b.y, r: DEW.fire.splashRadius });
}

/**
 * 露珠水泡：慢慢往前飄，飛行途中不淨化。
 * 碰到隊友就補給他；碰到怪物就讓牠減速並造成小傷害；碰到石牆或巢穴、或飛到射程盡頭就破掉。破掉時都會淨化一圈。
 */
function updateBubble(state: GameState, b: Projectile, dt: number): boolean {
  const f = DEW.fire;
  const move = Math.min(dt, b.life);
  b.x += b.vx * move;
  b.y += b.vy * move;
  b.life -= dt;
  if (state.ground.at(b.x, b.y) === BLOCKED) {
    b.x -= b.vx * move * 0.5;
    b.y -= b.vy * move * 0.5;
    popBubble(state, b);
    return false;
  }
  for (const q of state.players) {
    if (q.id === b.owner || q.downed) continue;
    if (Math.hypot(q.x - b.x, q.y - b.y) > CONFIG.playerRadius + f.radius) continue;
    const got = refill(q, f.heal, f.refill);
    creditHeal(state, b.owner, q, got);
    state.events.push({ type: 'healed', id: q.id, by: b.owner, x: q.x, y: q.y });
    popBubble(state, b);
    return false;
  }
  for (const e of state.enemies) {
    if (Math.hypot(e.x - b.x, e.y - b.y) > enemyRadius(e) + f.radius) continue;
    applySlow(e, f.slow, f.slowTime);
    state.events.push({ type: 'enemyHit', x: e.x, y: e.y });
    damageEnemy(state, e, f.damage, b.owner);
    popBubble(state, b);
    return false;
  }
  for (const n of state.nests) {
    if (!n.alive || Math.hypot(n.x - b.x, n.y - b.y) > CONFIG.nestRadius + f.radius) continue;
    damageNest(state, n, f.damage, b.owner);
    popBubble(state, b);
    return false;
  }
  if (b.life <= 0) {
    popBubble(state, b);
    return false;
  }
  return true;
}

/** 甘霖：不分距離，全隊回滿血和水；倒地的人在原地復活，並有短暫無敵。 */
function graceUlt(state: GameState, p: Player) {
  for (const q of state.players) {
    if (q.downed) {
      q.downed = false;
      q.hp = 0;
      q.respawnTimer = 0;
      q.sinceHurt = 999;
      q.invulnLeft = Math.max(q.invulnLeft, DEW.ult.reviveInvuln);
      state.events.push({ type: 'playerRespawn', id: q.id });
    }
    creditHeal(state, p.id, q, refill(q, CONFIG.maxHp, waterMaxOf(q)));
    state.events.push({ type: 'blessed', id: q.id, x: q.x, y: q.y });
  }
}

// ── 水球投擲器 ──

const BALLOON = WEAPONS.balloon;

/** 指向型攻擊的落點：瞄準方向上 aimDist 的位置，距離限制在 [min, max]。 */
export function aimPoint(p: { x: number; y: number }, aim: number, aimDist: number, min: number, max: number) {
  const d = Math.max(min, Math.min(max, aimDist));
  return { x: p.x + Math.cos(aim) * d, y: p.y + Math.sin(aim) * d };
}

function fireBalloon(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  const f = BALLOON.fire;
  if (p.water < f.water) return false;
  p.sprayCooldown -= dt;
  while (p.sprayCooldown <= 0 && p.water >= f.water) {
    p.sprayCooldown += f.interval;
    p.water -= f.water;
    const t = aimPoint(p, input.aim, input.aimDist, f.minRange, f.range);
    const dist = Math.hypot(t.x - p.x, t.y - p.y);
    const life = Math.max(0.15, dist / f.speed);
    state.projectiles.push({
      id: state.nextId++,
      kind: 'balloon',
      x: p.x,
      y: p.y,
      vx: (t.x - p.x) / life,
      vy: (t.y - p.y) / life,
      life,
      maxLife: life,
      owner: p.id,
      fromUlt: false,
      falling: false,
    });
    state.events.push({ type: 'shot', by: p.id, weapon: p.weapon, x: p.x, y: p.y, a: input.aim });
  }
  return true;
}

/** 豪雨轟炸：在指向位置放一個場地效果，持續落下水球。 */
function rainUlt(state: GameState, p: Player, input: PlayerInput) {
  const c = aimPoint(p, input.aim, input.aimDist, 0, BALLOON.castRange);
  state.zones.push({ id: state.nextId++, kind: 'rain', x: c.x, y: c.y, r: BALLOON.ult.radius, left: BALLOON.ult.duration, owner: p.id, spawned: 0 });
}

/** 水球落地：範圍淨化、傷害範圍內所有怪物，巢穴受到加倍傷害。 */
function splash(state: GameState, b: Projectile) {
  const f = BALLOON.fire;
  const r = b.fromUlt ? BALLOON.ult.splashRadius : f.splashRadius;
  purifyBy(state, b.owner, b.x, b.y, r, b.fromUlt);
  for (const e of [...state.enemies]) {
    if (Math.hypot(e.x - b.x, e.y - b.y) <= r + enemyRadius(e)) damageEnemy(state, e, f.damage, b.owner);
  }
  for (const n of state.nests) {
    if (n.alive && Math.hypot(n.x - b.x, n.y - b.y) <= r + CONFIG.nestRadius) damageNest(state, n, f.damage * f.nestMul, b.owner);
  }
  state.events.push({ type: 'splash', x: b.x, y: b.y, r });
}

// ── 場地效果 ──

export function updateZones(state: GameState, dt: number) {
  for (const z of state.zones) {
    z.left -= dt;
    if (z.kind === 'fog') updateFog(state, z);
    else if (z.kind === 'rain') {
      // 第 i 顆在第 i × (duration / count) 秒落下：一放下就落第一顆，總共剛好 count 顆
      const u = BALLOON.ult;
      const elapsed = u.duration - z.left;
      const due = Math.min(u.count, Math.floor((elapsed * u.count) / u.duration + 1e-6) + 1);
      while (z.spawned < due) {
        z.spawned++;
        const a = randRange(state, 0, Math.PI * 2);
        const d = z.r * Math.sqrt(randRange(state, 0, 1));
        state.projectiles.push({
          id: state.nextId++,
          kind: 'balloon',
          x: z.x + Math.cos(a) * d,
          y: z.y + Math.sin(a) * d,
          vx: 0,
          vy: 0,
          life: u.fallTime,
          maxLife: u.fallTime,
          owner: z.owner,
          fromUlt: true,
          falling: true,
        });
      }
    }
  }
  state.zones = state.zones.filter((z) => z.left > 0);
}

// ── 彈體 ──

export function updateProjectiles(state: GameState, dt: number) {
  const out: Projectile[] = [];
  for (const b of state.projectiles) {
    const keep =
      b.kind === 'balloon'
        ? updateBalloon(state, b, dt)
        : b.kind === 'jet'
          ? updateJet(state, b, dt)
          : b.kind === 'bubble'
            ? updateBubble(state, b, dt)
            : updateDrop(state, b, dt);
    if (keep) out.push(b);
  }
  state.projectiles = out;
}

function updateBalloon(state: GameState, b: Projectile, dt: number): boolean {
  b.life -= dt;
  if (b.life > 0) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    return true;
  }
  b.x += b.vx * (dt + b.life); // 剛好停在落點
  b.y += b.vy * (dt + b.life);
  splash(state, b);
  return false;
}

/** 噴壺的水滴：沿路淨化，撞牆、打到巢穴或怪物就消失。回傳是否還在飛。 */
function updateDrop(state: GameState, d: Projectile, dt: number): boolean {
  const px = d.x;
  const py = d.y;
  d.x += d.vx * dt;
  d.y += d.vy * dt;
  d.life -= dt;

  if (state.ground.at(d.x, d.y) === BLOCKED) {
    purifyBy(state, d.owner, px, py, CONFIG.dropletSplatRadius * 0.6, d.fromUlt);
    return false;
  }
  for (const n of state.nests) {
    const r = CONFIG.nestRadius + CONFIG.dropletRadius;
    if (n.alive && (d.x - n.x) ** 2 + (d.y - n.y) ** 2 < r * r) {
      damageNest(state, n, CONFIG.dropletDamage, d.owner);
      return false;
    }
  }
  for (const e of state.enemies) {
    const r = enemyRadius(e) + CONFIG.dropletRadius;
    if ((d.x - e.x) ** 2 + (d.y - e.y) ** 2 < r * r) {
      state.events.push({ type: 'enemyHit', x: d.x, y: d.y });
      damageEnemy(state, e, CONFIG.dropletDamage, d.owner);
      purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletTrailRadius * 1.5, d.fromUlt);
      return false;
    }
  }
  if (d.life <= 0) {
    purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletSplatRadius, d.fromUlt);
    return false;
  }
  purifyBy(state, d.owner, d.x, d.y, CONFIG.dropletTrailRadius, d.fromUlt);
  return true;
}

/** 這一格要噴得出來，最少要有多少生命水（房主模擬與客戶端預測共用）。 */
export function minWaterToFire(weapon: WeaponId): number {
  switch (weapon) {
    case 'balloon':
      return WEAPONS.balloon.fire.water;
    case 'hose':
      return WEAPONS.hose.fire.waterPerSec / CONFIG.tickRate;
    case 'jet':
      return WEAPONS.jet.fire.water;
    case 'seeder':
      return WEAPONS.seeder.fire.waterPerSec / CONFIG.tickRate;
    case 'mister':
      return WEAPONS.mister.fire.waterPerSec / CONFIG.tickRate;
    case 'blower':
      return WEAPONS.blower.fire.waterPerSec / CONFIG.tickRate;
    case 'drill':
      return WEAPONS.drill.fire.waterPerSec / CONFIG.tickRate;
    case 'dew':
      return WEAPONS.dew.fire.water;
    default:
      return CONFIG.waterPerDroplet;
  }
}

export function waterMaxOf(p: Pick<Player, 'weapon'>): number {
  return WEAPONS[p.weapon].waterMax;
}
