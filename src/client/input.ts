// 鍵盤＋滑鼠輸入：WASD 移動、滑鼠瞄準、左鍵噴灑、Shift 潛入、E 或右鍵放大絕。
import { IDLE_INPUT, type PlayerInput } from '../sim/types';

export class InputController {
  private keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private firing = false;
  private ultQueued = false;
  enabled = false;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'shift', 'e'].includes(k)) e.preventDefault();
      if (k === 'e' && !e.repeat) this.ultQueued = true;
      this.keys.add(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.firing = false;
    });
    canvas.addEventListener('mousemove', (e) => {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (e.button === 0) this.firing = true;
      if (e.button === 2) this.ultQueued = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firing = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** 滑鼠在畫面上的位置（CSS 像素）。 */
  get pointer() {
    return { x: this.mouseX, y: this.mouseY };
  }

  /**
   * 取一格的輸入。selfScreen = 自己角色在畫面上的位置（CSS 像素），用來算瞄準角度；
   * scale = 畫面縮放（CSS 像素 / 世界像素），用來把滑鼠距離換算成世界距離。
   */
  sample(selfScreen: { x: number; y: number } | null, scale = 1): PlayerInput {
    if (!this.enabled) return { ...IDLE_INPUT };
    const k = this.keys;
    const mx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const my = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
    const aim = selfScreen ? Math.atan2(this.mouseY - selfScreen.y, this.mouseX - selfScreen.x) : 0;
    const aimDist = selfScreen ? Math.hypot(this.mouseX - selfScreen.x, this.mouseY - selfScreen.y) / scale : 0;
    const ult = this.ultQueued;
    this.ultQueued = false;
    return { seq: 0, mx, my, aim, aimDist, fire: this.firing || k.has(' '), sub: k.has('shift'), ult };
  }

  reset() {
    this.keys.clear();
    this.firing = false;
    this.ultQueued = false;
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
}
