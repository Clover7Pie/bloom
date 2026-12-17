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

/** 參考畫面的高度：所有偏移與大小都以 1080 高的畫面為單位。 */
export const REFERENCE_HEIGHT = 1080;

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
 * - 偏移與大小都乘上「畫面高度 ÷ 1080」；縮放倍率只乘在大小上，所以調整縮放不會改變和錨點的邊距。
 * - 偏移的正方向：錨點在左／上時往右／下，錨點在右／下時往左／上（都是往畫面內側）；置中的那一軸往右／下。
 */
export function resolveBlock(config: BlockConfig, base: Size, screen: Size): Rect {
  const k = screen.height / REFERENCE_HEIGHT;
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
  const k = screen.height / REFERENCE_HEIGHT;
  const { h, v } = axes(best);
  return {
    anchor: best,
    x: offsetOf(h, rect.x, rect.w, screen.width) / k,
    y: offsetOf(v, rect.y, rect.h, screen.height) / k,
    scale,
  };
}

/** 有版面檔的畫面。之後標題、大廳、結算畫面的區塊也加進來。 */
export type LayoutScreen = 'hud';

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
  /** 區塊在參考畫面（1080 高）下的原始大小；小地圖的高度依地圖長寬比而定，這裡是名義值。 */
  width: number;
  height: number;
  /** 內建預設設定：版面檔缺這個區塊時使用，在 1920×1080 下重現原本 HUD 的位置。 */
  fallback: BlockConfig;
}

/** HUD 的 6 個區塊。 */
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
];

const BLOCKS_BY_SCREEN: { [S in LayoutScreen]: readonly BlockDef[] } = { hud: HUD_BLOCKS };

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 取得某個區塊的設定。版面檔缺了這個區塊、或某個欄位缺漏／不合法（錨點不在九個之內、
 * 數字不是有限值、縮放倍率不是正數）時，那個欄位用內建預設值，不會讓畫面壞掉。
 */
export function getBlockConfig(file: LayoutFile, screen: LayoutScreen, id: string): BlockConfig {
  const def = BLOCKS_BY_SCREEN[screen].find((b) => b.id === id);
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
