// 調整頁後端的「版面檔」部分：驗證、整理成固定格式、讀寫 src/ui/layout.json。
// 與 Vite、Node 都無關；檔案讀寫由 backend.ts 注入，只允許讀寫 LAYOUT_FILE 這一個檔案。
// 版面編輯的前端（layoutTab.ts）也用這裡的 roundBlockConfig，讓畫面上的值和存進檔案的值一致。

import { API_BASE } from './api';
import type { ApiRequest, ApiResponse, EditorDeps } from './backend';
import { ANCHORS, getBlockConfig, MAX_OFFSET, MAX_SCALE, MIN_SCALE, SCREEN_BLOCKS, type Anchor, type BlockConfig, type LayoutFile, type LayoutScreen } from '../ui/layout';

/** 唯一允許寫入的版面檔（相對於專案根目錄）。 */
export const LAYOUT_FILE = 'src/ui/layout.json';

const SCREENS = Object.keys(SCREEN_BLOCKS) as LayoutScreen[];

/** 偏移（參考畫面像素）取到小數 1 位、縮放倍率取到小數 3 位：檔案乾淨、diff 好讀，人眼也看不出差別。 */
export function roundBlockConfig(c: BlockConfig): BlockConfig {
  const round = (v: number, digits: number) => {
    const k = 10 ** digits;
    return Math.round(v * k) / k + 0; // + 0 把 -0 換成 0
  };
  return { anchor: c.anchor, x: round(c.x, 1), y: round(c.y, 1), scale: round(c.scale, 3) };
}

export type LayoutCheck = { ok: true; layout: LayoutFile } | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 各欄位的合法條件：有限數字且在合理範圍內。先檢查再取整，取整才不會遇到溢位（例如 1e308 乘 10）。 */
const isAnchor = (v: unknown): v is Anchor => ANCHORS.includes(v as Anchor);
const isOffset = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_OFFSET;
const isScale = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= MIN_SCALE && v <= MAX_SCALE;

/** 取整之後再檢查一次：取整後的值也必須在範圍內，否則整份拒絕（不會把怪值寫進檔案）。 */
function finalize(c: BlockConfig): BlockConfig | null {
  const r = roundBlockConfig(c);
  return isOffset(r.x) && isOffset(r.y) && isScale(r.scale) ? r : null;
}

/** 補齊成完整的版面：每個畫面、每個區塊都有一筆（缺的用區塊表的預設值）。 */
function fillDefaults(given: LayoutFile): LayoutFile {
  const complete: LayoutFile = {};
  for (const screen of SCREENS) {
    complete[screen] = Object.fromEntries(SCREEN_BLOCKS[screen].map((b) => [b.id, roundBlockConfig(getBlockConfig(given, screen, b.id))]));
  }
  return complete;
}

/**
 * 檢查送來的版面並補齊成完整的版面：每個畫面、每個區塊都有一筆（缺的用區塊表的預設值），值都取過整。
 * 任何未知的畫面或區塊、不在九個之內的錨點、偏移不是有限數字或絕對值超過 MAX_OFFSET、
 * 縮放倍率不在 MIN_SCALE～MAX_SCALE 之內，整份都拒絕。
 */
export function validateLayout(input: unknown): LayoutCheck {
  if (!isRecord(input)) return { ok: false, error: '版面必須是物件' };
  const given: LayoutFile = {};
  for (const [screen, blocks] of Object.entries(input)) {
    if (!Object.hasOwn(SCREEN_BLOCKS, screen)) return { ok: false, error: `未知的畫面：${screen}` };
    if (!isRecord(blocks)) return { ok: false, error: `畫面「${screen}」的內容必須是物件` };
    const known = SCREEN_BLOCKS[screen as LayoutScreen];
    const out: { [id: string]: BlockConfig } = {};
    for (const [id, entry] of Object.entries(blocks)) {
      if (!known.some((b) => b.id === id)) return { ok: false, error: `未知的區塊：${screen}/${id}` };
      const where = `${screen}/${id}`;
      if (!isRecord(entry)) return { ok: false, error: `區塊設定必須是物件：${where}` };
      if (!isAnchor(entry.anchor)) return { ok: false, error: `錨點必須是九個之一：${where}` };
      if (!isOffset(entry.x) || !isOffset(entry.y)) return { ok: false, error: `偏移必須是有限的數字，絕對值不超過 ${MAX_OFFSET}：${where}` };
      if (!isScale(entry.scale)) return { ok: false, error: `縮放倍率必須在 ${MIN_SCALE}～${MAX_SCALE} 之間：${where}` };
      const rounded = finalize({ anchor: entry.anchor, x: entry.x, y: entry.y, scale: entry.scale });
      if (!rounded) return { ok: false, error: `取整後的數值超出範圍：${where}` };
      out[id] = rounded;
    }
    given[screen as LayoutScreen] = out;
  }
  return { ok: true, layout: fillDefaults(given) };
}

/**
 * 讀取版面檔（調整頁載入時用）：和遊戲端一樣逐欄位容錯。
 * 未知的畫面與區塊忽略；不合法的欄位（錨點不在九個之內、數字不是有限值或超出範圍）用區塊表的預設值取代；
 * 缺的區塊或欄位悄悄用預設值。problems 是不合法之處的數量，供分頁提示「儲存後會修正」。
 */
export function readLayoutLenient(input: unknown): { layout: LayoutFile; problems: number } {
  if (!isRecord(input)) return { layout: fillDefaults({}), problems: 1 };
  let problems = 0;
  const given: LayoutFile = {};
  for (const [screen, blocks] of Object.entries(input)) {
    if (!Object.hasOwn(SCREEN_BLOCKS, screen) || !isRecord(blocks)) {
      problems++;
      continue;
    }
    const out: { [id: string]: Partial<BlockConfig> } = {};
    for (const [id, entry] of Object.entries(blocks)) {
      if (!SCREEN_BLOCKS[screen as LayoutScreen].some((b) => b.id === id)) {
        problems++;
        continue;
      }
      if (!isRecord(entry)) {
        problems++;
        continue;
      }
      const keep: Partial<BlockConfig> = {};
      const field = <K extends keyof BlockConfig>(key: K, ok: (v: unknown) => boolean) => {
        if (entry[key] === undefined) return;
        if (ok(entry[key])) keep[key] = entry[key] as BlockConfig[K];
        else problems++;
      };
      field('anchor', isAnchor);
      field('x', isOffset);
      field('y', isOffset);
      field('scale', isScale);
      out[id] = keep;
    }
    given[screen as LayoutScreen] = out;
  }
  return { layout: fillDefaults(given), problems };
}

/** 固定的檔案格式：畫面與區塊依區塊表的順序、縮排 2 格、每個區塊一行、結尾換行。傳入的版面必須是 validateLayout 補齊過的。 */
export function formatLayout(layout: LayoutFile): string {
  const screens = SCREENS.map((screen) => {
    const lines = SCREEN_BLOCKS[screen].map((b) => {
      const c = getBlockConfig(layout, screen, b.id);
      return `    ${JSON.stringify(b.id)}: { "anchor": ${JSON.stringify(c.anchor)}, "x": ${JSON.stringify(c.x)}, "y": ${JSON.stringify(c.y)}, "scale": ${JSON.stringify(c.scale)} }`;
    });
    return `  ${JSON.stringify(screen)}: {\n${lines.join(',\n')}\n  }`;
  });
  return `{\n${screens.join(',\n')}\n}\n`;
}

/**
 * 版面檔的 API 路由。回傳 null 表示這個請求不是版面檔的。
 * serialized 是 backend.ts 的「改檔案一次只做一個」佇列，和儲存數值共用，讀、改、寫不會被插隊。
 */
export function createLayoutRoutes(deps: Pick<EditorDeps, 'readFile' | 'writeFile'>, serialized: <T>(task: () => Promise<T>) => Promise<T>) {
  const url = `${API_BASE}/layout`;

  return async function handleLayoutRequest(req: ApiRequest): Promise<ApiResponse | null> {
    if (req.path !== url) return null;
    if (req.method === 'GET') {
      const layout = JSON.parse(await deps.readFile(LAYOUT_FILE)) as LayoutFile;
      return { status: 200, body: { layout } };
    }
    if (req.method === 'POST') {
      const check = validateLayout((req.body as { layout?: unknown } | null | undefined)?.layout);
      if (!check.ok) return { status: 400, body: { ok: false, error: check.error } };
      await serialized(() => deps.writeFile(LAYOUT_FILE, formatLayout(check.layout)));
      return { status: 200, body: { ok: true } };
    }
    return null;
  };
}
