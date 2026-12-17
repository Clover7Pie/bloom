// 吞吐量表格的資料：把各武器的淨化格數換成「比例、是否超出範圍」。純函式，不碰 DOM。
import { WEAPON_IDS, type WeaponId } from '../config';

export interface BalanceRow<T extends WeaponId = WeaponId> {
  id: T;
  /** 6 秒內淨化的格數 */
  count: number;
  /** 相對於噴壺的百分比（噴壺自己是 100）；噴壺的格數是 0 時沒有意義，為 null */
  percent: number | null;
  /** 超出噴壺的允許範圍 */
  outOfRange: boolean;
}

export interface BalanceTable<T extends WeaponId = WeaponId> {
  rows: BalanceRow<T>[];
  /** 允許的格數範圍（噴壺的 ±tolerance） */
  min: number;
  max: number;
  /** 全部都在範圍內 */
  allPass: boolean;
}

/** 以噴壺（基準）的格數與允許比例 tolerance，整理 ids 裡每把武器的表格列；ids 第一個必須是噴壺。 */
export function buildBalanceTable<T extends WeaponId = WeaponId>(counts: Readonly<Record<T | 'can', number>>, tolerance: number, ids: readonly T[] = WEAPON_IDS as readonly WeaponId[] as readonly T[]): BalanceTable<T> {
  const base = counts.can;
  const min = base * (1 - tolerance);
  const max = base * (1 + tolerance);
  const rows = ids.map((id) => {
    const count = counts[id];
    return { id, count, percent: base > 0 ? (count * 100) / base : null, outOfRange: count < min || count > max };
  });
  return { rows, min, max, allPass: rows.every((r) => !r.outOfRange) };
}
