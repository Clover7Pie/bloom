import type { MapDef } from './map';

export const WITHERED = 0;
export const PURIFIED = 1;
export const BLOCKED = 2;
export type CellValue = typeof WITHERED | typeof PURIFIED | typeof BLOCKED;

/** 地面格子：記錄每一格是枯土、淨化地還是障礙物，並追蹤有變化的格子。 */
export class Ground {
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;
  readonly openCount: number;
  purifiedCount = 0;
  private changes = new Set<number>();

  constructor(
    map: MapDef,
    readonly cellSize: number,
  ) {
    this.cols = Math.ceil(map.width / cellSize);
    this.rows = Math.ceil(map.height / cellSize);
    this.cells = new Uint8Array(this.cols * this.rows);
    let open = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cx = (c + 0.5) * cellSize;
        const cy = (r + 0.5) * cellSize;
        const blocked = map.obstacles.some((o) => cx > o.x && cx < o.x + o.w && cy > o.y && cy < o.y + o.h);
        if (blocked) this.cells[r * this.cols + c] = BLOCKED;
        else open++;
      }
    }
    this.openCount = open;
  }

  indexAt(x: number, y: number): number {
    const c = Math.floor(x / this.cellSize);
    const r = Math.floor(y / this.cellSize);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  at(x: number, y: number): number {
    const i = this.indexAt(x, y);
    return i < 0 ? BLOCKED : this.cells[i];
  }

  /** 直接設定一格（給客戶端套用房主傳來的變化用）。 */
  setIndex(i: number, value: number): boolean {
    const old = this.cells[i];
    if (old === BLOCKED || old === value || value === BLOCKED) return false;
    this.cells[i] = value;
    this.purifiedCount += value === PURIFIED ? 1 : -1;
    this.changes.add(i);
    return true;
  }

  /** 把圓心落在圓內的格子設成 value，回傳實際改變的格數。 */
  paint(x: number, y: number, radius: number, value: typeof WITHERED | typeof PURIFIED): number {
    const s = this.cellSize;
    const c0 = Math.max(0, Math.floor((x - radius) / s));
    const c1 = Math.min(this.cols - 1, Math.floor((x + radius) / s));
    const r0 = Math.max(0, Math.floor((y - radius) / s));
    const r1 = Math.min(this.rows - 1, Math.floor((y + radius) / s));
    const r2 = radius * radius;
    let changed = 0;
    for (let r = r0; r <= r1; r++) {
      const dy = (r + 0.5) * s - y;
      for (let c = c0; c <= c1; c++) {
        const dx = (c + 0.5) * s - x;
        if (dx * dx + dy * dy > r2) continue;
        if (this.setIndex(r * this.cols + c, value)) changed++;
      }
    }
    return changed;
  }

  /** 把圓心落在扇形內的格子設成 value（扇形以 angle 為中心、左右各 halfAngle），回傳實際改變的格數。 */
  paintSector(x: number, y: number, radius: number, angle: number, halfAngle: number, value: typeof WITHERED | typeof PURIFIED): number {
    const s = this.cellSize;
    const c0 = Math.max(0, Math.floor((x - radius) / s));
    const c1 = Math.min(this.cols - 1, Math.floor((x + radius) / s));
    const r0 = Math.max(0, Math.floor((y - radius) / s));
    const r1 = Math.min(this.rows - 1, Math.floor((y + radius) / s));
    const r2 = radius * radius;
    const ax = Math.cos(angle);
    const ay = Math.sin(angle);
    const cosHalf = Math.cos(halfAngle);
    let changed = 0;
    for (let r = r0; r <= r1; r++) {
      const dy = (r + 0.5) * s - y;
      for (let c = c0; c <= c1; c++) {
        const dx = (c + 0.5) * s - x;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        // 和扇形中心線的夾角 ≤ halfAngle（緊貼圓心的那一格一律算在內）
        if (d2 > 1e-9 && dx * ax + dy * ay < Math.sqrt(d2) * cosHalf) continue;
        if (this.setIndex(r * this.cols + c, value)) changed++;
      }
    }
    return changed;
  }

  /** 第 i 格的上下左右有沒有枯土。 */
  hasWitheredNeighbor(i: number): boolean {
    const c = i % this.cols;
    const r = (i - c) / this.cols;
    return (
      (c > 0 && this.cells[i - 1] === WITHERED) ||
      (c < this.cols - 1 && this.cells[i + 1] === WITHERED) ||
      (r > 0 && this.cells[i - this.cols] === WITHERED) ||
      (r < this.rows - 1 && this.cells[i + this.cols] === WITHERED)
    );
  }

  coverage(): number {
    return this.openCount === 0 ? 0 : this.purifiedCount / this.openCount;
  }

  /** 取出自上次以來有變化的格子索引，並清空紀錄。 */
  drainChanges(): number[] {
    const out = [...this.changes];
    this.changes.clear();
    return out;
  }
}
