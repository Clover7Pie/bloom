// 讀出設定檔裡某個值的「格式與顯示值」：把掃描器找到的節點，依原始碼文字的形狀分類。
// 後端的欄位清單與儲存都用它，兩邊對格式的判斷才會一致。

import { findNode, type PathSegment, type ValueNode } from './configSource';
import { parseFieldPath } from './api';
import { classifyExpression, type FieldKind } from './formats';

export interface FieldShape {
  /** 依原始碼文字判斷出的格式 */
  kind: FieldKind;
  /** 表單上顯示的數字：一般＝原值、角度＝度、頻率＝每秒幾次、參照＝被參照欄位目前的值；認不得的算式是 null */
  value: number | null;
  /** 原始碼裡這個值的文字 */
  text: string;
  /** kind === 'ref' 時，被參照的欄位路徑，例如 'CONFIG.waterMax' */
  refPath?: string;
}

/** `CONFIG.waterMax`、`CONFIG.difficulty.0.nestHp` 這類純粹指向另一個欄位的寫法。 */
const REF_TEXT = /^CONFIG(\.[A-Za-z_$][\w$]*)+$/;

/** 節點的格式與顯示值。字串、物件、陣列不是表單欄位，回傳 null。 */
export function shapeOf(source: string, node: ValueNode): FieldShape | null {
  const text = source.slice(node.start, node.end);
  if (node.kind === 'number') return { kind: 'number', value: node.value ?? null, text };
  if (node.kind !== 'expr') return null;
  const expr = classifyExpression(text);
  if (expr) return { kind: expr.kind, value: expr.value, text };
  if (REF_TEXT.test(text)) {
    const target = findNode(source, parseFieldPath(text) as PathSegment[]);
    if (target?.kind === 'number') return { kind: 'ref', value: target.value ?? null, text, refPath: text };
  }
  return { kind: 'expr', value: null, text };
}

/**
 * 寫出之前的保險：新的原始碼文字裡，這個欄位讀回來必須是同樣的格式與同樣的值（容許極小的浮點誤差）。
 * 讀不回來（例如寫出的文字掃描器不認得，欄位會變成唯讀算式）就回傳原因，呼叫端不能寫檔。
 */
export function verifyRoundTrip(source: string, path: readonly PathSegment[], kind: FieldKind, display: number): string | null {
  const node = findNode(source, path);
  const shape = node ? shapeOf(source, node) : null;
  const close = shape?.value !== null && shape?.value !== undefined && Math.abs(shape.value - display) <= Math.abs(display) * 1e-9;
  if (shape && shape.kind === kind && close) return null;
  return `新值寫進原始碼後讀不回來（寫出的是 ${node ? source.slice(node.start, node.end) : '找不到'}）：${path.join('.')}`;
}
