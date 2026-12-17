// 欄位的「顯示格式」：原始碼裡的寫法 ↔ 調整頁表單裡看到的數字 ↔ 執行期記憶體裡的值。
//
//   格式      原始碼寫法                    表單顯示／輸入        記憶體裡的值
//   number    35                            35                    35
//   angle     (35 * Math.PI) / 180          35（度）              35 × π ÷ 180（弧度）
//   frequency 1 / 20                        20（每秒幾次）        1 ÷ 20（間隔秒數）
//   ref       CONFIG.ultCellsToCharge       同那個欄位的值        同那個欄位的值
//
// 這裡只有純函式，不碰檔案與畫面；後端（讀寫原始碼）、執行期預覽、測試都共用同一套換算。

/** 說明表裡標示的顯示格式。 */
export type FieldFormat = 'number' | 'angle' | 'frequency' | 'ref';
/** 依原始碼文字判斷出的格式；expr = 認不得的算式，維持唯讀。 */
export type FieldKind = FieldFormat | 'expr';

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const ANGLE_TEXT = new RegExp(String.raw`^\(\s*${NUMBER}\s*\*\s*Math\.PI\s*\)\s*/\s*180$`);

const FREQUENCY_TEXT = new RegExp(String.raw`^1\s*/\s*${NUMBER}$`);

/** 認得的算式：角度 `(35 * Math.PI) / 180`、頻率 `1 / 20`。其餘回傳 null（維持唯讀）。 */
export function classifyExpression(text: string): { kind: 'angle' | 'frequency'; value: number } | null {
  const t = text.trim();
  const angle = ANGLE_TEXT.exec(t);
  if (angle) return { kind: 'angle', value: Number(angle[1]) };
  const frequency = FREQUENCY_TEXT.exec(t);
  if (frequency && Number(frequency[1]) > 0) return { kind: 'frequency', value: Number(frequency[1]) };
  return null;
}

/** 角度（度）的合理範圍：大於 0、不超過 180。 */
export const ANGLE_RANGE = { min: 0, max: 180 } as const;
/** 頻率（每秒次數）的合理範圍：0.01～1000。 */
export const FREQUENCY_RANGE = { min: 0.01, max: 1000 } as const;

/** 表單上的數字能不能存成這種格式；不行時回傳原因。 */
export function checkDisplayValue(kind: FieldFormat, display: number): string | null {
  if (kind === 'angle' && !(display > ANGLE_RANGE.min && display <= ANGLE_RANGE.max)) return '角度必須大於 0 且不超過 180 度';
  if (kind === 'frequency' && !(display >= FREQUENCY_RANGE.min && display <= FREQUENCY_RANGE.max)) {
    return `每秒次數必須大於 0，並在 ${FREQUENCY_RANGE.min}～${FREQUENCY_RANGE.max} 之間`;
  }
  return null;
}

/** 數字轉成原始碼裡的寫法（-0 寫成 0）。 */
export function formatNumber(n: number): string {
  return String(Object.is(n, -0) ? 0 : n);
}

/** 表單上的數字 → 原始碼文字。number 以外的格式才有特別寫法。 */
export function toSourceText(kind: 'number' | 'angle' | 'frequency', display: number): string {
  if (kind === 'angle') return `(${formatNumber(display)} * Math.PI) / 180`;
  if (kind === 'frequency') return `1 / ${formatNumber(display)}`;
  return formatNumber(display);
}

/** 表單上的數字 → 執行期記憶體裡的實際值：角度存弧度、頻率存間隔秒數，其餘原樣。 */
export function toRuntimeValue(kind: 'number' | 'angle' | 'frequency', display: number): number {
  if (kind === 'angle') return (display * Math.PI) / 180;
  if (kind === 'frequency') return 1 / display;
  return display;
}
