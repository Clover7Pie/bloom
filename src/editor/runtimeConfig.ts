// 把調整頁的修改「立即套用」到瀏覽器記憶體裡的設定物件。
// 這個機制只被調整頁（只存在於開發伺服器）使用；正式版的遊戲程式不會 import 這個檔案。

import type { PathSegment } from './configSource';
import { parseFieldPath } from './backend';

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
