// 各武器的主武器與大絕。模擬主迴圈只呼叫 fireWeapon / castUlt / updateProjectiles，
// 依玩家的武器分派到各自的行為。
import { CONFIG, WEAPONS } from '../config';
import { BLOCKED } from './ground';
import { damageEnemy, damageNest, enemyRadius, purifyBy } from './combat';
import { randRange } from './rng';
import type { GameState, Player, PlayerInput } from './types';

/** 這一格按住攻擊時的行為（已確定玩家沒倒地、沒潛入）。回傳這一格是否真的在攻擊。 */
export function fireWeapon(state: GameState, p: Player, input: PlayerInput, dt: number): boolean {
  switch (p.weapon) {
    default:
      return fireCan(state, p, input, dt);
  }
}

/** 施放大絕（已確定集滿）。 */
export function castUlt(state: GameState, p: Player, input: PlayerInput) {
  p.ult = 0;
  switch (p.weapon) {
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
    state.droplets.push({
      x: p.x + Math.cos(a) * CONFIG.playerRadius,
      y: p.y + Math.sin(a) * CONFIG.playerRadius,
      vx: Math.cos(a) * CONFIG.dropletSpeed,
      vy: Math.sin(a) * CONFIG.dropletSpeed,
      life: reach / CONFIG.dropletSpeed,
      owner: p.id,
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

// ── 彈體 ──

export function updateProjectiles(state: GameState, dt: number) {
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

export function waterMaxOf(p: Pick<Player, 'weapon'>): number {
  return WEAPONS[p.weapon].waterMax;
}

/** 玩家目前的移速倍率（房主模擬與客戶端預測共用）。 */
export function speedMulOf(p: Pick<Player, 'weapon'>): number {
  return WEAPONS[p.weapon].speedMul;
}
