// 把調整頁的修改「立即套用」到瀏覽器記憶體裡的設定物件。
// 這個機制只被調整頁（只存在於開發伺服器）使用；正式版的遊戲程式不會 import 這個檔案。

import type { PathSegment } from './configSource';
import { parseFieldPath } from './backend';
import { checkDisplayValue, toRuntimeValue, type FieldKind } from './formats';

/** 欄位路徑（例如 'CONFIG.difficulty.1.nestHp'，第一段是根物件名稱）走到最後一層的容器，回傳容器與最後一個鍵。 */
function resolve(root: object, path: string): { holder: Record<string, unknown>; key: string } {
  const segments: PathSegment[] = parseFieldPath(path).slice(1);
  if (segments.length === 0) throw new Error(`欄位路徑不完整：${path}`);
  let holder = root as Record<string, unknown>;
  for (const seg of segments.slice(0, -1)) {
    const next = holder[String(seg)];
    if (typeof next !== 'object' || next === null) throw new Error(`設定物件裡沒有這個欄位：${path}`);
    holder = next as Record<string, unknown>;
  }
  const key = String(segments[segments.length - 1]);
  if (!(key in holder)) throw new Error(`設定物件裡沒有這個欄位：${path}`);
  return { holder, key };
}

export function getRuntimeValue(root: object, path: string): unknown {
  const { holder, key } = resolve(root, path);
  return holder[key];
}

/** 直接修改執行期物件裡的數字；欄位不存在或原本不是數字就丟錯，不會憑空長出新欄位。 */
export function setRuntimeValue(root: object, path: string, value: number): void {
  const { holder, key } = resolve(root, path);
  if (typeof holder[key] !== 'number') throw new Error(`這個欄位不是數字：${path}`);
  holder[key] = value;
}

/** 表單欄位在執行期套用時需要知道的資訊（欄位清單 API 回傳的子集合）。 */
export interface RuntimeField {
  path: string;
  kind: FieldKind;
  /** kind === 'ref' 時，被參照的欄位路徑 */
  refPath?: string;
}

/**
 * 把表單上改的值（角度是度、頻率是每秒幾次）套用到執行期物件：
 * roots 的鍵是欄位路徑的第一段（'CONFIG'、'WEAPONS'）。角度存成弧度、頻率存成間隔秒數。
 * 改參照欄位等於改被參照的欄位；被參照欄位改變時，所有參照它的欄位（記憶體裡是各自一份數字）一起更新。
 */
export function applyRuntimeEdit(roots: Readonly<Record<string, object>>, fields: readonly RuntimeField[], path: string, display: number): void {
  const field = fields.find((f) => f.path === path);
  if (!field) throw new Error(`沒有這個欄位：${path}`);
  if (field.kind === 'expr') throw new Error(`這個欄位是算式，唯讀：${path}`);
  const targetPath = field.kind === 'ref' ? (field.refPath as string) : path;
  const target = fields.find((f) => f.path === targetPath);
  if (!target || target.kind === 'expr' || target.kind === 'ref') throw new Error(`參照的欄位不存在或不能修改：${targetPath}`);
  const problem = checkDisplayValue(target.kind, display);
  if (problem) throw new Error(`${problem}：${path}`);

  const value = toRuntimeValue(target.kind, display);
  const rootOf = (p: string): object => {
    const root = roots[String(parseFieldPath(p)[0])];
    if (!root) throw new Error(`沒有這個根物件：${p}`);
    return root;
  };
  const writes: [string, object][] = [targetPath, ...fields.filter((f) => f.kind === 'ref' && f.refPath === targetPath).map((f) => f.path)].map((p) => [p, rootOf(p)]);
  for (const [p, root] of writes) setRuntimeValue(root, p, value);
}
