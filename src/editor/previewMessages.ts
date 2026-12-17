// 調整頁與版面預覽頁（preview.html，放在 iframe 裡）之間用 postMessage 傳遞的訊息。
import type { LayoutFile, LayoutScreen, Rect } from '../ui/layout';

/** 預覽頁用網址參數 ?screen= 指定要顯示的畫面。 */
export const PREVIEW_URL = '/preview.html';

/** 調整頁 → 預覽頁：換上這份版面（null = 回到版面檔）。 */
export interface LayoutMessage {
  type: 'bloom-layout';
  layout: LayoutFile | null;
}

/** 預覽頁 → 調整頁：預覽頁載入好了，請送版面過來。 */
export interface ReadyMessage {
  type: 'bloom-preview-ready';
}

/** 預覽頁 → 調整頁：每個區塊目前在預覽畫面上的實際矩形（預覽頁自己的像素）。 */
export interface RectsMessage {
  type: 'bloom-preview-rects';
  screen: LayoutScreen;
  width: number;
  height: number;
  rects: { [id: string]: Rect };
}

export type PreviewMessage = LayoutMessage | ReadyMessage | RectsMessage;

export function isPreviewMessage(data: unknown): data is PreviewMessage {
  return typeof data === 'object' && data !== null && typeof (data as { type?: unknown }).type === 'string' && (data as { type: string }).type.startsWith('bloom-');
}
