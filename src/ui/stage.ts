// DOM 畫面的舞台：全螢幕的容器，上面放絕對定位的區塊。
// 每個區塊的位置與縮放由版面檔決定（和 HUD 共用 layout.ts 的換算）：
//   原始大小 = 區塊在參考縮放下的實際 DOM 尺寸（寬度固定，高度由內容撐開後量測）
//   實際呈現 = 左上角放在換算出的位置，再用 CSS transform: scale(畫面高度 ÷ 1080 × 縮放倍率)
import layoutJson from './layout.json';
import { blockCss, currentLayout, getBlockConfig, resolveBlock, SCREEN_BLOCKS, type LayoutFile, type LayoutScreen } from './layout';

const LAYOUT = layoutJson as LayoutFile;

/** 建立一個區塊的外框：固定寬度（參考畫面像素）、掛上區塊代號；內容由呼叫端放進去。 */
export function createBlock(screen: LayoutScreen, id: string, className = ''): HTMLElement {
  const def = SCREEN_BLOCKS[screen].find((b) => b.id === id);
  if (!def) throw new Error(`未知的區塊：${screen}/${id}`);
  const el = document.createElement('div');
  el.className = `block ${className}`.trim();
  el.dataset.block = id;
  el.style.width = `${def.width}px`;
  return el;
}

/** 建立舞台容器；區塊在 mount 之後才量得到大小，所以位置由 attachStage 負責排。 */
export function createStage(screen: LayoutScreen, blocks: HTMLElement[]): HTMLElement {
  const stage = document.createElement('div');
  stage.className = `stage stage-${screen}`;
  stage.dataset.screen = screen;
  stage.append(...blocks);
  return stage;
}

/** 依版面檔排好舞台上每個區塊的位置與縮放（舞台必須已經放進文件，才量得到大小）。 */
export function layoutStage(stage: HTMLElement, screen: LayoutScreen, file: LayoutFile = currentLayout(LAYOUT)): void {
  const screenSize = { width: stage.clientWidth, height: stage.clientHeight };
  if (screenSize.width <= 0 || screenSize.height <= 0) return;
  const blocks = Array.from(stage.querySelectorAll<HTMLElement>(':scope > .block[data-block]'));
  // 先全部量測、再全部寫入，避免來回觸發重排
  const measured = blocks.map((el) => {
    const def = SCREEN_BLOCKS[screen].find((b) => b.id === el.dataset.block);
    return def ? { el, def, height: el.offsetHeight } : null;
  });
  for (const m of measured) {
    if (!m) continue;
    const rect = resolveBlock(getBlockConfig(file, screen, m.def.id), { width: m.def.width, height: m.height }, screenSize);
    const css = blockCss(rect, m.def.width);
    m.el.style.left = `${css.left}px`;
    m.el.style.top = `${css.top}px`;
    m.el.style.transform = `scale(${css.scale})`;
  }
}

/**
 * 讓舞台隨視窗大小與區塊內容高度的變化重新排版。回傳停止監聽的函式。
 * 區塊的內容高度會變（例如預覽換武器，面板文字長短不同），錨點在下緣或中間的區塊位置就要跟著重算。
 */
export function watchStage(stage: HTMLElement, screen: LayoutScreen, file?: LayoutFile): () => void {
  const relayout = () => layoutStage(stage, screen, file ?? currentLayout(LAYOUT)); // 每次重排才取版面，調整頁換了覆寫版面也跟得上
  relayout();
  const observer = new ResizeObserver(relayout);
  observer.observe(stage);
  stage.querySelectorAll(':scope > .block').forEach((el) => observer.observe(el));
  return () => observer.disconnect();
}
