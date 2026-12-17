// 版面預覽頁（preview.html）：用假資料跑遊戲真正的畫面程式（Screens、Renderer、Hud），
// 給調整頁的「UI 版面」分頁放在 iframe 裡。只存在於開發伺服器。
// 調整頁用 postMessage 送來工作中的版面（setLayoutOverride），這一頁立刻重排並回報每個區塊的實際位置。
import { Hud, hudBlockRect, minimapHeight } from '../client/hud';
import { Renderer } from '../client/renderer';
import type { View } from '../net/view';
import { Screens } from '../ui/screens';
import { layoutStage } from '../ui/stage';
import { HUD_BLOCKS, setLayoutOverride, type LayoutScreen, type Rect } from '../ui/layout';
import { makePreviewResult, makePreviewView, PREVIEW_PLAYERS, PREVIEW_SELF_ID } from './previewData';
import { isPreviewMessage, type RectsMessage } from './previewMessages';

const SCREEN_IDS: readonly LayoutScreen[] = ['title', 'lobby', 'hud', 'results'];
const param = new URLSearchParams(location.search).get('screen');
const screen: LayoutScreen = SCREEN_IDS.find((s) => s === param) ?? 'title';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const screens = new Screens();
const noop = () => undefined;

let hudView: View | null = null;

if (screen === 'hud') {
  const renderer = new Renderer(canvas);
  const hud = new Hud(renderer);
  hud.holdHelp = true;
  const view = makePreviewView();
  hudView = view;
  hud.banner('巢穴淨化成功！', '#c8ff9a', '還剩 2 個枯萎之巢', 1e9);
  hud.banner('最後 30 秒！', '#ffd84a', '衝刺！', 1e9);
  // 前一秒讓橫幅的進場動畫跑完，之後 dt = 0，整個畫面（含 HUD 的閃爍與計時）停住，方便擺放區塊
  let last = performance.now();
  let animated = 0;
  const frame = (now: number) => {
    const real = Math.min(0.05, (now - last) / 1000);
    last = now;
    const dt = animated < 1 ? real : 0;
    animated += real;
    renderer.render(view, dt);
    hud.render(view, dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
} else {
  canvas.classList.add('hidden');
  if (screen === 'title') {
    screens.title({ name: '小春', room: null, onCreate: noop, onJoin: noop });
  } else if (screen === 'lobby') {
    screens.lobby({
      code: 'K7M2QX',
      players: PREVIEW_PLAYERS,
      selfId: PREVIEW_SELF_ID,
      hostId: PREVIEW_SELF_ID,
      isHost: true,
      onStart: noop,
      onLeave: noop,
      onCopyCode: noop,
      onCopyLink: noop,
      onPick: noop,
    });
  } else {
    screens.results({ result: makePreviewResult(), selfId: PREVIEW_SELF_ID, note: null, againLabel: '再來一場', onAgain: noop, onLeave: noop });
  }
}

/** 每個區塊目前在畫面上的矩形：HUD 由版面換算，DOM 畫面直接量區塊在畫面上的位置。 */
function measureRects(): { [id: string]: Rect } {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const rects: { [id: string]: Rect } = {};
  if (screen === 'hud') {
    for (const def of HUD_BLOCKS) rects[def.id] = hudBlockRect(def.id, size, def.id === 'minimap' && hudView ? minimapHeight(hudView.map) : undefined);
    return rects;
  }
  for (const el of document.querySelectorAll<HTMLElement>('.stage > .block[data-block]')) {
    const r = el.getBoundingClientRect();
    rects[el.dataset.block as string] = { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  return rects;
}

let reportQueued = false;
function reportRects() {
  if (reportQueued) return;
  reportQueued = true;
  requestAnimationFrame(() => {
    reportQueued = false;
    const message: RectsMessage = { type: 'bloom-preview-rects', screen, width: window.innerWidth, height: window.innerHeight, rects: measureRects() };
    window.parent.postMessage(message, location.origin);
  });
}

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.source !== window.parent || !isPreviewMessage(e.data) || e.data.type !== 'bloom-layout') return;
  setLayoutOverride(e.data.layout);
  const stage = document.querySelector<HTMLElement>('.stage');
  if (stage) layoutStage(stage, screen);
  reportRects();
});
window.addEventListener('resize', reportRects);
// 區塊的內容高度會變（例如大廳的武器面板），位置跟著變，要重新回報
const observer = new ResizeObserver(reportRects);
// 舞台自己的大小變了（切換解析度）也要重報：Screens 的排版監聽先建立、先執行，所以這裡量到的是重排之後的位置
const stageEl = document.querySelector('.stage');
if (stageEl) observer.observe(stageEl);
for (const el of document.querySelectorAll('.stage > .block')) observer.observe(el);

if (window.parent !== window) window.parent.postMessage({ type: 'bloom-preview-ready' }, location.origin);
reportRects();
