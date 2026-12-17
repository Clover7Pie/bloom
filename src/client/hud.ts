// 畫面上的 HUD：計時、淨化率、自己的狀態、隊伍、小地圖、提示橫幅、操作說明。
import { CONFIG, WEAPONS } from '../config';
import type { View } from '../net/view';
import { BLOCKED, PURIFIED } from '../sim/ground';
import { PALETTE, PLAYER_COLORS } from './art';
import { roundRect, type Renderer } from './renderer';
import layoutJson from '../ui/layout.json';
import { currentLayout, getBlockConfig, HUD_BLOCKS, MINIMAP_PAD, MINIMAP_WIDTH, resolveBlock, type LayoutFile, type Rect, type Size } from '../ui/layout';

const LAYOUT = layoutJson as LayoutFile;

/** 小地圖區塊的高度：寬度固定，高度依地圖長寬比而定。 */
export function minimapHeight(map: { width: number; height: number }): number {
  return (MINIMAP_WIDTH * map.height) / map.width + MINIMAP_PAD * 2;
}

/** HUD 區塊在畫面上的實際矩形（版面取目前生效的版面）。height 不給就用區塊的名義高度。調整頁預覽也用它找出區塊位置。 */
export function hudBlockRect(id: string, screen: Size, height?: number): Rect {
  const def = HUD_BLOCKS.find((b) => b.id === id)!;
  const base = { width: def.width, height: height ?? def.height };
  return resolveBlock(getBlockConfig(currentLayout(LAYOUT), 'hud', id), base, screen);
}

const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

interface Banner {
  text: string;
  sub?: string;
  life: number;
  max: number;
  color: string;
}

export class Hud {
  private mini: HTMLCanvasElement | null = null;
  private miniData: ImageData | null = null;
  private miniAt = -1;
  private banners: Banner[] = [];
  private elapsed = 0;
  private dryTip = 0;
  /** 讓操作說明一直顯示（調整頁預覽用，不然 9 秒後它就消失、沒辦法擺位置）。 */
  holdHelp = false;

  constructor(private r: Renderer) {}

  reset() {
    this.mini = null;
    this.banners = [];
    this.elapsed = 0;
    this.dryTip = 0;
  }

  banner(text: string, color = '#ffffff', sub?: string, life = 2.2) {
    this.banners = this.banners.filter((b) => b.text !== text);
    this.banners.push({ text, sub, life, max: life, color });
  }

  /** 想噴但沒水時呼叫，顯示補水提示。 */
  noteDry() {
    this.dryTip = 2.5;
  }

  render(view: View, dt: number) {
    this.elapsed += dt;
    const ctx = this.r.ctx;
    const W = this.r.width;
    const H = this.r.height;
    const dpr = this.r.canvas.width / W;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 受傷紅框
    if (this.r.hurtFlash > 0) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,30,30,${0.45 * this.r.hurtFlash})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    // 每個區塊都以「區塊原點＋縮放」繪製，位置與大小由版面檔經換算函式決定
    const screen = { width: W, height: H };
    this.block('timer', screen, undefined, () => this.drawTimer(view));
    this.block('coverage', screen, undefined, () => this.drawCoverage(view));
    this.block('self', screen, undefined, () => this.drawSelf(view));
    this.block('team', screen, undefined, () => this.drawTeam(view));
    this.block('minimap', screen, minimapHeight(view.map), () => this.drawMinimap(view));
    this.block('banner', screen, undefined, () => this.drawBanners(dt));
    if (this.holdHelp || this.elapsed < 9) this.block('help', screen, undefined, () => this.drawHelp());

    const self = view.players.find((p) => p.id === view.selfId);
    if (self?.downed) {
      ctx.fillStyle = 'rgba(20,10,5,0.35)';
      ctx.fillRect(0, 0, W, H);
      this.centerText(`倒地了！${Math.ceil(self.respawnTimer)} 秒後在出生點復活`, W / 2, H / 2 + 60, 26, '#ffffff');
    }
    if (this.dryTip > 0) {
      this.dryTip -= dt;
      ctx.globalAlpha = Math.min(1, this.dryTip);
      this.pill('生命水用完了！站到草地上按住 Shift 潛入補水', W / 2, H - 160, 16, '#bfe9ff');
      ctx.globalAlpha = 1;
    }
  }

  /**
   * 把一個區塊畫在版面檔決定的位置：座標原點移到區塊左上角、依畫面高度與縮放倍率等比放大縮小，
   * draw 裡面就用區塊自己的座標（0,0 到區塊原始大小）繪製。height 不給就用區塊的名義高度。
   */
  private block(id: string, screen: { width: number; height: number }, height: number | undefined, draw: () => void) {
    const def = HUD_BLOCKS.find((b) => b.id === id)!;
    const baseWidth = def.width;
    const rect = hudBlockRect(id, screen, height);
    const ctx = this.r.ctx;
    ctx.save();
    ctx.translate(rect.x, rect.y);
    ctx.scale(rect.w / baseWidth, rect.w / baseWidth);
    draw();
    ctx.restore();
  }

  /** 操作說明區塊（大小 520×35）：開局 9 秒內顯示，最後 1.5 秒淡出；調整頁預覽讓它一直顯示。 */
  private drawHelp() {
    const ctx = this.r.ctx;
    ctx.globalAlpha = this.holdHelp ? 1 : Math.min(1, (9 - this.elapsed) / 1.5);
    this.pill('WASD 移動　左鍵 攻擊　Shift 潛入草叢（補水・隱身）　E 施放大絕', 260, 23, 15);
    ctx.globalAlpha = 1;
  }

  /** 計時器區塊（原點在區塊左上角，大小 124×42）。 */
  private drawTimer(view: View) {
    const ctx = this.r.ctx;
    const t = Math.max(0, view.timeLeft);
    const mm = Math.floor(Math.ceil(t) / 60);
    const ss = Math.ceil(t) % 60;
    const rush = t <= CONFIG.finalRushSeconds;
    ctx.fillStyle = rush ? `rgba(160,30,40,${0.75 + Math.sin(this.elapsed * 8) * 0.15})` : 'rgba(30,22,14,0.72)';
    roundRect(ctx, 0, 0, 124, 42, 21);
    ctx.fill();
    this.centerText(`${mm}:${String(ss).padStart(2, '0')}`, 62, 30, 26, '#ffffff');
  }

  /** 淨化率區塊（大小 436×50）：進度條寬 420，四周留 8 的底板，星星與「過關」字樣在條下方。 */
  private drawCoverage(view: View) {
    const ctx = this.r.ctx;
    const cov = view.ground.coverage();
    const bw = 420;
    const bx = 8;
    const by = 6;
    const cx = bx + bw / 2;
    ctx.fillStyle = 'rgba(30,22,14,0.72)';
    roundRect(ctx, bx - 8, by - 6, bw + 16, 30, 15);
    ctx.fill();
    ctx.fillStyle = PALETTE.dirtDark;
    roundRect(ctx, bx, by, bw, 18, 9);
    ctx.fill();
    const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, '#4fa83a');
    grad.addColorStop(1, '#a8e86a');
    ctx.fillStyle = grad;
    roundRect(ctx, bx, by, Math.max(18, bw * cov), 18, 9);
    ctx.fill();
    CONFIG.starThresholds.forEach((th, i) => {
      const x = bx + bw * th;
      const reached = cov >= th;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, by - 2);
      ctx.lineTo(x, by + 20);
      ctx.stroke();
      this.star(x, by + 34, 8, reached ? '#ffd84a' : 'rgba(255,255,255,0.35)');
      if (i === 0) this.centerText('過關', x - 24, by + 39, 11, 'rgba(255,255,255,0.8)');
    });
    this.centerText(`淨化率 ${(cov * 100).toFixed(1)}%`, cx, by + 14, 13, '#ffffff');
  }

  /** 自己的狀態區塊（大小 300×114）：上方 30 是武器與大絕名稱的標籤，底下 84 高是狀態板。 */
  private drawSelf(view: View) {
    const self = view.players.find((p) => p.id === view.selfId);
    if (!self) return;
    const ctx = this.r.ctx;
    const weapon = WEAPONS[self.weapon];
    const x = 0;
    const y = 30;
    ctx.fillStyle = 'rgba(30,22,14,0.75)';
    roundRect(ctx, x, y, 300, 84, 16);
    ctx.fill();
    // 武器名稱與大絕名稱
    ctx.font = `bold 13px ${FONT}`;
    const label = `${weapon.name}・大絕「${weapon.ultName}」`;
    const lw = ctx.measureText(label).width + 20;
    ctx.fillStyle = 'rgba(30,22,14,0.75)';
    roundRect(ctx, x, y - 30, lw, 24, 12);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f4ead8';
    ctx.fillText(label, x + 10, y - 13);

    const bar = (label: string, frac: number, yy: number, color: string, extra?: string) => {
      ctx.font = `bold 13px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f4ead8';
      ctx.fillText(label, x + 14, yy + 11);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      roundRect(ctx, x + 70, yy, 140, 14, 7);
      ctx.fill();
      ctx.fillStyle = color;
      roundRect(ctx, x + 70, yy, Math.max(0, 140 * Math.min(1, frac)), 14, 7);
      ctx.fill();
      if (extra) {
        ctx.font = `12px ${FONT}`;
        ctx.fillStyle = '#f4ead8';
        ctx.fillText(extra, x + 70 + 4, yy + 11);
      }
    };
    bar('體力', self.hp / CONFIG.maxHp, y + 16, '#ff6b6b');
    const low = self.water < 20;
    bar('生命水', self.water / weapon.waterMax, y + 44, low && Math.sin(this.elapsed * 10) > 0 ? '#ffffff' : '#5cc8ff', self.submerged ? '潛入補水中…' : undefined);

    // 大絕
    const ux = x + 256;
    const uy = y + 42;
    const ready = self.ult >= 1;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(ux, uy, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ready ? '#c8ff9a' : '#8fd16a';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(ux, uy, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, self.ult));
    ctx.stroke();
    if (ready) {
      ctx.fillStyle = `rgba(200,255,154,${0.35 + Math.sin(this.elapsed * 6) * 0.2})`;
      ctx.beginPath();
      ctx.arc(ux, uy, 20, 0, Math.PI * 2);
      ctx.fill();
    }
    this.centerText(ready ? 'E' : `${Math.floor(self.ult * 100)}%`, ux, uy + (ready ? 8 : 5), ready ? 22 : 13, '#ffffff');
    if (ready) this.centerText(`${weapon.ultName}！`, ux, y - 12, 13, '#c8ff9a');
    else if (self.buff) this.centerText(`${weapon.ultName} ${self.buff.left.toFixed(1)} 秒`, ux, y - 12, 13, '#7fe3ff');
  }

  /** 隊友列表區塊（大小 190×138，最多 4 位，每列高 30、間距 6）。 */
  private drawTeam(view: View) {
    const ctx = this.r.ctx;
    let y = 0;
    for (const p of view.players) {
      ctx.fillStyle = 'rgba(30,22,14,0.65)';
      roundRect(ctx, 0, y, 190, 30, 15);
      ctx.fill();
      ctx.fillStyle = PLAYER_COLORS[p.color % 4];
      ctx.beginPath();
      ctx.arc(16, y + 15, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `bold 13px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(p.name + (p.id === view.selfId ? '（你）' : ''), 30, y + 19);
      const status = p.downed ? '倒地' : p.submerged ? '潛入' : '';
      if (status) {
        ctx.fillStyle = p.downed ? '#ff9a9a' : '#9fe28a';
        ctx.textAlign = 'right';
        ctx.fillText(status, 182, y + 19);
      } else {
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(136, y + 12, 44, 6);
        ctx.fillStyle = '#ff6b6b';
        ctx.fillRect(136, y + 12, 44 * (p.hp / CONFIG.maxHp), 6);
      }
      y += 36;
    }
  }

  /** 小地圖區塊（寬 202、高依地圖長寬比）：地圖本體寬 190，四周各留 6 的底板。 */
  private drawMinimap(view: View) {
    const g = view.ground;
    if (!this.mini || this.mini.width !== g.cols) {
      this.mini = document.createElement('canvas');
      this.mini.width = g.cols;
      this.mini.height = g.rows;
      this.miniData = this.mini.getContext('2d')!.createImageData(g.cols, g.rows);
      this.miniAt = -1;
    }
    if (this.elapsed - this.miniAt > 0.25) {
      this.miniAt = this.elapsed;
      const d = this.miniData!.data;
      for (let i = 0; i < g.cells.length; i++) {
        const v = g.cells[i];
        const [r, gg, b] = v === PURIFIED ? [92, 174, 69] : v === BLOCKED ? [70, 66, 60] : [120, 96, 66];
        d[i * 4] = r;
        d[i * 4 + 1] = gg;
        d[i * 4 + 2] = b;
        d[i * 4 + 3] = 255;
      }
      this.mini.getContext('2d')!.putImageData(this.miniData!, 0, 0);
    }
    const ctx = this.r.ctx;
    const mw = MINIMAP_WIDTH;
    const mh = (mw * view.map.height) / view.map.width;
    const mx = MINIMAP_PAD;
    const my = MINIMAP_PAD;
    ctx.fillStyle = 'rgba(30,22,14,0.75)';
    roundRect(ctx, mx - 6, my - 6, mw + 12, mh + 12, 10);
    ctx.fill();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.mini, mx, my, mw, mh);
    ctx.imageSmoothingEnabled = true;
    const sx = mw / view.map.width;
    for (const n of view.nests) {
      if (!n.alive) continue;
      ctx.fillStyle = PALETTE.blightGlow;
      ctx.beginPath();
      ctx.arc(mx + n.x * sx, my + n.y * sx, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const e of view.enemies) {
      ctx.fillStyle = '#4a2350';
      ctx.fillRect(mx + e.x * sx - 1.5, my + e.y * sx - 1.5, 3, 3);
    }
    for (const p of view.players) {
      ctx.fillStyle = PLAYER_COLORS[p.color % 4];
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = p.id === view.selfId ? 2 : 1;
      ctx.beginPath();
      ctx.arc(mx + p.x * sx, my + p.y * sx, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // 目前畫面範圍
    const vw = this.r.width / this.r.scale;
    const vh = this.r.height / this.r.scale;
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx + (this.r.camX - vw / 2) * sx, my + (this.r.camY - vh / 2) * sx, vw * sx, vh * sx);
  }

  /** 提示橫幅區塊（大小 800×240）：橫幅在區塊中線置中，第一行文字的基線在區塊上緣往下 44。 */
  private drawBanners(dt: number) {
    const keep: Banner[] = [];
    let y = 44;
    for (const b of this.banners) {
      b.life -= dt;
      if (b.life <= 0) continue;
      const age = b.max - b.life;
      const a = Math.min(1, age * 5, b.life * 2);
      const pop = 1 + Math.max(0, 0.25 - age) * 1.2;
      this.r.ctx.globalAlpha = a;
      this.centerText(b.text, 400, y, 40 * pop, b.color, true);
      if (b.sub) this.centerText(b.sub, 400, y + 32, 18, '#ffffff', true);
      this.r.ctx.globalAlpha = 1;
      y += b.sub ? 80 : 56;
      keep.push(b);
    }
    this.banners = keep;
  }

  private centerText(text: string, x: number, y: number, size: number, color: string, outline = false) {
    const ctx = this.r.ctx;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    if (outline) {
      ctx.lineWidth = Math.max(3, size / 7);
      ctx.strokeStyle = 'rgba(30,20,10,0.85)';
      ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  private pill(text: string, x: number, y: number, size: number, color = '#ffffff') {
    const ctx = this.r.ctx;
    ctx.font = `bold ${size}px ${FONT}`;
    const w = ctx.measureText(text).width + 32;
    ctx.fillStyle = 'rgba(30,22,14,0.75)';
    roundRect(ctx, x - w / 2, y - size - 8, w, size + 20, (size + 20) / 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y + 2);
  }

  private star(x: number, y: number, r: number, color: string) {
    const ctx = this.r.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 === 0 ? r : r * 0.45;
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
}
