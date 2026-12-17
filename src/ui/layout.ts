// 版面配置：把「錨點＋偏移＋縮放」換算成畫面上的實際矩形（純函式，不碰 DOM 或 canvas）。
export type Anchor = 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br';

export interface BlockConfig {
  anchor: Anchor;
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 參考畫面：所有偏移與大小都以 1920×1080 的畫面為單位。 */
export const REFERENCE_HEIGHT = 1080;
export const REFERENCE_WIDTH = 1920;

/**
 * 參考畫面單位換成畫面像素的倍率：一般依「畫面高度 ÷ 1080」；
 * 比 16:9 窄的畫面（例如 4:3）改依「畫面寬度 ÷ 1920」，整體再縮小一點，左右才不會擠到重疊。
 */
export function unitScale(screen: Size): number {
  return Math.min(screen.height / REFERENCE_HEIGHT, screen.width / REFERENCE_WIDTH);
}

/** 錨點拆成水平、垂直兩軸：-1 = 靠左／上，0 = 置中，1 = 靠右／下。 */
function axes(anchor: Anchor): { h: -1 | 0 | 1; v: -1 | 0 | 1 } {
  const h = anchor.includes('l') ? -1 : anchor.includes('r') ? 1 : 0;
  const v = anchor.startsWith('t') ? -1 : anchor.startsWith('b') ? 1 : 0;
  return { h, v };
}

/**
 * 一個軸上的位置：side = -1 靠起點、1 靠終點、0 置中；offset 正方向為往畫面內側（置中時為往右／下）。
 * 結果限制在 [0, total - size]；區塊比畫面大時沒有範圍可限制，就忽略偏移、貼著錨點那一側對齊。
 */
function place(side: -1 | 0 | 1, offset: number, size: number, total: number): number {
  const free = total - size;
  const flush = side === -1 ? 0 : side === 1 ? free : free / 2;
  if (free <= 0) return flush;
  const pos = side === -1 ? offset : side === 1 ? free - offset : free / 2 + offset;
  return Math.min(free, Math.max(0, pos));
}

/**
 * 把區塊設定換算成實際矩形（單位：畫面像素）。
 * - 偏移與大小都乘上 unitScale（一般是「畫面高度 ÷ 1080」，比 16:9 窄時改用「寬度 ÷ 1920」）；縮放倍率只乘在大小上，所以調整縮放不會改變和錨點的邊距。
 * - 偏移的正方向：錨點在左／上時往右／下，錨點在右／下時往左／上（都是往畫面內側）；置中的那一軸往右／下。
 */
export function resolveBlock(config: BlockConfig, base: Size, screen: Size): Rect {
  const k = unitScale(screen);
  const w = base.width * k * config.scale;
  const h = base.height * k * config.scale;
  const { h: ah, v: av } = axes(config.anchor);
  return {
    x: place(ah, config.x * k, w, screen.width),
    y: place(av, config.y * k, h, screen.height),
    w,
    h,
  };
}

/** 版面檔裡數值的合理範圍：偏移的絕對值（參考畫面單位）與縮放倍率。超出範圍的值視為不合法。 */
export const MAX_OFFSET = 10000;
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 10;

/** 九個錨點，順序即平手時的優先順序。 */
export const ANCHORS: readonly Anchor[] = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];

/** 一個軸上的偏移：place 的反運算，rect 在該軸的起點 pos、長度 size，畫面長度 total。 */
function offsetOf(side: -1 | 0 | 1, pos: number, size: number, total: number): number {
  if (side === -1) return pos;
  if (side === 1) return total - size - pos;
  return pos - (total - size) / 2;
}

/**
 * 黏附：放開時的矩形 → 離它最近的錨點，以及讓區塊停在原位的偏移（參考畫面單位）。
 * 距離是「區塊上對應錨點的位置」和「畫面上該錨點的位置」之間的直線距離；平手時取 ANCHORS 裡較前面的。
 * 縮放倍率由呼叫端提供（拖曳只改位置，不改大小），原樣放進回傳的設定。
 */
export function snapToAnchor(rect: Rect, screen: Size, scale: number): BlockConfig {
  let best: Anchor = 'c';
  let bestDist = Infinity;
  for (const anchor of ANCHORS) {
    const { h, v } = axes(anchor);
    const dx = rect.x + ((h + 1) / 2) * rect.w - ((h + 1) / 2) * screen.width;
    const dy = rect.y + ((v + 1) / 2) * rect.h - ((v + 1) / 2) * screen.height;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = anchor;
    }
  }
  const k = unitScale(screen);
  const { h, v } = axes(best);
  return {
    anchor: best,
    x: offsetOf(h, rect.x, rect.w, screen.width) / k,
    y: offsetOf(v, rect.y, rect.h, screen.height) / k,
    scale,
  };
}

/** 有版面檔的畫面：HUD（canvas）與標題、大廳、結算（DOM）。 */
export type LayoutScreen = 'hud' | 'title' | 'lobby' | 'results';

/** 版面檔的內容：畫面 → 區塊代號 → 區塊設定。任何一層、任何欄位都可以缺，缺的就用內建預設。 */
export type LayoutFile = { [S in LayoutScreen]?: { [id: string]: Partial<BlockConfig> | undefined } };

/** 小地圖地圖本身的寬度（參考畫面像素），區塊四周再各留 MINIMAP_PAD 的底板。 */
export const MINIMAP_WIDTH = 190;
export const MINIMAP_PAD = 6;
/** 地圖的預設長寬比（只用來估小地圖區塊的名義高度；實際高度依對局地圖計算）。 */
const DEFAULT_MAP_ASPECT = 1344 / 2048;

export interface BlockDef {
  /** 區塊代號，也是版面檔裡的鍵。 */
  id: string;
  /** 顯示在調整頁的中文名稱。 */
  label: string;
  /**
   * 區塊在參考畫面（1080 高）下的原始大小。
   * HUD：小地圖的高度依地圖長寬比而定，這裡是名義值。
   * DOM 畫面：寬度是區塊實際的固定寬度，高度是內容撐出來的名義高度（實際高度執行時量測，這裡只供調整頁預覽與測試用）。
   */
  width: number;
  height: number;
  /** 內建預設設定：版面檔缺這個區塊時使用，在 1920×1080 下重現原本 HUD 的位置。 */
  fallback: BlockConfig;
}

/** HUD 的 7 個區塊。 */
export const HUD_BLOCKS: readonly BlockDef[] = [
  { id: 'timer', label: '計時器', width: 124, height: 42, fallback: { anchor: 't', x: 0, y: 12, scale: 1 } },
  { id: 'coverage', label: '淨化率', width: 436, height: 50, fallback: { anchor: 't', x: 0, y: 58, scale: 1 } },
  { id: 'self', label: '自己的狀態', width: 300, height: 114, fallback: { anchor: 'bl', x: 20, y: 20, scale: 1 } },
  { id: 'team', label: '隊友列表', width: 190, height: 138, fallback: { anchor: 'tl', x: 14, y: 16, scale: 1 } },
  {
    id: 'minimap',
    label: '小地圖',
    width: MINIMAP_WIDTH + MINIMAP_PAD * 2,
    height: MINIMAP_WIDTH * DEFAULT_MAP_ASPECT + MINIMAP_PAD * 2,
    fallback: { anchor: 'tr', x: 10, y: 10, scale: 1 },
  },
  { id: 'banner', label: '提示橫幅', width: 800, height: 240, fallback: { anchor: 't', x: 0, y: 280, scale: 1 } },
  // 開局顯示 9 秒的操作說明膠囊（高度 35＝字級 15＋20）
  { id: 'help', label: '操作說明', width: 520, height: 35, fallback: { anchor: 'b', x: 0, y: 108, scale: 1 } },
];

/**
 * 標題畫面的 3 個區塊（預設排成置中的一欄，寬 560）：
 * 遊戲名稱與標語、暱稱輸入與建立／加入按鈕、玩法說明（含底下的人數說明與版本號）。
 */
export const TITLE_BLOCKS: readonly BlockDef[] = [
  { id: 'logo', label: '遊戲名稱與標語', width: 560, height: 182, fallback: { anchor: 't', x: 0, y: 150, scale: 1 } },
  { id: 'entry', label: '暱稱輸入與按鈕', width: 560, height: 347, fallback: { anchor: 't', x: 0, y: 348, scale: 1 } },
  { id: 'howto', label: '玩法說明', width: 560, height: 213, fallback: { anchor: 't', x: 0, y: 711, scale: 1 } },
];

/**
 * 大廳的 6 個區塊：左邊一欄是房號區、玩家列表、武器卡片區、按鈕列、玩法說明，
 * 右邊是武器資訊面板（整個 weaponPanel() 的內容）。
 */
export const LOBBY_BLOCKS: readonly BlockDef[] = [
  { id: 'room', label: '房號區', width: 480, height: 199, fallback: { anchor: 't', x: -488, y: 50, scale: 1 } },
  { id: 'players', label: '玩家列表', width: 604, height: 146, fallback: { anchor: 't', x: 70, y: 50, scale: 1 } },
  { id: 'weapons', label: '武器卡片區', width: 1100, height: 434, fallback: { anchor: 't', x: -178, y: 265, scale: 1 } },
  { id: 'panel', label: '武器資訊面板', width: 340, height: 779, fallback: { anchor: 't', x: 558, y: 50, scale: 1 } },
  { id: 'actions', label: '按鈕列', width: 1100, height: 93, fallback: { anchor: 't', x: -178, y: 715, scale: 1 } },
  { id: 'howto', label: '玩法說明', width: 1100, height: 160, fallback: { anchor: 't', x: -178, y: 824, scale: 1 } },
];

/** 結算畫面的 3 個區塊（預設排成置中的一欄，寬 760）：星等與淨化率、玩家成績表、按鈕列（含提示文字）。 */
export const RESULTS_BLOCKS: readonly BlockDef[] = [
  { id: 'summary', label: '星等與淨化率', width: 760, height: 222, fallback: { anchor: 't', x: 0, y: 200, scale: 1 } },
  { id: 'table', label: '玩家成績表', width: 760, height: 261, fallback: { anchor: 't', x: 0, y: 438, scale: 1 } },
  { id: 'actions', label: '按鈕列', width: 760, height: 93, fallback: { anchor: 't', x: 0, y: 715, scale: 1 } },
];

/** 全部畫面的區塊代號表：畫面 → 區塊定義。調整頁就是從這裡列出所有可調整的區塊。 */
export const SCREEN_BLOCKS: { [S in LayoutScreen]: readonly BlockDef[] } = {
  hud: HUD_BLOCKS,
  title: TITLE_BLOCKS,
  lobby: LOBBY_BLOCKS,
  results: RESULTS_BLOCKS,
};

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 取得某個區塊的設定。版面檔缺了這個區塊、或某個欄位缺漏／不合法（錨點不在九個之內、
 * 數字不是有限值、縮放倍率不是正數）時，那個欄位用內建預設值，不會讓畫面壞掉。
 */
export function getBlockConfig(file: LayoutFile, screen: LayoutScreen, id: string): BlockConfig {
  const def = SCREEN_BLOCKS[screen].find((b) => b.id === id);
  if (!def) throw new Error(`未知的區塊：${screen}/${id}`);
  const fallback = def.fallback;
  const entry = file[screen]?.[id];
  if (!entry) return { ...fallback };
  return {
    anchor: ANCHORS.includes(entry.anchor as Anchor) ? (entry.anchor as Anchor) : fallback.anchor,
    x: isFiniteNumber(entry.x) ? entry.x : fallback.x,
    y: isFiniteNumber(entry.y) ? entry.y : fallback.y,
    scale: isFiniteNumber(entry.scale) && entry.scale > 0 ? entry.scale : fallback.scale,
  };
}

/** 區塊換成 CSS 定位所需的數字：左上角座標（像素）與縮放（相對於區塊原始寬度）。 */
export function blockCss(rect: Rect, baseWidth: number): { left: number; top: number; scale: number } {
  return { left: rect.x, top: rect.y, scale: baseWidth > 0 ? rect.w / baseWidth : 1 };
}

// ── 執行期版面覆寫（給調整頁的預覽用；正式遊戲從不呼叫 setLayoutOverride，所以永遠用版面檔）──
let layoutOverride: LayoutFile | null = null;

/** 把目前使用的版面換成另一份（調整頁預覽拖曳結果）；傳 null 回到版面檔。 */
export function setLayoutOverride(file: LayoutFile | null): void {
  layoutOverride = file;
}

/** 目前該用的版面：有覆寫就用覆寫，否則用傳入的預設版面檔。畫面每次排版時才呼叫，不要把結果存起來。 */
export function currentLayout(base: LayoutFile): LayoutFile {
  return layoutOverride ?? base;
}

export type Corner = 'tl' | 'tr' | 'bl' | 'br';

/**
 * 拉邊角縮放：被拉的邊角跟著指標，對角固定不動，長寬比不變。
 * 寬度取「水平拉出的距離」與「垂直拉出的距離換成寬度」中較大的那個，並限制在 [minWidth, 畫面放得下的最大寬度（還可再用 maxWidthLimit 壓低）]；
 * 縮放後若超出畫面，整個矩形往畫面內推回。
 */
export function resizeFromCorner(rect: Rect, corner: Corner, pointer: { x: number; y: number }, screen: Size, minWidth: number, maxWidthLimit = Infinity): Rect {
  const ratio = rect.h / rect.w;
  const fixedX = corner === 'tl' || corner === 'bl' ? rect.x + rect.w : rect.x;
  const fixedY = corner === 'tl' || corner === 'tr' ? rect.y + rect.h : rect.y;
  const maxWidth = Math.min(screen.width, screen.height / ratio, maxWidthLimit);
  const want = Math.max(Math.abs(pointer.x - fixedX), Math.abs(pointer.y - fixedY) / ratio);
  const w = Math.min(maxWidth, Math.max(Math.min(minWidth, maxWidth), want));
  const h = w * ratio;
  const x = corner === 'tl' || corner === 'bl' ? fixedX - w : fixedX;
  const y = corner === 'tl' || corner === 'tr' ? fixedY - h : fixedY;
  return {
    x: Math.min(screen.width - w, Math.max(0, x)),
    y: Math.min(screen.height - h, Math.max(0, y)),
    w,
    h,
  };
}

/** resolveBlock 的反運算：矩形寬度 → 縮放倍率（baseWidth 是區塊的原始寬度）。 */
export function scaleFromRect(rect: Rect, baseWidth: number, screen: Size): number {
  return rect.w / (baseWidth * unitScale(screen));
}
