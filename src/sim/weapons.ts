// 各武器的主武器與大絕。模擬主迴圈只呼叫 fireWeapon / castUlt / updateProjectiles，
// 依玩家的武器分派到各自的行為。
import { CONFIG, WEAPONS } from '../config';
import { BLOCKED } from './ground';
import { damageEnemy, damageNest, enemyRadius, purifyBy } from './combat';
import { randRange } from './rng';
import type { GameState, Player, PlayerInput, Projectile } from './types';

/** 這一格按住攻擊時的行為（已確定玩家沒倒地、沒潛入）。回傳這一格是否真的在攻擊。 */
export function fireWeapon(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  switch (p.weapon) {
    case 'balloon':
      return fireBalloon(state, p, input, dt);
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
    if (z.kind === 'rain') {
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
    const keep = b.kind === 'balloon' ? updateBalloon(state, b, dt) : updateDrop(state, b, dt);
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

export function waterMaxOf(p: Pick<Player, 'weapon'>): number {
  return WEAPONS[p.weapon].waterMax;
}

/** 玩家目前的移速倍率（房主模擬與客戶端預測共用）。 */
export function speedMulOf(p: Pick<Player, 'weapon'>): number {
  return WEAPONS[p.weapon].speedMul;
}
