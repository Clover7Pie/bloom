// 大廳武器面板裡的兩段示範動畫：上面主武器、下面大絕。
// 用真正的模擬（sim/demo）和繪圖器即時跑，不播放任何音效。
// 面板 DOM 不在畫面上（換了畫面、開局）就自己停止，不需要外部通知。
import { CONFIG, type WeaponId } from '../config';
import { buildView } from '../net/view';
import { createDemo, DEMO_PLAYER_ID, type Demo, type DemoKind } from '../sim/demo';
import { Renderer } from './renderer';

const TICK_SECONDS = 1 / CONFIG.tickRate;
/** 切到別的分頁再回來時，一次最多補這麼多秒，避免一口氣狂跑。 */
const MAX_FRAME_SECONDS = 0.1;
/** 面板建好之後還沒接上畫面，最多等這麼多個影格就放棄。 */
const MAX_DETACHED_FRAMES = 120;
const KINDS: DemoKind[] = ['fire', 'ult'];

interface Lane {
  kind: DemoKind;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  placeholder: HTMLElement;
  renderer: Renderer;
  demo: Demo | null;
  /** 目前畫布的寬度（CSS 像素），用來偵測面板大小改變。 */
  width: number;
  acc: number;
}

export interface DemoPanel {
  /** 換成另一把武器的示範（同一把就不動，示範繼續跑）。 */
  setWeapon(weapon: WeaponId): void;
  /** 用目前的 CONFIG／WEAPONS 重建兩段示範並從頭開始（調整頁改了數值之後用；同一把武器也會重來）。 */
  restart(): void;
  /** 立刻停止（通常不必呼叫：面板離開畫面會自己停）。 */
  dispose(): void;
}

/** 在武器面板（內含 `.weapon-demo[data-demo]` 兩格）裡開始播放示範。 */
export function mountDemoPanel(panel: HTMLElement): DemoPanel {
  const lanes: Lane[] = [];
  for (const kind of KINDS) {
    const stage = panel.querySelector<HTMLElement>(`.weapon-demo[data-demo="${kind}"] .weapon-demo-stage`);
    if (!stage) continue;
    const canvas = document.createElement('canvas');
    const placeholder = document.createElement('div');
    placeholder.className = 'weapon-demo-placeholder';
    placeholder.textContent = '示範準備中';
    stage.replaceChildren(canvas, placeholder);
    lanes.push({ kind, stage, canvas, placeholder, renderer: new Renderer(canvas, { viewport: { width: 16, height: 9, scale: 1 } }), demo: null, width: 0, acc: 0 });
  }

  let weapon: WeaponId | null = null;
  let raf = 0;
  let last = 0;
  let wasAttached = false;
  let detachedFrames = 0;
  let disposed = false;

  const dispose = () => {
    disposed = true;
    cancelAnimationFrame(raf);
    for (const lane of lanes) lane.renderer.dispose();
  };

  const load = (lane: Lane) => {
    lane.demo = weapon ? createDemo(weapon, lane.kind) : null;
    lane.acc = 0;
    lane.width = 0; // 下一個影格重新量大小、對準鏡頭
    lane.stage.classList.toggle('has-demo', lane.demo !== null);
    lane.canvas.style.display = lane.demo ? 'block' : 'none';
    lane.placeholder.style.display = lane.demo ? 'none' : 'flex';
  };

  /** 依舞台目前的寬度設定畫布大小，並讓鏡頭照著整個示範場景。 */
  const fit = (lane: Lane) => {
    const demo = lane.demo;
    const width = lane.stage.clientWidth;
    if (!demo || width <= 0 || width === lane.width) return;
    lane.width = width;
    const { width: sw, height: sh } = demo.size;
    lane.renderer.setViewport(width, Math.round((width * sh) / sw), width / sw);
    lane.renderer.setCamera({ x: sw / 2, y: sh / 2 });
    lane.canvas.style.width = '100%'; // 由 CSS 撐滿舞台（繪圖器會把它設成固定像素）
    lane.canvas.style.height = '100%';
  };

  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (panel.isConnected) {
      wasAttached = true;
    } else if (wasAttached || ++detachedFrames > MAX_DETACHED_FRAMES) {
      return dispose(); // 面板已經離開畫面（換畫面或開局）
    }
    const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
    last = now;
    if (!panel.isConnected || panel.getClientRects().length === 0) return; // 還沒接上或被隱藏：不推進

    for (const lane of lanes) {
      const demo = lane.demo;
      if (!demo) continue;
      fit(lane);
      lane.acc += dt;
      while (lane.acc >= TICK_SECONDS) {
        lane.acc -= TICK_SECONDS;
        demo.step();
      }
      lane.renderer.markCells(demo.takeChangedCells());
      lane.renderer.handleEvents(demo.drainEvents(), DEMO_PLAYER_ID);
      lane.renderer.aimWorld = demo.aimWorld; // 指向型大絕的施放距離圈與落點範圍（集滿未施放時才會畫）
      lane.renderer.render(buildView(demo.game, DEMO_PLAYER_ID), dt);
    }
  };

  last = performance.now();
  raf = requestAnimationFrame(frame);

  return {
    setWeapon(next) {
      if (next === weapon) return;
      weapon = next;
      for (const lane of lanes) load(lane);
    },
    restart() {
      for (const lane of lanes) load(lane);
    },
    dispose,
  };
}
