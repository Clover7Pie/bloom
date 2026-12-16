// 共用的戰鬥規則：淨化歸屬與集氣、對怪物與巢穴造成傷害、玩家受傷。
// 模擬主迴圈與各武器的行為都透過這裡改變遊戲狀態。
import { CONFIG, WEAPONS } from '../config';
import { PURIFIED } from './ground';
import type { Circle } from './movement';
import type { Enemy, GameState, Nest, Player, Summon } from './types';

export function playerById(state: GameState, id: string): Player | undefined {
  return state.players.find((p) => p.id === id);
}

/**
 * 以 ownerId 的名義淨化一個圓。淨化的格數記入擁有者的淨化統計；
 * fromUlt = true 代表這次淨化是大絕產生的，不集氣。
 */
export function purifyBy(state: GameState, ownerId: string, x: number, y: number, r: number, fromUlt = false): number {
  return credit(state, ownerId, state.ground.paint(x, y, r, PURIFIED), fromUlt);
}

/** 把 n 格淨化記到擁有者身上（淨化統計＋集氣）。 */
function credit(state: GameState, ownerId: string, n: number, fromUlt: boolean): number {
  if (n === 0) return 0;
  const owner = playerById(state, ownerId);
  if (!owner) return n;
  owner.stats.purified += n;
  if (!fromUlt) owner.ult = Math.min(1, owner.ult + n / WEAPONS[owner.weapon].ultCells);
  return n;
}

/** 沿著線段每隔一段距離淨化一個圓（水柱、洪流、路徑用）。 */
export function purifyLine(
  state: GameState,
  ownerId: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  fromUlt = false,
): number {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const stepLen = Math.max(4, r * 0.8);
  const n = Math.max(1, Math.ceil(len / stepLen));
  let total = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    total += purifyBy(state, ownerId, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, fromUlt);
  }
  return total;
}

/** 以 ownerId 的名義淨化一個扇形（霧化噴頭用）。 */
export function purifySector(state: GameState, ownerId: string, x: number, y: number, r: number, angle: number, halfAngle: number): number {
  return credit(state, ownerId, state.ground.paintSector(x, y, r, angle, halfAngle, PURIFIED), false);
}

/**
 * 讓怪物減速。同類不疊加：幅度取最大值，時間取較長的那個。
 * amount = 減速幅度 0..1（0.5 = 走路速度剩一半）。
 */
export function applySlow(e: Enemy, amount: number, duration: number) {
  e.slow = Math.max(e.slowLeft > 0 ? e.slow : 0, amount);
  e.slowLeft = Math.max(e.slowLeft, duration);
}

/** 定身。同類不疊加：時間取剩餘時間和新時間中較長的那個。 */
export function applyRoot(e: Enemy, duration: number) {
  e.rootLeft = Math.max(e.rootLeft, duration);
  e.vx = 0;
  e.vy = 0;
}

/** 易傷。同類不疊加：時間取較長的那個。 */
export function applyVuln(e: Enemy, duration: number) {
  e.vulnLeft = Math.max(e.vulnLeft, duration);
}

/** (x, y) 在不在任何一塊晨霧裡。 */
export function inFog(state: GameState, x: number, y: number): boolean {
  return state.zones.some((z) => z.kind === 'fog' && (x - z.x) ** 2 + (y - z.y) ** 2 <= z.r * z.r);
}

export function enemyRadius(e: Enemy): number {
  return e.kind === 'bug' ? CONFIG.bugRadius : CONFIG.spitterRadius;
}

export function nestSolids(state: GameState): Circle[] {
  return state.nests.filter((n) => n.alive).map((n) => ({ x: n.x, y: n.y, r: CONFIG.nestRadius }));
}

export function damageNest(state: GameState, n: Nest, amount: number, byId: string) {
  if (!n.alive) return;
  const dealt = Math.min(n.hp, amount);
  n.hp -= dealt;
  const by = playerById(state, byId);
  if (by) by.stats.nestDamage += dealt;
  if (n.hp <= 0) {
    n.alive = false;
    purifyBy(state, byId, n.x, n.y, CONFIG.nestBurstRadius); // 拆巢的爆發淨化照常集氣
    state.events.push({ type: 'nestDestroyed', x: n.x, y: n.y });
  }
}

export function damageEnemy(state: GameState, e: Enemy, amount: number, byId: string) {
  if (e.hp <= 0) return;
  e.hp -= e.vulnLeft > 0 ? amount * WEAPONS.blower.ult.vulnMul : amount;
  if (e.hp > 0) return;
  state.enemies = state.enemies.filter((x) => x !== e);
  const by = playerById(state, byId);
  if (by) by.stats.kills++;
  state.events.push({ type: 'enemyKilled', x: e.x, y: e.y, kind: e.kind });
}

/** 召喚物受傷；血量歸零就提早消失並送出事件。 */
export function hurtSummon(state: GameState, s: Summon, amount: number) {
  if (s.hp <= 0) return;
  s.hp -= amount;
  if (s.hp > 0) return;
  state.summons = state.summons.filter((x) => x !== s);
  state.events.push({ type: 'summonGone', kind: s.kind, x: s.x, y: s.y, killed: true });
}

/** 把怪物往 (dx, dy) 方向推，力道 = 推開速度。 */
export function knockEnemy(e: Enemy, dx: number, dy: number, speed: number) {
  const d = Math.hypot(dx, dy);
  if (d < 0.01) return;
  e.vx += (dx / d) * speed;
  e.vy += (dy / d) * speed;
}

/** 線段 (x0,y0)→(x1,y1) 與點的最短距離。 */
export function distToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2)) : 0;
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

export function hurtPlayer(state: GameState, p: Player, amount: number) {
  if (p.downed || p.invulnLeft > 0 || p.dash) return; // 衝刺途中也無敵
  p.hp -= amount;
  p.sinceHurt = 0;
  state.events.push({ type: 'playerHurt', id: p.id });
  if (p.hp > 0) return;
  p.hp = 0;
  p.downed = true;
  p.submerged = false;
  p.spraying = false;
  p.buff = null; // 自身強化在倒地時結束
  p.dash = null; // 衝刺也是
  p.respawnTimer = CONFIG.respawnTime;
  p.stats.downs++;
  state.events.push({ type: 'playerDown', id: p.id, x: p.x, y: p.y });
}
