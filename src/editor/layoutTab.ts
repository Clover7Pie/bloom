// 調整頁的「UI 版面」分頁：用 iframe 載入版面預覽頁（preview.html，跑遊戲真正的畫面程式與假資料），
// 在預覽上疊一層可拖動、可縮放的區塊框；放開時用 snapToAnchor 決定錨點與偏移，
// 工作中的版面用 postMessage 送給預覽頁（setLayoutOverride）即時預覽，按「儲存」才寫進 layout.json。
// 拖曳互動本身不寫自動化測試（要用瀏覽器手動確認）；換算用的純函式在 ui/layout.ts，後端在 layoutBackend.ts。
import './layoutTab.css';
import {
  MAX_SCALE,
  resizeFromCorner,
  scaleFromRect,
  SCREEN_BLOCKS,
  snapToAnchor,
  unitScale,
  type Anchor,
  type BlockConfig,
  type BlockDef,
  type Corner,
  type LayoutFile,
  type LayoutScreen,
  type Rect,
} from '../ui/layout';
import { API_BASE } from './api';
import { readLayoutLenient, roundBlockConfig } from './layoutBackend';
import { isPreviewMessage, PREVIEW_URL, type LayoutMessage } from './previewMessages';

/** 分頁名稱（調整頁的分頁列用）。 */
export const LAYOUT_TAB = 'UI 版面';

const SESSION_KEY = 'bloom-editor-layout';

const SCREEN_LABELS: Record<LayoutScreen, string> = { title: '標題', lobby: '大廳', hud: '遊戲中 HUD', results: '結算' };
const SCREEN_ORDER: readonly LayoutScreen[] = ['title', 'lobby', 'hud', 'results'];
const RESOLUTIONS = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
] as const;
const ANCHOR_NAMES: Record<Anchor, string> = {
  tl: '左上角',
  t: '上緣中央',
  tr: '右上角',
  l: '左緣中央',
  c: '正中央',
  r: '右緣中央',
  bl: '左下角',
  b: '下緣中央',
  br: '右下角',
};
/** 縮放的下限：不能縮到小到抓不到（原始大小的 1/5）。 */
const MIN_SCALE_FACTOR = 0.2;

type Working = Record<LayoutScreen, Record<string, BlockConfig>>;

export type LayoutSaveResult = { ok: true; count: number } | { ok: false; error: string };

export interface LayoutEditor {
  /** 把分頁內容畫進容器。 */
  mount(container: HTMLElement): void;
  /** 離開分頁：拆掉預覽 iframe（工作中的修改保留）。 */
  unmount(): void;
  /** 目前是否已經畫在容器裡。 */
  isMounted(): boolean;
  /** 改過、還沒儲存的區塊數。 */
  dirtyCount(): number;
  /** 放棄全部修改，回到上次儲存的版面。 */
  discard(): void;
  /** 儲存工作中的版面；沒有修改時不做事。 */
  save(): Promise<LayoutSaveResult>;
}

function cloneWorking(w: Working): Working {
  return JSON.parse(JSON.stringify(w)) as Working;
}

function sameConfig(a: BlockConfig, b: BlockConfig): boolean {
  return a.anchor === b.anchor && a.x === b.x && a.y === b.y && a.scale === b.scale;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 把版面檔（或存在 sessionStorage 的版面）讀成每個區塊都有設定的完整版面；不合法之處逐欄位用預設值取代並計數。 */
function complete(input: unknown): { working: Working; problems: number } {
  const { layout, problems } = readLayoutLenient(input);
  return { working: layout as Working, problems };
}

interface SessionState {
  screen: LayoutScreen;
  resolution: number;
  selected: string | null;
  working: unknown;
}

function loadSession(): Partial<SessionState> {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '{}') as Partial<SessionState>;
  } catch {
    return {};
  }
}

/** 讀取目前的版面檔並建立分頁；讀不到時分頁顯示錯誤訊息。onChange 在修改狀態有變時呼叫（讓外殼更新儲存按鈕與計數）。 */
export async function createLayoutEditor(onChange: () => void): Promise<LayoutEditor> {
  let baseline: Working | null = null;
  let loadError = '';
  /** 版面檔裡不合法之處的數量；有的話，儲存一次（即使沒有拖動）就會把檔案修正成合法的。 */
  let problems = 0;
  try {
    const res = await fetch(`${API_BASE}/layout`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const loaded = complete(((await res.json()) as { layout?: unknown }).layout);
    baseline = loaded.working;
    problems = loaded.problems;
  } catch (e) {
    loadError = `讀不到版面檔：${e instanceof Error ? e.message : e}`;
  }
  const saved = baseline;
  let working: Working | null = saved ? cloneWorking(saved) : null;

  const session = loadSession();
  let screen: LayoutScreen = SCREEN_ORDER.find((s) => s === session.screen) ?? 'lobby';
  let resolutionIndex = typeof session.resolution === 'number' && session.resolution >= 0 && session.resolution < RESOLUTIONS.length ? session.resolution : 1;
  let selected: string | null = typeof session.selected === 'string' ? session.selected : null;
  // 外殼重新載入（例如儲存數值後）時，還沒儲存的版面修改從 sessionStorage 接回來
  if (saved && session.working) working = complete(session.working).working;

  let container: HTMLElement | null = null;
  let frame: HTMLIFrameElement | null = null;
  let frameReady = false;
  let wrap: HTMLElement | null = null;
  let overlay: HTMLElement | null = null;
  let controlsEl: HTMLElement | null = null;
  let sideEl: HTMLElement | null = null;
  let stageEl: HTMLElement | null = null;
  let rects: { [id: string]: Rect } = {};
  /** 拖曳中的區塊暫時顯示的矩形（預覽頁的回報有延遲，框先跟著指標走）。 */
  let live: { id: string; rect: Rect } | null = null;
  let previewScale = 1;

  const size = () => RESOLUTIONS[resolutionIndex];
  const defsOf = (s: LayoutScreen): readonly BlockDef[] => SCREEN_BLOCKS[s];
  const isDirty = (s: LayoutScreen, id: string) => !!saved && !!working && !sameConfig(working[s][id], saved[s][id]);
  const dirtyCount = () => (saved && working ? SCREEN_ORDER.reduce((n, s) => n + defsOf(s).filter((d) => isDirty(s, d.id)).length, 0) + (problems > 0 ? 1 : 0) : 0);

  function persist() {
    const state: SessionState = { screen, resolution: resolutionIndex, selected, working };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(state));
  }

  function sendLayout() {
    if (!frame?.contentWindow || !frameReady || !working) return;
    const message: LayoutMessage = { type: 'bloom-layout', layout: working as LayoutFile };
    frame.contentWindow.postMessage(message, location.origin);
  }

  function changed() {
    persist();
    sendLayout();
    renderOverlay();
    renderSide();
    onChange();
  }

  function setConfig(id: string, config: BlockConfig) {
    if (!working) return;
    working[screen][id] = roundBlockConfig(config);
    changed();
  }

  // ── 預覽框的位置與大小 ──
  function fit() {
    if (!stageEl || !wrap || !frame || !overlay) return;
    const { width, height } = size();
    const availW = stageEl.clientWidth || width;
    const availH = Math.max(320, window.innerHeight - 260);
    previewScale = Math.max(0.15, Math.min(1, availW / width, availH / height));
    wrap.style.width = `${width * previewScale}px`;
    wrap.style.height = `${height * previewScale}px`;
    for (const node of [frame, overlay]) {
      node.style.width = `${width}px`;
      node.style.height = `${height}px`;
      node.style.transform = `scale(${previewScale})`;
    }
    overlay.style.setProperty('--inv', String(1 / previewScale));
  }

  function loadFrame() {
    if (!wrap || !frame) return;
    frameReady = false;
    rects = {};
    frame.src = `${PREVIEW_URL}?screen=${screen}`;
    renderOverlay();
  }

  function onMessage(e: MessageEvent) {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || !isPreviewMessage(e.data)) return;
    if (e.data.type === 'bloom-preview-ready') {
      frameReady = true;
      sendLayout();
    } else if (e.data.type === 'bloom-preview-rects' && e.data.screen === screen && e.data.width === size().width && e.data.height === size().height) {
      // 量測時的解析度要等於目前選定的解析度：切換解析度前後在路上的舊回報直接丟掉
      rects = e.data.rects;
      renderOverlay();
    }
  }
  window.addEventListener('message', onMessage);
  window.addEventListener('resize', () => {
    if (container) fit();
  });

  // ── 拖動與縮放 ──
  type Gesture = { kind: 'move' | 'resize'; id: string; corner?: Corner; start: Rect; from: { x: number; y: number }; pointerId: number };
  let gesture: Gesture | null = null;

  /** 指標位置換成預覽頁的像素座標。 */
  function toPreview(e: PointerEvent): { x: number; y: number } {
    const box = wrap!.getBoundingClientRect();
    // 預覽內容在外框的邊框裡面（clientLeft／clientTop 是邊框寬度）
    return { x: (e.clientX - box.left - wrap!.clientLeft) / previewScale, y: (e.clientY - box.top - wrap!.clientTop) / previewScale };
  }

  function displayRect(id: string): Rect | null {
    if (live?.id === id) return live.rect;
    return rects[id] ?? null;
  }

  function onPointerDown(e: PointerEvent) {
    if (!working || !(e.target instanceof HTMLElement) || e.button !== 0) return;
    const boxEl = e.target.closest<HTMLElement>('.lay-box');
    if (!boxEl) {
      selected = null; // 點在空白處：取消選取
      persist();
      renderOverlay();
      renderSide();
      return;
    }
    const id = boxEl.dataset.id as string;
    const start = displayRect(id);
    if (!start) return;
    const handle = e.target.closest<HTMLElement>('.lay-handle');
    selected = id;
    gesture = { kind: handle ? 'resize' : 'move', id, corner: handle?.dataset.corner as Corner | undefined, start, from: toPreview(e), pointerId: e.pointerId };
    overlay!.setPointerCapture(e.pointerId);
    e.preventDefault();
    persist();
    renderOverlay();
    renderSide();
  }

  function onPointerMove(e: PointerEvent) {
    if (!gesture || !working) return;
    const { width, height } = size();
    const screenSize = { width, height };
    const now = toPreview(e);
    const def = defsOf(screen).find((d) => d.id === gesture!.id)!;
    let rect: Rect;
    let scale = working[screen][def.id].scale;
    if (gesture.kind === 'move') {
      const s = gesture.start;
      rect = {
        x: Math.min(width - s.w, Math.max(0, s.x + now.x - gesture.from.x)),
        y: Math.min(height - s.h, Math.max(0, s.y + now.y - gesture.from.y)),
        w: s.w,
        h: s.h,
      };
    } else {
      const unit = def.width * unitScale(screenSize);
      rect = resizeFromCorner(gesture.start, gesture.corner!, now, screenSize, unit * MIN_SCALE_FACTOR, unit * MAX_SCALE);
      scale = scaleFromRect(rect, def.width, screenSize);
    }
    live = { id: def.id, rect };
    // 放開時才真正「黏」到錨點，但拖的過程就用同一個結果即時預覽
    setConfig(def.id, snapToAnchor(rect, screenSize, scale));
  }

  function onPointerUp(e: PointerEvent) {
    if (!gesture) return;
    if (overlay?.hasPointerCapture(e.pointerId)) overlay.releasePointerCapture(e.pointerId);
    gesture = null;
    live = null;
    renderOverlay();
  }

  // ── 畫面 ──
  function renderControls() {
    if (!controlsEl) return;
    const screenGroup = el('div', 'lay-group');
    screenGroup.append(el('span', undefined, '畫面'));
    for (const s of SCREEN_ORDER) {
      const btn = el('button', undefined, SCREEN_LABELS[s]);
      btn.setAttribute('aria-pressed', String(s === screen));
      const n = defsOf(s).filter((d) => isDirty(s, d.id)).length;
      if (n > 0) btn.append(el('span', 'count', String(n)));
      btn.addEventListener('click', () => {
        if (s === screen) return;
        screen = s;
        selected = null;
        persist();
        renderControls();
        renderSide();
        loadFrame();
      });
      screenGroup.append(btn);
    }
    const resGroup = el('div', 'lay-group');
    resGroup.append(el('span', undefined, '解析度'));
    RESOLUTIONS.forEach((r, i) => {
      const btn = el('button', undefined, `${r.width}×${r.height}`);
      btn.setAttribute('aria-pressed', String(i === resolutionIndex));
      btn.addEventListener('click', () => {
        resolutionIndex = i;
        rects = {}; // 舊解析度量到的矩形作廢；新的量測回來之前沒有區塊框，也就不能開始拖曳
        live = null;
        persist();
        renderControls();
        fit();
        renderOverlay();
      });
      resGroup.append(btn);
    });
    controlsEl.replaceChildren(screenGroup, resGroup);
  }

  function renderOverlay() {
    if (!overlay || !working) return;
    const boxes: HTMLElement[] = [];
    for (const def of defsOf(screen)) {
      const r = displayRect(def.id);
      if (!r) continue;
      const box = el('div', 'lay-box');
      box.dataset.id = def.id;
      box.classList.toggle('selected', def.id === selected);
      box.classList.toggle('changed', isDirty(screen, def.id));
      box.style.left = `${r.x}px`;
      box.style.top = `${r.y}px`;
      box.style.width = `${r.w}px`;
      box.style.height = `${r.h}px`;
      box.append(el('span', 'lay-tag', `${def.label}（${def.id}）`));
      if (def.id === selected) {
        for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
          const h = el('div', 'lay-handle');
          h.dataset.corner = corner;
          box.append(h);
        }
      }
      boxes.push(box);
    }
    overlay.replaceChildren(...boxes);
  }

  function renderSide() {
    if (!sideEl || !working) return;
    const defs = defsOf(screen);
    const list = el('div', 'lay-list');
    for (const def of defs) {
      const item = el('button', 'lay-item');
      item.setAttribute('aria-pressed', String(def.id === selected));
      item.classList.toggle('changed', isDirty(screen, def.id));
      const name = el('span', undefined, def.label);
      name.append(el('span', 'id', def.id));
      item.append(name);
      if (isDirty(screen, def.id)) item.append(el('span', 'tag', '已修改'));
      item.addEventListener('click', () => {
        selected = def.id;
        persist();
        renderOverlay();
        renderSide();
      });
      list.append(item);
    }

    const detail = el('div', 'lay-detail');
    const def = defs.find((d) => d.id === selected);
    if (!def) {
      detail.append(el('div', 'lay-empty', '點選預覽上的區塊（或上面的清單）來查看與調整。'));
    } else {
      const c = working[screen][def.id];
      const dirty = isDirty(screen, def.id);
      if (dirty) detail.append(el('p', 'lay-dirty', '這個區塊改過、還沒儲存'));
      const dl = el('dl');
      const row = (k: string, v: string) => dl.append(el('dt', undefined, k), el('dd', undefined, v));
      row('代號', def.id);
      row('名稱', def.label);
      row('錨點', `${c.anchor}（${ANCHOR_NAMES[c.anchor]}）`);
      row('偏移', `x ${c.x}、y ${c.y}`);
      row('縮放倍率', `${c.scale} 倍`);
      detail.append(dl);
      const atDefault = sameConfig(c, def.fallback);
      const reset = el('button', undefined, '重設成預設位置');
      reset.disabled = atDefault;
      reset.addEventListener('click', () => setConfig(def.id, { ...def.fallback }));
      detail.append(reset);
      detail.append(el('p', 'lay-empty', '偏移以 1080 高的參考畫面為單位，正方向是往畫面內側。'));
    }
    sideEl.replaceChildren(el('h3', undefined, `${SCREEN_LABELS[screen]}的區塊`), list, detail);
  }

  function mount(root: HTMLElement) {
    container = root;
    if (!working) {
      root.replaceChildren(el('div', 'ed-warn', loadError));
      return;
    }
    controlsEl = el('div', 'lay-controls');
    stageEl = el('div', 'lay-stage');
    sideEl = el('div', 'lay-side');
    wrap = el('div', 'lay-wrap');
    frame = el('iframe');
    frame.title = '版面預覽';
    overlay = el('div', 'lay-overlay');
    overlay.addEventListener('pointerdown', onPointerDown);
    overlay.addEventListener('pointermove', onPointerMove);
    overlay.addEventListener('pointerup', onPointerUp);
    overlay.addEventListener('pointercancel', onPointerUp);
    wrap.append(frame, overlay);
    stageEl.append(wrap);
    const main = el('div', 'lay-main');
    main.append(stageEl, sideEl);
    root.replaceChildren(
      ...(problems > 0 ? [el('div', 'ed-warn', `版面檔有 ${problems} 處不合法，已用預設值取代，儲存後會修正。`)] : []),
      el('p', 'lay-hint', '用假資料預覽遊戲真正的畫面。拖動區塊來移動，拉選取區塊的邊角來縮放；放開時自動黏到最近的角落、邊或中央。改了立即預覽，按上方「儲存」才寫進版面檔。'),
      controlsEl,
      main,
    );
    renderControls();
    renderSide();
    fit();
    loadFrame();
  }

  function unmount() {
    gesture = null;
    live = null;
    frame?.remove();
    frame = wrap = overlay = controlsEl = sideEl = stageEl = container = null;
    frameReady = false;
  }

  function discard() {
    if (!saved) return;
    working = cloneWorking(saved);
    changed();
    renderControls();
  }

  async function save(): Promise<LayoutSaveResult> {
    if (!working || dirtyCount() === 0) return { ok: true, count: 0 };
    const sent = cloneWorking(working);
    const count = dirtyCount() - (problems > 0 ? 1 : 0); // 訊息只算真的改過的區塊，不含「修正檔案」那一份
    try {
      const res = await fetch(`${API_BASE}/layout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layout: sent }),
      });
      const result = (await res.json()) as { ok: boolean; error?: string };
      if (!result.ok) return { ok: false, error: result.error ?? `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    problems = 0; // 後端寫出的是補齊、檢查過的版面，檔案已修正
    // 以送出當下的版面為準：等回應期間又拖動的區塊，維持「未儲存」
    for (const s of SCREEN_ORDER) for (const d of defsOf(s)) (saved as Working)[s][d.id] = { ...sent[s][d.id] };
    persist();
    renderControls();
    renderSide();
    renderOverlay();
    onChange();
    return { ok: true, count };
  }

  return {
    mount,
    unmount,
    isMounted: () => container !== null,
    dirtyCount,
    discard,
    save,
  };
}
