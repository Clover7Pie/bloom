// 玩家移動規則。房主的模擬與客戶端的預測共用這一份，確保兩邊算出一樣的結果。
import { CONFIG, WEAPONS, type WeaponId } from '../config';
import { PURIFIED, type Ground } from './ground';
import type { MapDef } from './map';
import type { Buff, BuffKind, Dash } from './types';

/** 自身強化的移速倍率。 */
function buffSpeedMul(kind: BuffKind | undefined): number {
  return kind === 'sprint' ? WEAPONS.seeder.ult.speedMul : 1;
}

/** 玩家目前的移速倍率：武器倍率 × 強化倍率。 */
export function speedMulOf(p: { weapon: WeaponId; buff: Pick<Buff, 'kind'> | null }): number {
  return WEAPONS[p.weapon].speedMul * buffSpeedMul(p.buff?.kind);
}

/** 自身強化倒數一格；時間到回傳 null。在移動之前呼叫，房主與客戶端的重播用同樣的順序。 */
export function advanceBuff<B extends Pick<Buff, 'left'>>(buff: B | null, dt: number): B | null {
  if (!buff) return null;
  buff.left -= dt;
  return buff.left <= 1e-9 ? null : buff;
}

export interface Circle {
  x: number;
  y: number;
  r: number;
}

export interface Mover {
  x: number;
  y: number;
  submerged: boolean;
  downed: boolean;
}

export interface MoveInput {
  mx: number;
  my: number;
  sub: boolean;
}

/** 把圓形推出障礙物與地圖邊界。回傳是否撞到東西。 */
export function resolveCircle(pos: { x: number; y: number }, r: number, map: MapDef, circles: Circle[] = []): boolean {
  let hit = false;
  for (const o of map.obstacles) {
    const cx = Math.max(o.x, Math.min(pos.x, o.x + o.w));
    const cy = Math.max(o.y, Math.min(pos.y, o.y + o.h));
    let dx = pos.x - cx;
    let dy = pos.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    hit = true;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2);
      pos.x = cx + (dx / d) * r;
      pos.y = cy + (dy / d) * r;
    } else {
      // 圓心在矩形內：往最近的邊推出去
      const left = pos.x - o.x;
      const right = o.x + o.w - pos.x;
      const top = pos.y - o.y;
      const bottom = o.y + o.h - pos.y;
      const m = Math.min(left, right, top, bottom);
      if (m === left) pos.x = o.x - r;
      else if (m === right) pos.x = o.x + o.w + r;
      else if (m === top) pos.y = o.y - r;
      else pos.y = o.y + o.h + r;
    }
  }
  for (const c of circles) {
    const dx = pos.x - c.x;
    const dy = pos.y - c.y;
    const min = r + c.r;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min) continue;
    hit = true;
    const d = Math.sqrt(d2) || 1;
    pos.x = c.x + (dx / d) * min;
    pos.y = c.y + (dy / d) * min;
  }
  const minX = r;
  const minY = r;
  const maxX = map.width - r;
  const maxY = map.height - r;
  if (pos.x < minX || pos.x > maxX || pos.y < minY || pos.y > maxY) hit = true;
  pos.x = Math.max(minX, Math.min(maxX, pos.x));
  pos.y = Math.max(minY, Math.min(maxY, pos.y));
  return hit;
}

/**
 * 推進衝刺一格（房主模擬與客戶端預測共用）。衝刺不看移動輸入、不受移速倍率影響。
 * 每次最多前進幾像素再檢查碰撞，高速衝刺也不會穿過薄牆。
 * 碰到石牆或地圖邊界就停下；碰到 solids 裡的圓（巢穴）就停在它前面。
 * 結束時 dash.left 歸 0。回傳撞到的 solids 索引，沒撞到是 -1。
 */
export function stepDash(m: Mover, dash: Dash, map: MapDef, solids: Circle[], dt: number): number {
  m.submerged = false;
  let budget = Math.min(dash.left, WEAPONS.drill.ult.speed * dt);
  const r = CONFIG.playerRadius;
  while (budget > 1e-9) {
    const step = Math.min(6, budget);
    const next = { x: m.x + dash.dx * step, y: m.y + dash.dy * step };
    // 撞到巢穴：真的重疊（容許一點浮點誤差），而且是朝它的中心前進；貼著它往側面衝不算
    const solid = solids.findIndex(
      (c) => (next.x - c.x) ** 2 + (next.y - c.y) ** 2 < (r + c.r - 0.01) ** 2 && (c.x - m.x) * dash.dx + (c.y - m.y) * dash.dy > 0,
    );
    if (solid >= 0) {
      dash.left = 0;
      return solid;
    }
    // 撞牆：看沿衝刺方向實際前進了多少；只是被牆面從側面輕推（貼牆平行衝刺）不算
    resolveCircle(next, r, map);
    const progress = (next.x - m.x) * dash.dx + (next.y - m.y) * dash.dy;
    m.x = next.x;
    m.y = next.y;
    budget -= step;
    dash.left -= step;
    if (progress < step - 0.01) {
      dash.left = 0;
      return -1;
    }
  }
  if (dash.left <= 1e-9) dash.left = 0;
  return -1;
}

/**
 * 依輸入移動玩家一格，並更新潛入狀態。
 * speedMul = 武器與強化效果的移速倍率；潛入的速度所有武器都一樣，不受影響。
 */
export function movePlayer(m: Mover, input: MoveInput, ground: Ground, map: MapDef, solids: Circle[], dt: number, speedMul = 1): void {
  if (m.downed) {
    m.submerged = false;
    return;
  }
  const onGreen = ground.at(m.x, m.y) === PURIFIED;
  m.submerged = input.sub && onGreen;
  const speed = m.submerged ? CONFIG.speedSubmerged : (onGreen ? CONFIG.speedNormal : CONFIG.speedWithered) * speedMul;

  let { mx, my } = input;
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }
  m.x += mx * speed * dt;
  m.y += my * speed * dt;
  resolveCircle(m, CONFIG.playerRadius, map, solids);

  if (m.submerged && ground.at(m.x, m.y) !== PURIFIED) m.submerged = false;
}
