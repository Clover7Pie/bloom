// 世界繪製：地面、障礙物、巢穴、怪物、玩家、粒子與特效。
import { CONFIG, WEAPONS, type WeaponId } from '../config';
import type { View, ViewBalloon, ViewPlayer, ViewSummon, ViewZone } from '../net/view';
import { aimPoint, beamEnd } from '../sim/weapons';
import { PURIFIED, type Ground } from '../sim/ground';
import type { GameEvent } from '../sim/types';
import { dirtTexture, FLOWER_COLORS, grassTexture, hash01, PALETTE, PLAYER_COLORS, PLAYER_COLORS_DARK, stoneTexture } from './art';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: 'drop' | 'speck' | 'petal' | 'puff' | 'streak' | 'plus';
  spin?: number;
}

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  max: number;
  color: string;
  width: number;
}

/** 用「噴壺水滴」粒子表現攻擊的武器（有自己外觀的武器不在這裡）。 */
const SPRAY_VISUAL = (w: WeaponId) => w === 'can' || w === 'spritzer';

/** 洪流之類的長條特效。 */
interface Band {
  x: number;
  y: number;
  angle: number;
  len: number;
  width: number;
  life: number;
  max: number;
}

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  scale = 1;
  camX = 0;
  camY = 0;

  private groundCanvas: HTMLCanvasElement | null = null;
  private groundCtx: CanvasRenderingContext2D | null = null;
  private ground: Ground | null = null;
  private dirtPat: CanvasPattern | null = null;
  private grassPat: CanvasPattern | null = null;
  private stonePat: CanvasPattern | null = null;
  private dirty = new Set<number>();

  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private bands: Band[] = [];
  private shake = 0;
  private sprayAcc = new Map<string, number>();
  private lastEnemyPos = new Map<number, { x: number; y: number; dir: number }>();
  hurtFlash = 0;
  time = 0;
  private lastView: View | null = null;
  /** 滑鼠在世界座標的位置（畫指向型攻擊的預覽用）；null = 不畫。 */
  aimWorld: { x: number; y: number } | null = null;

  /** 固定的畫面大小與世界縮放；null = 跟隨視窗（正式遊戲）。 */
  private fixed: { width: number; height: number; scale: number } | null = null;
  /** 固定的鏡頭中心；null = 跟隨 selfId 的玩家。 */
  private fixedCam: { x: number; y: number } | null = null;
  private onResize = () => this.resize();

  /**
   * 預設畫滿整個視窗、跟著視窗大小改變、鏡頭跟著自己（正式遊戲）。
   * 要畫在任意大小的 canvas 上（例如大廳的武器示範），傳 viewport 與 camera 由外部指定。
   */
  constructor(
    readonly canvas: HTMLCanvasElement,
    opts: { viewport?: { width: number; height: number; scale: number }; camera?: { x: number; y: number } } = {},
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.fixed = opts.viewport ?? null;
    this.fixedCam = opts.camera ?? null;
    this.resize();
    if (!this.fixed) window.addEventListener('resize', this.onResize);
  }

  /** 改成固定的畫面大小（CSS 像素）與世界縮放（1 世界像素 = scale CSS 像素），不再跟隨視窗。 */
  setViewport(width: number, height: number, scale: number) {
    if (!this.fixed) window.removeEventListener('resize', this.onResize);
    this.fixed = { width, height, scale };
    this.resize();
  }

  /** 把鏡頭固定在世界座標 (x, y)；傳 null 則回到跟隨 selfId 的玩家。 */
  setCamera(center: { x: number; y: number } | null) {
    this.fixedCam = center;
    if (center) {
      this.camX = center.x;
      this.camY = center.y;
    }
  }

  /** 不再使用時呼叫：移除視窗監聽。 */
  dispose() {
    window.removeEventListener('resize', this.onResize);
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = this.fixed ? this.fixed.width : window.innerWidth;
    this.cssH = this.fixed ? this.fixed.height : window.innerHeight;
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    // 至少看得到 1100 x 680 的世界範圍
    this.scale = this.fixed ? this.fixed.scale : Math.min(this.cssW / 1100, this.cssH / 680);
  }

  get width() {
    return this.cssW;
  }

  get height() {
    return this.cssH;
  }

  /** 新對局開始：重建地面圖層。 */
  attach(view: View) {
    const { map, ground } = view;
    this.ground = ground;
    this.groundCanvas = document.createElement('canvas');
    this.groundCanvas.width = map.width;
    this.groundCanvas.height = map.height;
    this.groundCtx = this.groundCanvas.getContext('2d')!;
    const g = this.groundCtx;
    this.dirtPat = g.createPattern(dirtTexture(), 'repeat');
    this.grassPat = g.createPattern(grassTexture(), 'repeat');
    this.stonePat = this.ctx.createPattern(stoneTexture(), 'repeat');
    for (let i = 0; i < ground.cells.length; i++) this.drawCell(i);
    this.dirty.clear();
    this.particles = [];
    this.rings = [];
    this.bands = [];
    this.lastEnemyPos.clear();
    const self = view.players.find((p) => p.id === view.selfId);
    if (this.fixedCam) {
      this.camX = this.fixedCam.x;
      this.camY = this.fixedCam.y;
    } else if (self) {
      this.camX = self.x;
      this.camY = self.y;
    }
  }

  markCells(cells: number[]) {
    const g = this.ground;
    if (!g) return;
    for (const i of cells) {
      const c = i % g.cols;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          const j = i + dr * g.cols + dc;
          if (cc < 0 || cc >= g.cols || j < 0 || j >= g.cells.length) continue;
          this.dirty.add(j);
        }
      }
    }
  }

  private drawCell(i: number) {
    const g = this.ground!;
    const ctx = this.groundCtx!;
    const s = g.cellSize;
    const c = i % g.cols;
    const r = (i - c) / g.cols;
    const x = c * s;
    const y = r * s;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, s, s);
    ctx.clip();
    ctx.fillStyle = this.dirtPat!;
    ctx.fillRect(x, y, s, s);
    // 先畫深色邊，再畫草地，讓淨化地有圓潤的輪廓
    const blobs: [number, number][] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc;
        const rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
        if (g.cells[rr * g.cols + cc] === PURIFIED) blobs.push([(cc + 0.5) * s, (rr + 0.5) * s]);
      }
    }
    if (blobs.length) {
      ctx.fillStyle = PALETTE.grassDark;
      ctx.beginPath();
      for (const [bx, by] of blobs) {
        ctx.moveTo(bx + s * 0.88, by);
        ctx.arc(bx, by, s * 0.88, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.fillStyle = this.grassPat!;
      ctx.beginPath();
      for (const [bx, by] of blobs) {
        ctx.moveTo(bx + s * 0.76, by);
        ctx.arc(bx, by, s * 0.76, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    if (g.cells[i] === PURIFIED) {
      const h = hash01(i);
      if (h < 0.16) {
        // 小花
        const fx = x + 4 + hash01(i * 7) * (s - 8);
        const fy = y + 4 + hash01(i * 13) * (s - 8);
        ctx.fillStyle = FLOWER_COLORS[Math.floor(hash01(i * 3) * FLOWER_COLORS.length)];
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(fx + Math.cos(a) * 2.2, fy + Math.sin(a) * 2.2, 1.7, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#ffcf3a';
        ctx.beginPath();
        ctx.arc(fx, fy, 1.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (h < 0.4) {
        // 草叢
        ctx.strokeStyle = PALETTE.grassLight;
        ctx.lineWidth = 1.3;
        const bx = x + 3 + hash01(i * 5) * (s - 6);
        const by = y + s - 3;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - 2, by - 6);
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + 1, by - 7);
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + 3, by - 5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 把遊戲事件轉成特效。selfId 用來決定是否閃紅。 */
  handleEvents(events: GameEvent[], selfId: string) {
    for (const e of events) {
      switch (e.type) {
        case 'ult':
          this.ultEffect(e.weapon, e.x, e.y, e.angle);
          break;
        case 'shot':
          this.shotEffect(e.weapon, e.x, e.y, e.a);
          break;
        case 'splash':
          this.rings.push({ x: e.x, y: e.y, r0: 8, r1: e.r, life: 0.35, max: 0.35, color: '#bfe9ff', width: 7 });
          this.burst(e.x, e.y, 12, 'speck', 180, PALETTE.water);
          this.burst(e.x, e.y, 6, 'speck', 120, PALETTE.grassLight);
          this.shake = Math.max(this.shake, 2);
          break;
        case 'nestDestroyed':
          this.rings.push({ x: e.x, y: e.y, r0: 30, r1: CONFIG.nestBurstRadius, life: 0.8, max: 0.8, color: '#e8ffb0', width: 18 });
          this.burst(e.x, e.y, 70, 'petal', 320);
          this.burst(e.x, e.y, 24, 'puff', 120, PALETTE.blight);
          this.shake = Math.max(this.shake, 16);
          break;
        case 'enemyKilled':
          this.burst(e.x, e.y, 14, 'puff', 110, PALETTE.blight);
          this.burst(e.x, e.y, 10, 'speck', 140, PALETTE.grassLight);
          break;
        case 'enemyHit':
          this.burst(e.x, e.y, 3, 'speck', 90, '#ffffff');
          break;
        case 'dashNest':
          this.rings.push({ x: e.x, y: e.y, r0: 20, r1: CONFIG.nestRadius * 2.4, life: 0.5, max: 0.5, color: '#ffe0a0', width: 14 });
          this.burst(e.x, e.y, 30, 'speck', 300, '#8a6438');
          this.burst(e.x, e.y, 16, 'puff', 140, PALETTE.blight);
          this.shake = Math.max(this.shake, 14);
          break;
        case 'sporeBlown':
          this.burst(e.x, e.y, 8, 'puff', 140, '#b98ad0');
          this.burst(e.x, e.y, 6, 'speck', 180, '#ffffff');
          break;
        case 'vines':
          // 藤蔓從地面竄出：一圈綠色的環往內收，加上噴出的葉子
          this.rings.push({ x: e.x, y: e.y, r0: e.r, r1: e.r * 0.6, life: 0.7, max: 0.7, color: '#5a9a3a', width: 12 });
          this.rings.push({ x: e.x, y: e.y, r0: 20, r1: e.r, life: 0.5, max: 0.5, color: '#c8ff9a', width: 5 });
          for (let k = 0; k < 18; k++) {
            const a = Math.random() * Math.PI * 2;
            const d = e.r * Math.sqrt(Math.random());
            this.burst(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, 2, 'petal', 90, PALETTE.grassLight);
          }
          this.shake = Math.max(this.shake, 7);
          break;
        case 'summonGone':
          if (e.killed) {
            // 向日葵被打死：花瓣散落一地＋枯萎的煙
            this.burst(e.x, e.y, 26, 'petal', 200, '#ffd23f');
            this.burst(e.x, e.y, 12, 'puff', 110, PALETTE.blight);
            this.rings.push({ x: e.x, y: e.y, r0: 10, r1: 50, life: 0.45, max: 0.45, color: '#ffd23f', width: 6 });
            this.shake = Math.max(this.shake, 5);
          } else {
            // 時間到：花瓣輕輕飄散
            this.burst(e.x, e.y, 14, 'petal', 90, '#ffe27a');
          }
          break;
        case 'healed':
          // 露珠補給：隊友身上冒出綠色的小十字和水光
          this.rings.push({ x: e.x, y: e.y, r0: 6, r1: 34, life: 0.4, max: 0.4, color: '#a8ffb8', width: 5 });
          this.burst(e.x, e.y, 8, 'plus', 70, '#7dff9a');
          break;
        case 'blessed':
          // 甘霖：每個人頭上落下金色光圈
          this.rings.push({ x: e.x, y: e.y, r0: 50, r1: 12, life: 0.7, max: 0.7, color: '#fff1a8', width: 8 });
          this.rings.push({ x: e.x, y: e.y, r0: 8, r1: 46, life: 0.55, max: 0.55, color: '#a8ffb8', width: 5 });
          this.burst(e.x, e.y, 14, 'plus', 110, '#bfffcb');
          this.burst(e.x, e.y, 10, 'speck', 140, '#fff1a8');
          break;
        case 'sporeLand':
          this.rings.push({ x: e.x, y: e.y, r0: 6, r1: CONFIG.sporeWitherRadius, life: 0.35, max: 0.35, color: PALETTE.blightGlow, width: 5 });
          this.burst(e.x, e.y, 10, 'puff', 90, '#6b3577');
          break;
        case 'playerDown':
          this.burst(e.x, e.y, 18, 'puff', 120, '#d9d2c5');
          if (e.id === selfId) this.shake = Math.max(this.shake, 12);
          break;
        case 'playerHurt':
          if (e.id === selfId) {
            this.hurtFlash = 1;
            this.shake = Math.max(this.shake, 5);
          }
          break;
        case 'enemySpawn':
          this.rings.push({ x: e.x, y: e.y, r0: 30, r1: 6, life: 0.4, max: 0.4, color: PALETTE.blightGlow, width: 4 });
          break;
        default:
          break;
      }
    }
  }

  private ultEffect(weapon: WeaponId, x: number, y: number, angle: number) {
    switch (weapon) {
      case 'jet':
        this.rings.push({ x, y, r0: 10, r1: 90, life: 0.45, max: 0.45, color: '#7fe3ff', width: 10 });
        this.rings.push({ x, y, r0: 90, r1: 20, life: 0.35, max: 0.35, color: '#ffffff', width: 4 });
        this.burst(x, y, 24, 'speck', 220, '#bff3ff');
        this.shake = Math.max(this.shake, 6);
        break;
      case 'hose': {
        const u = WEAPONS.hose.ult;
        this.bands.push({ x, y, angle, len: u.length, width: u.width, life: 0.9, max: 0.9 });
        for (let k = 0; k < 40; k++) {
          const t = Math.random() * u.length;
          const side = (Math.random() - 0.5) * u.width;
          const px = x + Math.cos(angle) * t - Math.sin(angle) * side;
          const py = y + Math.sin(angle) * t + Math.cos(angle) * side;
          const v = 120 + Math.random() * 160;
          const s = side >= 0 ? 1 : -1;
          this.particles.push({ x: px, y: py, vx: -Math.sin(angle) * v * s, vy: Math.cos(angle) * v * s, life: 0.5, max: 0.5, size: 3, color: Math.random() < 0.5 ? PALETTE.water : PALETTE.grassLight, kind: 'speck' });
        }
        this.shake = Math.max(this.shake, 8);
        break;
      }
      case 'drill':
        // 深根穿刺：起跑時腳下炸開泥土
        this.rings.push({ x, y, r0: 8, r1: 50, life: 0.3, max: 0.3, color: '#d9b77a', width: 8 });
        this.burst(x, y, 16, 'speck', 220, '#8a6438');
        this.shake = Math.max(this.shake, 5);
        break;
      case 'blower':
        // 藤蔓牢籠：施放時身邊捲起一陣風（藤蔓本身由 vines 事件畫）
        this.burst(x, y, 14, 'speck', 200, '#e4f4ff');
        this.burst(x, y, 8, 'petal', 160, PALETTE.grassLight);
        break;
      case 'mister':
        // 晨霧：噴頭噴出一大團霧（霧本身由場地效果畫）
        this.burst(x, y, 18, 'puff', 140, 'rgba(230,244,255,0.8)');
        this.rings.push({ x, y, r0: 10, r1: 60, life: 0.4, max: 0.4, color: '#e4f4ff', width: 6 });
        break;
      case 'seeder':
        // 花海疾走：一圈花瓣往外炸開
        this.rings.push({ x, y, r0: 10, r1: WEAPONS.seeder.ult.radius, life: 0.5, max: 0.5, color: '#ffe27a', width: 10 });
        this.burst(x, y, 36, 'petal', 240);
        this.shake = Math.max(this.shake, 6);
        break;
      case 'spritzer':
        // 向日葵哨兵：施放者身上冒出一點花瓣（向日葵本身由召喚物畫）
        this.burst(x, y, 10, 'petal', 140, '#ffd23f');
        break;
      case 'dew':
        // 甘霖：施放者身上往外擴散一圈柔光（每個人身上的光圈由 blessed 事件畫）
        this.rings.push({ x, y, r0: 10, r1: 120, life: 0.6, max: 0.6, color: '#fff1a8', width: 10 });
        this.burst(x, y, 24, 'speck', 200, '#bfe9ff');
        this.shake = Math.max(this.shake, 4);
        break;
      case 'balloon':
        this.rings.push({ x, y, r0: 10, r1: 70, life: 0.4, max: 0.4, color: '#bfe9ff', width: 8 });
        this.burst(x, y, 16, 'puff', 90, '#d8ecf5');
        this.shake = Math.max(this.shake, 4);
        break;
      case 'can':
        // 生命綻放
        this.rings.push({ x, y, r0: 20, r1: CONFIG.ultRadius, life: 0.6, max: 0.6, color: '#c8ff9a', width: 14 });
        this.rings.push({ x, y, r0: 10, r1: CONFIG.ultRadius * 0.7, life: 0.45, max: 0.45, color: '#ffffff', width: 6 });
        this.burst(x, y, 46, 'petal', 260);
        this.shake = Math.max(this.shake, 10);
        break;
      default: {
        const missing: never = weapon; // 每把武器都要有自己的大絕特效
        void missing;
      }
    }
  }

  private shotEffect(weapon: WeaponId, x: number, y: number, a: number) {
    const mx = x + Math.cos(a) * (CONFIG.playerRadius + 14);
    const my = y + Math.sin(a) * (CONFIG.playerRadius + 14);
    switch (weapon) {
      case 'balloon':
        this.burst(mx, my, 5, 'puff', 60, '#e9f6ff');
        break;
      case 'dew':
        this.burst(mx, my, 3, 'speck', 50, '#d8f4ff');
        break;
      case 'jet': {
        // 高壓水彈：一道很快的水線，畫到被石牆或巢穴擋住的地方
        const f = WEAPONS.jet.fire;
        const v = this.lastView;
        const end = v ? beamEnd(v.ground, v.nests, mx, my, a, f.range) : { x: mx + Math.cos(a) * f.range, y: my + Math.sin(a) * f.range };
        const life = Math.max(0.03, Math.hypot(end.x - mx, end.y - my) / f.speed);
        this.particles.push({ x: mx, y: my, vx: Math.cos(a) * f.speed, vy: Math.sin(a) * f.speed, life, max: life, size: 3, color: '#e4f6ff', kind: 'streak' });
        this.burst(mx, my, 3, 'speck', 80, '#ffffff');
        break;
      }
      default:
        break;
    }
  }

  private burst(x: number, y: number, n: number, kind: Particle['kind'], speed: number, color?: string) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      const life = kind === 'petal' ? 0.7 + Math.random() * 0.6 : 0.35 + Math.random() * 0.35;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life,
        max: life,
        size: kind === 'puff' ? 6 + Math.random() * 6 : kind === 'petal' || kind === 'plus' ? 3 + Math.random() * 2 : 2,
        color: color ?? FLOWER_COLORS[Math.floor(Math.random() * FLOWER_COLORS.length)],
        kind,
        spin: Math.random() * Math.PI * 2,
      });
    }
  }

  /** 畫面座標（CSS 像素）→ 世界座標。 */
  toWorld(x: number, y: number) {
    return { x: (x - this.cssW / 2) / this.scale + this.camX, y: (y - this.cssH / 2) / this.scale + this.camY };
  }

  /** 世界座標 → 畫面座標（CSS 像素）。 */
  toScreen(x: number, y: number) {
    return { x: (x - this.camX) * this.scale + this.cssW / 2, y: (y - this.camY) * this.scale + this.cssH / 2 };
  }

  render(view: View, dt: number) {
    this.time += dt;
    this.lastView = view;
    const ctx = this.ctx;
    const g = view.ground;
    if (g !== this.ground) this.attach(view);
    for (const i of this.dirty) this.drawCell(i);
    this.dirty.clear();

    // 攝影機：固定在指定位置，或跟著自己
    const self = view.players.find((p) => p.id === view.selfId);
    if (this.fixedCam) {
      this.camX = this.fixedCam.x;
      this.camY = this.fixedCam.y;
    } else if (self) {
      const k = 1 - Math.exp(-dt * 10);
      this.camX += (self.x - this.camX) * k;
      this.camY += (self.y - this.camY) * k;
    }
    const halfW = this.cssW / 2 / this.scale;
    const halfH = this.cssH / 2 / this.scale;
    const clampAxis = (v: number, half: number, size: number) => (size <= half * 2 ? size / 2 : Math.max(half, Math.min(size - half, v)));
    this.camX = clampAxis(this.camX, halfW, view.map.width);
    this.camY = clampAxis(this.camY, halfH, view.map.height);

    this.shake = Math.max(0, this.shake - dt * 40);
    const sx = (Math.random() - 0.5) * this.shake;
    const sy = (Math.random() - 0.5) * this.shake;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#2d2418';
    ctx.fillRect(0, 0, this.cssW, this.cssH);
    const z = this.scale * this.dpr;
    ctx.setTransform(z, 0, 0, z, (this.cssW / 2 - this.camX * this.scale + sx) * this.dpr, (this.cssH / 2 - this.camY * this.scale + sy) * this.dpr);

    ctx.drawImage(this.groundCanvas!, 0, 0);
    this.drawObstacles(view);
    for (const z of view.zones) this.drawZone(z, dt);
    for (const n of view.nests) {
      this.drawNest(n.x, n.y, n.hp / n.maxHp, n.alive);
      if (n.noSpawn) this.drawVines(n.x, n.y, CONFIG.nestRadius + 4, n.id);
      if (n.stalled) this.drawStalled(n.x, n.y, n.id);
    }
    for (const sm of view.summons) {
      const owner = view.players.find((q) => q.id === sm.owner);
      this.drawSunflower(sm, owner ? PLAYER_COLORS[owner.color % 4] : '#d9d2c5');
    }
    for (const sp of view.spores) this.drawSpore(sp.x, sp.y);
    for (const e of view.enemies) {
      if (e.kind === 'bug') this.drawBug(e.id, e.x, e.y, e.hp / CONFIG.bugHp);
      else this.drawSpitter(e.x, e.y, e.hp / CONFIG.spitterHp, e.id);
      const er = e.kind === 'bug' ? CONFIG.bugRadius : CONFIG.spitterRadius;
      if (e.slow > 0) this.drawSlowed(e.x, e.y, er, e.id);
      if (e.vulnerable) this.drawVulnerable(e.x, e.y, er);
      if (e.rooted) this.drawVines(e.x, e.y, er + 2, e.id);
    }
    this.drawBands(dt);
    for (const p of view.players) this.drawBeam(p, view);
    this.emitSpray(view.players, dt);
    this.emitSummonSpray(view, dt);
    this.updateParticles(dt, 'drop');
    const ordered = [...view.players].sort((a, b) => a.y - b.y);
    for (const p of ordered) this.drawPlayer(p, p.id === view.selfId);
    for (const b of view.balloons) this.drawBalloon(b);
    for (const b of view.bubbles) this.drawBubble(b.x, b.y, b.id);
    this.updateParticles(dt, 'other');
    if (self) this.drawAimPreview(self);
    this.drawRings(dt);

    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    this.lastEnemyPos.forEach((_v, id) => {
      if (!view.enemies.some((e) => e.id === id)) this.lastEnemyPos.delete(id);
    });
  }

  private drawObstacles(view: View) {
    const ctx = this.ctx;
    for (const o of view.map.obstacles) {
      if (o.kind === 'wall') {
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(o.x + 4, o.y + 6, o.w, o.h);
        ctx.fillStyle = this.stonePat!;
        ctx.fillRect(o.x, o.y, o.w, o.h);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(o.x, o.y, o.w, 4);
        ctx.strokeStyle = PALETTE.stoneDark;
        ctx.lineWidth = 2;
        ctx.strokeRect(o.x + 1, o.y + 1, o.w - 2, o.h - 2);
      } else {
        const cx = o.x + o.w / 2;
        const cy = o.y + o.h / 2;
        const r = o.w / 2;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.ellipse(cx + 4, cy + 7, r, r * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = PALETTE.stoneDark;
        this.blobPath(cx, cy, r + 2, o.x * 7 + o.y);
        ctx.fill();
        ctx.fillStyle = PALETTE.stone;
        this.blobPath(cx, cy - 2, r - 1, o.x * 7 + o.y);
        ctx.fill();
        ctx.fillStyle = PALETTE.stoneLight;
        ctx.beginPath();
        ctx.ellipse(cx - r * 0.3, cy - r * 0.4, r * 0.35, r * 0.2, -0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private blobPath(cx: number, cy: number, r: number, seed: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r * (0.88 + hash01(seed + (k % n)) * 0.18);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  private drawNest(x: number, y: number, frac: number, alive: boolean) {
    const ctx = this.ctx;
    const R = CONFIG.nestRadius;
    if (!alive) {
      // 被淨化後：枯樹樁上長出新芽
      ctx.fillStyle = '#7a5a3a';
      ctx.beginPath();
      ctx.ellipse(x, y + 6, 22, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9c7a52';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 18, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.grassDark;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 2, y - 14, x - 2, y - 22);
      ctx.stroke();
      ctx.fillStyle = PALETTE.grassLight;
      ctx.beginPath();
      ctx.ellipse(x - 8, y - 18, 7, 4, -0.5, 0, Math.PI * 2);
      ctx.ellipse(x + 6, y - 22, 7, 4, 0.5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const pulse = 1 + Math.sin(this.time * 3) * 0.04;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x + 5, y + 10, R * 1.1, R * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    // 尖刺外殼
    ctx.fillStyle = PALETTE.blightDark;
    ctx.beginPath();
    const spikes = 14;
    for (let k = 0; k <= spikes * 2; k++) {
      const a = (k / (spikes * 2)) * Math.PI * 2 + this.time * 0.15;
      const rr = (k % 2 === 0 ? R * 1.22 : R * 0.86) * pulse;
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = PALETTE.blight;
    ctx.beginPath();
    ctx.arc(x, y, R * 0.86 * pulse, 0, Math.PI * 2);
    ctx.fill();
    // 發光核心
    const glow = ctx.createRadialGradient(x, y - 4, 2, x, y, R * 0.7);
    glow.addColorStop(0, '#ffb3f5');
    glow.addColorStop(0.35, PALETTE.blightGlow);
    glow.addColorStop(1, 'rgba(120,30,140,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, R * 0.7 * (1 + Math.sin(this.time * 5) * 0.08), 0, Math.PI * 2);
    ctx.fill();
    this.hpBar(x, y - R * 1.35, 80, frac, '#e05ad8');
  }

  private hpBar(x: number, y: number, w: number, frac: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    roundRect(ctx, x - w / 2 - 2, y - 3, w + 4, 8, 4);
    ctx.fill();
    ctx.fillStyle = color;
    roundRect(ctx, x - w / 2, y - 1, Math.max(0, w * Math.min(1, frac)), 4, 2);
    ctx.fill();
  }

  private drawBug(id: number, x: number, y: number, frac: number) {
    const ctx = this.ctx;
    const prev = this.lastEnemyPos.get(id);
    let dir = prev?.dir ?? Math.PI / 2;
    if (prev && Math.hypot(x - prev.x, y - prev.y) > 0.3) dir = Math.atan2(y - prev.y, x - prev.x);
    this.lastEnemyPos.set(id, { x, y, dir });
    const r = CONFIG.bugRadius;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 6, r * 1.3, r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(dir);
    const wig = Math.sin(this.time * 18 + id) * 3;
    ctx.strokeStyle = PALETTE.blightDark;
    ctx.lineWidth = 2;
    for (const side of [-1, 1]) {
      for (let k = -1; k <= 1; k++) {
        ctx.beginPath();
        ctx.moveTo(k * 6, 0);
        ctx.lineTo(k * 6 + (k === 0 ? wig : -wig) * side, side * (r + 4));
        ctx.stroke();
      }
    }
    for (let k = 2; k >= 0; k--) {
      ctx.fillStyle = k === 0 ? PALETTE.blight : k === 1 ? '#3d1c44' : PALETTE.blightDark;
      ctx.beginPath();
      ctx.arc(-k * 9 + 4, 0, r - k * 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ff7ce0';
    ctx.beginPath();
    ctx.arc(10, -4, 2.6, 0, Math.PI * 2);
    ctx.arc(10, 4, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (frac < 1) this.hpBar(x, y - r - 12, 30, frac, '#e05ad8');
  }

  private drawSpitter(x: number, y: number, frac: number, id: number) {
    const ctx = this.ctx;
    const r = CONFIG.spitterRadius;
    const pulse = 1 + Math.sin(this.time * 4 + id) * 0.07;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(x + 3, y + 8, r * 1.2, r * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3a5a2a';
    for (const a of [-2.4, -0.7, 0.9, 2.5]) {
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * r, y + 6 + Math.sin(a) * r * 0.5, 9, 4, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = PALETTE.blight;
    ctx.beginPath();
    ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7a3a88';
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.arc(x + Math.cos(k * 1.7 + id) * r * 0.55, y + Math.sin(k * 1.7 + id) * r * 0.55, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = PALETTE.blightDark;
    ctx.beginPath();
    ctx.arc(x, y - 3, r * 0.42 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.blightGlow;
    ctx.beginPath();
    ctx.arc(x, y - 3, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    if (frac < 1) this.hpBar(x, y - r - 12, 32, frac, '#e05ad8');
  }

  /** 停擺中的巢穴：蓋上一層灰，插著鑽根機留下的木根，核心不再發光。 */
  private drawStalled(x: number, y: number, seed: number) {
    const ctx = this.ctx;
    const R = CONFIG.nestRadius;
    ctx.fillStyle = 'rgba(60,55,50,0.45)';
    ctx.beginPath();
    ctx.arc(x, y, R * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#8a6438';
    ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a = hash01(seed * 3 + k) * Math.PI * 2;
      ctx.lineWidth = 6 - k;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * R * 1.2, y + Math.sin(a) * R * 1.2);
      ctx.lineTo(x + Math.cos(a) * R * 0.2, y + Math.sin(a) * R * 0.2);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = 'bold 13px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('z', x + 18, y - R - 4 - Math.sin(this.time * 2) * 4);
    ctx.fillText('z', x + 28, y - R - 16 - Math.sin(this.time * 2 + 1) * 4);
  }

  /** 藤蔓纏繞：幾條綠色的藤蔓繞著身體，上面長著葉子。 */
  private drawVines(x: number, y: number, r: number, seed: number) {
    const ctx = this.ctx;
    ctx.lineCap = 'round';
    for (let k = 0; k < 4; k++) {
      const a0 = hash01(seed * 5 + k) * Math.PI * 2;
      const sway = Math.sin(this.time * 2 + k) * 0.08;
      ctx.strokeStyle = k % 2 ? '#3f7a2e' : '#5a9a3a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, r + 2, (r + 2) * 0.55, a0 * 0.3 + sway, a0, a0 + Math.PI * 1.3);
      ctx.stroke();
      const la = a0 + Math.PI * 1.3;
      ctx.fillStyle = PALETTE.grassLight;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(la) * (r + 2), y + 2 + Math.sin(la) * (r + 2) * 0.55, 4, 2.2, la, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineCap = 'butt';
  }

  /** 易傷中的怪物：一圈閃爍的紅色外框。 */
  private drawVulnerable(x: number, y: number, r: number) {
    const ctx = this.ctx;
    ctx.globalAlpha = 0.55 + Math.sin(this.time * 10) * 0.25;
    ctx.strokeStyle = '#ff5a5a';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(x, y, r + 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /** 減速中的怪物：身上罩著一層水氣，幾顆小水珠慢慢繞著轉。 */
  private drawSlowed(x: number, y: number, r: number, id: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(170,220,255,0.28)';
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(220,242,255,0.9)';
    for (let k = 0; k < 3; k++) {
      const a = this.time * 1.2 + id + (k / 3) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * (r + 6), y + Math.sin(a) * (r + 6) * 0.6 - 4, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawSpore(x: number, y: number) {
    const ctx = this.ctx;
    const hop = 10 + Math.sin(this.time * 12 + x * 0.05) * 3;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(x, y + 4, 6, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    const glow = ctx.createRadialGradient(x, y - hop, 1, x, y - hop, 11);
    glow.addColorStop(0, '#ffd2fa');
    glow.addColorStop(0.4, PALETTE.blightGlow);
    glow.addColorStop(1, 'rgba(180,60,200,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y - hop, 11, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawPlayer(p: ViewPlayer, isSelf: boolean) {
    const ctx = this.ctx;
    const r = CONFIG.playerRadius;
    const col = PLAYER_COLORS[p.color % 4];
    const dark = PLAYER_COLORS_DARK[p.color % 4];

    if (p.submerged) {
      // 潛入草叢：只看得到草在晃
      const t = this.time * 9;
      ctx.globalAlpha = isSelf ? 0.85 : 0.5;
      ctx.strokeStyle = PALETTE.grassLight;
      ctx.lineWidth = 2.2;
      for (let k = -2; k <= 2; k++) {
        const sway = Math.sin(t + k) * 3;
        ctx.beginPath();
        ctx.moveTo(p.x + k * 5, p.y + 6);
        ctx.lineTo(p.x + k * 5 + sway, p.y - 8 - Math.abs(k) * -2);
        ctx.stroke();
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 4, r * 1.1, r * 0.55, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!isSelf) this.nameTag(p, col, -14);
      return;
    }

    ctx.globalAlpha = p.downed ? 0.45 : 1;
    if (p.dashing) {
      // 衝刺：身後一串殘影與飛濺的泥土
      for (let k = 1; k <= 3; k++) {
        ctx.globalAlpha = 0.25 / k;
        ctx.fillStyle = PLAYER_COLORS[p.color % 4];
        ctx.beginPath();
        ctx.arc(p.x - Math.cos(p.aim) * k * 14, p.y - Math.sin(p.aim) * k * 14, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = p.downed ? 0.45 : 1;
      if (Math.random() < 0.8) this.burst(p.x, p.y, 2, 'speck', 120, Math.random() < 0.5 ? '#8a6438' : PALETTE.grassLight);
    }
    if (p.invulnerable) {
      // 無敵：一圈閃亮的金色外光
      ctx.strokeStyle = `rgba(255,230,140,${0.55 + Math.sin(this.time * 16) * 0.3})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (p.buff?.kind === 'torrent') {
      // 激流穿透：身上一圈脈動的水光
      const pulse = 1 + Math.sin(this.time * 14) * 0.12;
      ctx.strokeStyle = 'rgba(127,227,255,0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (r + 9) * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(127,227,255,0.18)';
      ctx.fill();
    }
    if (p.buff?.kind === 'sprint') {
      // 花海疾走：腳下一圈旋轉的花瓣
      ctx.fillStyle = 'rgba(255,226,122,0.22)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 12, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 6; k++) {
        const a = this.time * 5 + (k / 6) * Math.PI * 2;
        ctx.fillStyle = FLOWER_COLORS[k % FLOWER_COLORS.length];
        ctx.beginPath();
        ctx.ellipse(p.x + Math.cos(a) * (r + 9), p.y + Math.sin(a) * (r + 9), 4, 2.2, a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 影子
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(p.x + 3, p.y + 8, r * 1.05, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();

    const ax = Math.cos(p.aim);
    const ay = Math.sin(p.aim);
    this.drawWeapon(p, r);

    // 身體
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    // 眼睛看向瞄準方向
    const ex = ax * 4;
    const ey = ay * 3 + 2;
    ctx.fillStyle = PALETTE.ink;
    if (p.downed) {
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.6;
      for (const side of [-1, 1]) {
        const cx = p.x + side * 5;
        const cy = p.y + 2;
        ctx.beginPath();
        ctx.moveTo(cx - 2, cy - 2);
        ctx.lineTo(cx + 2, cy + 2);
        ctx.moveTo(cx + 2, cy - 2);
        ctx.lineTo(cx - 2, cy + 2);
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.arc(p.x - 5 + ex, p.y + ey, 2.2, 0, Math.PI * 2);
      ctx.arc(p.x + 5 + ex, p.y + ey, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // 草帽
    ctx.fillStyle = '#e9c77b';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - 8, r + 5, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b8924a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#f3d590';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - 12, r - 4, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.fillRect(p.x - (r - 4), p.y - 11, (r - 4) * 2, 3);
    ctx.globalAlpha = 1;

    if (p.downed) {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 14px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.ceil(p.respawnTimer)}`, p.x, p.y - 26);
    }
    if (!isSelf) {
      this.nameTag(p, col, -30);
      if (p.hp < CONFIG.maxHp && !p.downed) this.hpBar(p.x, p.y + r + 10, 30, p.hp / CONFIG.maxHp, '#ff6b6b');
    }
  }

  /** 角色手上的武器外形。 */
  private drawWeapon(p: ViewPlayer, r: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(p.x + Math.cos(p.aim) * (r - 2), p.y + Math.sin(p.aim) * (r - 2));
    ctx.rotate(p.aim);
    switch (p.weapon) {
      case 'drill': {
        // 鑽根機：深綠色握把＋灰色的螺旋鑽頭
        ctx.fillStyle = '#3d6b3a';
        roundRect(ctx, -6, -6, 12, 12, 3);
        ctx.fill();
        ctx.fillStyle = '#9aa3aa';
        ctx.beginPath();
        ctx.moveTo(5, -6);
        ctx.lineTo(24, 0);
        ctx.lineTo(5, 6);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#5b6268';
        ctx.lineWidth = 1.5;
        const spin = (this.time * (p.spraying ? 30 : 4)) % 6;
        for (let k = 0; k < 3; k++) {
          const t = 6 + k * 6 + spin;
          if (t > 22) continue;
          const h = 6 * (1 - (t - 5) / 19);
          ctx.beginPath();
          ctx.moveTo(t, -h);
          ctx.lineTo(t + 3, h);
          ctx.stroke();
        }
        break;
      }
      case 'blower': {
        // 吹葉機：橘色機身＋長長的吹管
        ctx.fillStyle = '#e8862a';
        roundRect(ctx, -6, -7, 14, 14, 4);
        ctx.fill();
        ctx.strokeStyle = '#a65a14';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#5b5f63';
        roundRect(ctx, 7, -3.5, 20, 7, 2);
        ctx.fill();
        ctx.fillStyle = '#3b3f43';
        ctx.fillRect(25, -4.5, 3, 9);
        break;
      }
      case 'mister': {
        // 霧化噴頭：藍色小瓶身＋往外張開的扇形噴頭
        ctx.fillStyle = '#5a9fd6';
        roundRect(ctx, -5, -5, 12, 10, 3);
        ctx.fill();
        ctx.strokeStyle = '#2f6a9a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#c9ced3';
        ctx.fillRect(7, -1.5, 6, 3);
        ctx.fillStyle = '#e4e8ec';
        ctx.beginPath();
        ctx.moveTo(12, -2);
        ctx.lineTo(20, -8);
        ctx.lineTo(21, 8);
        ctx.lineTo(12, 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#8b939a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        break;
      }
      case 'seeder': {
        // 播種推車：木頭車斗裝滿種子，前面一個輪子
        ctx.fillStyle = '#3b2a1a';
        ctx.beginPath();
        ctx.arc(16, 0, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9c9c9c';
        ctx.beginPath();
        ctx.arc(16, 0, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#a8743a';
        roundRect(ctx, -4, -8, 18, 16, 3);
        ctx.fill();
        ctx.strokeStyle = '#6e4a22';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#e9c77b';
        for (const [sx, sy] of [
          [1, -3],
          [6, 2],
          [9, -4],
          [3, 4],
        ]) {
          ctx.beginPath();
          ctx.ellipse(sx, sy, 2, 1.3, sx, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'jet': {
        // 高壓水槍：黃色槍身＋長長的灰色槍管
        ctx.fillStyle = '#f2c230';
        roundRect(ctx, -6, -6, 14, 12, 3);
        ctx.fill();
        ctx.strokeStyle = '#a8801a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#8b939a';
        roundRect(ctx, 7, -2.5, 18, 5, 2);
        ctx.fill();
        ctx.fillStyle = '#3b4248';
        ctx.fillRect(23, -3, 3, 6);
        break;
      }
      case 'hose': {
        // 水管：捲起來的綠色管子＋黃銅噴嘴
        ctx.strokeStyle = '#3f8f3a';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(-2, 4, 6, 0.4, Math.PI * 1.9);
        ctx.stroke();
        ctx.strokeStyle = '#4fae46';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(2, 2);
        ctx.lineTo(12, 0);
        ctx.stroke();
        ctx.fillStyle = '#d9a63a';
        roundRect(ctx, 11, -3.5, 9, 7, 2);
        ctx.fill();
        ctx.strokeStyle = '#9c7420';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        break;
      }
      case 'spritzer': {
        // 連發噴瓶：粉紅色的扳機噴瓶，瓶身＋往前的噴頭
        ctx.fillStyle = '#ff8fb8';
        roundRect(ctx, -6, -6, 12, 12, 3);
        ctx.fill();
        ctx.strokeStyle = '#c0507c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#f4f4f4';
        roundRect(ctx, 4, -4, 10, 6, 2);
        ctx.fill();
        ctx.fillStyle = '#8b939a';
        ctx.fillRect(13, -2.5, 5, 3);
        ctx.strokeStyle = '#f4f4f4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(8, 2);
        ctx.lineTo(6, 7); // 扳機
        ctx.stroke();
        break;
      }
      case 'dew': {
        // 露珠瓶：圓圓的玻璃瓶身裝著淡綠的水，瓶口一個軟木塞
        ctx.fillStyle = 'rgba(200,240,255,0.85)';
        ctx.beginPath();
        ctx.arc(6, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#8fe0b0';
        ctx.beginPath();
        ctx.arc(6, 0, 7, 0.35 * Math.PI, 1.65 * Math.PI, true);
        ctx.fill();
        ctx.strokeStyle = '#5a8fa8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(6, 0, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(200,240,255,0.85)';
        ctx.fillRect(12, -2.5, 5, 5);
        ctx.fillStyle = '#b07a44';
        roundRect(ctx, 16, -3, 4, 6, 1.5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.arc(4, -3, 1.8, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'balloon': {
        // 投擲筒：粗短的綠色筒子，筒口塞著一顆水球
        ctx.fillStyle = '#5b8a4a';
        roundRect(ctx, -6, -8, 22, 16, 5);
        ctx.fill();
        ctx.strokeStyle = '#35592a';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#7cc7ff';
        ctx.beginPath();
        ctx.arc(17, 0, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath();
        ctx.arc(15, -2, 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'can': {
        // 噴壺
        ctx.fillStyle = '#7fb3c9';
        roundRect(ctx, -4, -6, 12, 12, 3);
        ctx.fill();
        ctx.strokeStyle = '#4c7f95';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.lineTo(16, -3);
        ctx.stroke();
        break;
      }
      default: {
        const missing: never = p.weapon; // 每把武器都要有自己的外形
        void missing;
      }
    }
    ctx.restore();
  }

  /** 澆花水管的水柱：從槍口畫到被石牆或巢穴擋住的地方。 */
  private drawBeam(p: ViewPlayer, view: View) {
    if ((p.weapon !== 'hose' && p.weapon !== 'drill') || !p.spraying || p.submerged || p.downed) return;
    const ctx = this.ctx;
    const f = p.weapon === 'drill' ? { ...WEAPONS.drill.fire, width: WEAPONS.drill.fire.width * 0.55 } : WEAPONS.hose.fire; // 鑽根機的水柱畫細一點，淨化範圍另外有末端水花
    const end = beamEnd(view.ground, view.nests, p.x, p.y, p.beamAim, f.range);
    const muzzle = CONFIG.playerRadius + 12;
    const sx = p.x + Math.cos(p.beamAim) * muzzle;
    const sy = p.y + Math.sin(p.beamAim) * muzzle;
    // 沿著水柱方向量長度：緊貼石牆或巢穴時終點會在槍口後面，這時不畫水柱
    const len = Math.hypot(end.x - p.x, end.y - p.y) - muzzle;
    if (len < 2) return;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(p.beamAim);
    // 水柱：外層半透明、中間亮白，帶一點波動
    ctx.lineCap = 'round';
    for (const [w, color] of [
      [f.width * 1.6, 'rgba(120,200,255,0.35)'],
      [f.width * 0.9, 'rgba(191,233,255,0.85)'],
      [f.width * 0.3, 'rgba(255,255,255,0.9)'],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      const n = Math.max(2, Math.floor(len / 18));
      for (let k = 1; k <= n; k++) {
        const t = (k / n) * len;
        ctx.lineTo(t, Math.sin(this.time * 22 + k * 1.3) * 1.6 * (k / n));
      }
      ctx.stroke();
    }
    ctx.restore();
    // 末端水花
    if (Math.random() < 0.7) {
      const a = Math.random() * Math.PI * 2;
      this.particles.push({ x: end.x, y: end.y, vx: Math.cos(a) * 90, vy: Math.sin(a) * 90, life: 0.25, max: 0.25, size: 2.5, color: Math.random() < 0.6 ? PALETTE.water : '#ffffff', kind: 'speck' });
    }
  }

  private drawBands(dt: number) {
    const ctx = this.ctx;
    const keep: Band[] = [];
    for (const b of this.bands) {
      b.life -= dt;
      if (b.life <= 0) continue;
      const t = 1 - b.life / b.max;
      const reach = Math.min(1, t * 4) * b.len; // 前 1/4 的時間沖到底
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      ctx.globalAlpha = Math.min(1, b.life / b.max * 1.6) * 0.55;
      const g = ctx.createLinearGradient(0, -b.width / 2, 0, b.width / 2);
      g.addColorStop(0, 'rgba(120,220,140,0)');
      g.addColorStop(0.3, '#7cc7ff');
      g.addColorStop(0.5, '#e4f6ff');
      g.addColorStop(0.7, '#7cc7ff');
      g.addColorStop(1, 'rgba(120,220,140,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, -b.width / 2, reach, b.width);
      // 往前流的白色浪線
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 3;
      for (let k = 0; k < 3; k++) {
        const off = ((this.time * 600 + k * 240) % b.len);
        if (off > reach) continue;
        ctx.beginPath();
        ctx.moveTo(off, -b.width * 0.3 + k * b.width * 0.3);
        ctx.lineTo(Math.min(reach, off + 60), -b.width * 0.3 + k * b.width * 0.3);
        ctx.stroke();
      }
      ctx.restore();
      keep.push(b);
    }
    ctx.globalAlpha = 1;
    this.bands = keep;
  }

  /** 拋物線水球：地上是影子，球本身畫在飛行高度上。 */
  /** 向日葵哨兵：腳下一圈淨化範圍、綠色莖葉、朝噴水方向轉的花盤，頭上有血條和剩餘時間。 */
  private drawSunflower(sm: ViewSummon, ownerColor: string) {
    const ctx = this.ctx;
    const u = WEAPONS.spritzer.ult;
    const { x, y } = sm;
    // 淨化範圍：淡淡的光圈，隨淨化節奏呼吸
    const pulse = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 2 / u.auraInterval);
    ctx.globalAlpha = 0.12 + pulse * 0.08;
    ctx.fillStyle = '#fff1a8';
    ctx.beginPath();
    ctx.arc(x, y, u.auraRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = ownerColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    // 影子、莖、葉子
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.ellipse(x, y + 12, 14, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3f8f3a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, y + 12);
    ctx.lineTo(x, y - 4);
    ctx.stroke();
    ctx.fillStyle = '#4fae46';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(x + s * 8, y + 5, 7, 3.5, s * -0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // 花盤：朝噴水方向微微轉過去，噴水時花瓣抖動
    const hx = x + Math.cos(sm.aim) * 3;
    const hy = y - 10 + Math.sin(sm.aim) * 2;
    const shake = sm.firing ? Math.sin(this.time * 40) * 0.08 : 0;
    ctx.fillStyle = '#ffd23f';
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + shake + this.time * 0.3;
      ctx.beginPath();
      ctx.ellipse(hx + Math.cos(a) * 11, hy + Math.sin(a) * 11, 6, 3, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#7a4a1e';
    ctx.beginPath();
    ctx.arc(hx, hy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a3412';
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(hx + Math.cos(a) * 4, hy + Math.sin(a) * 4, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    // 血條＋剩餘時間（快消失時閃爍）
    this.hpBar(x, y - 30, 34, sm.hp / sm.maxHp, '#ffd23f');
    if (sm.left < 3 && Math.sin(this.time * 12) > 0) {
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /** 向日葵朝目標噴水的水滴粒子。 */
  private emitSummonSpray(view: View, dt: number) {
    const u = WEAPONS.spritzer.ult;
    const live = new Set<string>();
    for (const sm of view.summons) {
      const key = `summon${sm.id}`;
      if (!sm.firing) continue;
      live.add(key);
      this.emitDrops(key, sm.x, sm.y - 10, sm.aim, dt, { rate: 14, spread: u.spread, range: u.range, minReach: 0.7, speed: WEAPONS.spritzer.fire.speed, size: 1.8, offset: u.radius, fromCenter: true });
    }
    for (const key of [...this.sprayAcc.keys()]) if (key.startsWith('summon') && !live.has(key)) this.sprayAcc.delete(key);
  }

  /** 露珠水泡：半透明的大泡泡，輕輕晃動。 */
  private drawBubble(x: number, y: number, id: number) {
    const ctx = this.ctx;
    const r = WEAPONS.dew.fire.radius;
    const wob = Math.sin(this.time * 9 + id) * 0.08;
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.ellipse(x, y + r + 6, r * 0.7, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(190,240,220,0.35)';
    ctx.strokeStyle = 'rgba(220,255,240,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (1 + wob), r * (1 - wob), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.ellipse(x - r * 0.35, y - r * 0.4, r * 0.25, r * 0.15, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawBalloon(b: ViewBalloon) {
    const ctx = this.ctx;
    const h = b.falling ? (1 - b.progress) * 150 : Math.sin(b.progress * Math.PI) * 70;
    const shadow = 0.18 + (1 - h / 150) * 0.22;
    ctx.fillStyle = `rgba(0,0,0,${shadow})`;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y + 4, 8, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    const y = b.y - h;
    ctx.fillStyle = '#5cb8ff';
    ctx.beginPath();
    ctx.ellipse(b.x, y, 8, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2f7fc0';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.ellipse(b.x - 3, y - 3, 2.5, 3.5, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /** 場地效果。 */
  private drawZone(z: ViewZone, dt: number) {
    const ctx = this.ctx;
    if (z.kind === 'fog') {
      this.drawFog(z, dt);
      return;
    }
    if (z.kind === 'rain') {
      const fade = Math.min(1, z.left * 2);
      ctx.globalAlpha = 0.22 * fade;
      ctx.fillStyle = '#7cc7ff';
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.7 * fade;
      ctx.strokeStyle = '#d8f0ff';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      ctx.lineDashOffset = -this.time * 30;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      // 雨絲
      if (Math.random() < dt * 40) {
        const a = Math.random() * Math.PI * 2;
        const d = z.r * Math.sqrt(Math.random());
        this.particles.push({ x: z.x + Math.cos(a) * d, y: z.y + Math.sin(a) * d - 120, vx: 0, vy: 600, life: 0.2, max: 0.2, size: 1.6, color: '#e4f4ff', kind: 'speck' });
      }
    }
  }

  /** 晨霧：幾團緩緩飄動的白霧疊在一起，剛放下時淡入、快結束時淡出。 */
  private drawFog(z: ViewZone, dt: number) {
    const ctx = this.ctx;
    const total = WEAPONS.mister.ult.duration;
    const fade = Math.max(0, Math.min(1, (total - z.left) * 2, z.left * 1.5));
    const g = ctx.createRadialGradient(z.x, z.y, z.r * 0.2, z.x, z.y, z.r);
    g.addColorStop(0, 'rgba(235,245,255,0.42)');
    g.addColorStop(0.75, 'rgba(220,236,250,0.3)');
    g.addColorStop(1, 'rgba(220,236,250,0)');
    ctx.globalAlpha = fade;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
    ctx.fill();
    // 飄動的霧團
    for (let k = 0; k < 9; k++) {
      const seed = z.id * 13 + k;
      const a = hash01(seed) * Math.PI * 2 + this.time * (0.08 + hash01(seed + 1) * 0.1) * (k % 2 ? 1 : -1);
      const d = z.r * (0.15 + hash01(seed + 2) * 0.6);
      const rr = z.r * (0.25 + hash01(seed + 3) * 0.2);
      ctx.fillStyle = 'rgba(245,250,255,0.16)';
      ctx.beginPath();
      ctx.arc(z.x + Math.cos(a) * d, z.y + Math.sin(a) * d * 0.8, rr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // 霧氣凝成的水珠落在地上
    if (Math.random() < dt * 14 * fade) {
      const a = Math.random() * Math.PI * 2;
      const d = z.r * 0.9 * Math.sqrt(Math.random());
      this.burst(z.x + Math.cos(a) * d, z.y + Math.sin(a) * d, 4, 'speck', 50, PALETTE.grassLight);
    }
  }

  /** 指向型攻擊的預覽：大絕集滿時畫施放距離圈與落點範圍；水球投擲器另外畫平常的落點準星。 */
  private drawAimPreview(self: ViewPlayer) {
    const aim = this.aimWorld;
    if (!aim || self.downed || self.submerged) return;
    const ctx = this.ctx;
    const w = WEAPONS[self.weapon];
    const angle = Math.atan2(aim.y - self.y, aim.x - self.x);
    const dist = Math.hypot(aim.x - self.x, aim.y - self.y);
    if (w.castRange > 0 && self.ult >= 1) {
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#c8ff9a';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(self.x, self.y, w.castRange, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const c = aimPoint(self, angle, dist, 0, w.castRange);
      ctx.globalAlpha = 0.18 + Math.sin(this.time * 6) * 0.05;
      ctx.fillStyle = '#c8ff9a';
      ctx.beginPath();
      ctx.arc(c.x, c.y, w.ultArea, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, w.ultArea, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (self.weapon === 'balloon') {
      const f = WEAPONS.balloon.fire;
      const t = aimPoint(self, angle, dist, f.minRange, f.range);
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(t.x, t.y, f.splashRadius, 0, Math.PI * 2);
      ctx.moveTo(t.x - 8, t.y);
      ctx.lineTo(t.x + 8, t.y);
      ctx.moveTo(t.x, t.y - 8);
      ctx.lineTo(t.x, t.y + 8);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  private nameTag(p: ViewPlayer, col: string, dy: number) {
    const ctx = this.ctx;
    ctx.font = 'bold 12px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.strokeText(p.name, p.x, p.y + dy);
    ctx.fillStyle = col;
    ctx.fillText(p.name, p.x, p.y + dy);
  }

  /** 播種推車：撒在腳邊的種子；疾走時在身後留下一路花瓣。 */
  private emitSeeds(p: ViewPlayer, dt: number) {
    const sprint = p.buff?.kind === 'sprint' && !p.downed;
    if (sprint && Math.random() < dt * 40) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * WEAPONS.seeder.ult.radius * 0.8;
      this.particles.push({ x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d, vx: 0, vy: -20, life: 0.9, max: 0.9, size: 3 + Math.random() * 2, color: FLOWER_COLORS[Math.floor(Math.random() * FLOWER_COLORS.length)], kind: 'petal', spin: a });
    }
    if (!p.spraying || p.submerged || p.downed) {
      this.sprayAcc.delete(p.id);
      return;
    }
    const reach = WEAPONS.seeder.fire.radius;
    let acc = (this.sprayAcc.get(p.id) ?? 0) + dt * 24;
    while (acc >= 1) {
      acc -= 1;
      // 種子從車斗往外撒，被阻力拉住，剛好落在腳邊那一圈裡（speck 的阻力是 4，飛行距離 ≈ 速度 / 4）
      const a = Math.random() * Math.PI * 2;
      const v = reach * 4 * (0.25 + Math.random() * 0.75);
      const seed = Math.random() < 0.75;
      this.particles.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.45, max: 0.45, size: seed ? 2 : 2.5, color: seed ? '#e9c77b' : PALETTE.grassLight, kind: 'speck' });
    }
    this.sprayAcc.set(p.id, acc);
  }

  /** 霧化噴頭：短距離的寬扇形水霧。 */
  private emitMist(p: ViewPlayer, dt: number) {
    if (!p.spraying || p.submerged || p.downed) {
      this.sprayAcc.delete(p.id);
      return;
    }
    const f = WEAPONS.mister.fire;
    let acc = (this.sprayAcc.get(p.id) ?? 0) + dt * 40;
    while (acc >= 1) {
      acc -= 1;
      const a = p.aim + (Math.random() * 2 - 1) * f.halfAngle;
      // puff 的阻力是 4，飛行距離 ≈ 速度 / 4，讓霧剛好停在射程附近
      const v = f.range * 4 * (0.35 + Math.random() * 0.65);
      const muzzle = CONFIG.playerRadius + 16;
      this.particles.push({
        x: p.x + Math.cos(a) * muzzle,
        y: p.y + Math.sin(a) * muzzle,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.5,
        max: 0.5,
        size: 3 + Math.random() * 3,
        color: Math.random() < 0.6 ? 'rgba(225,242,255,0.75)' : 'rgba(175,220,255,0.7)',
        kind: 'puff',
      });
    }
    this.sprayAcc.set(p.id, acc);
  }

  /** 吹葉機：錐形裡快速往前竄的風線，夾著一點水霧和葉片。 */
  private emitWind(p: ViewPlayer, dt: number) {
    if (!p.spraying || p.submerged || p.downed) {
      this.sprayAcc.delete(p.id);
      return;
    }
    const f = WEAPONS.blower.fire;
    let acc = (this.sprayAcc.get(p.id) ?? 0) + dt * 45;
    while (acc >= 1) {
      acc -= 1;
      const a = p.aim + (Math.random() * 2 - 1) * f.halfAngle;
      const v = 600 + Math.random() * 250;
      const muzzle = CONFIG.playerRadius + 18;
      const life = Math.max(0.05, (f.range - muzzle) / v);
      const r = Math.random();
      this.particles.push({
        x: p.x + Math.cos(a) * muzzle,
        y: p.y + Math.sin(a) * muzzle,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life,
        max: life,
        size: r < 0.7 ? 1.6 : 3,
        color: r < 0.7 ? 'rgba(240,248,255,0.8)' : r < 0.9 ? PALETTE.water : PALETTE.grassLight,
        kind: r < 0.9 ? 'streak' : 'petal',
        spin: a,
      });
    }
    this.sprayAcc.set(p.id, acc);
  }

  /** 純視覺的噴灑水滴（真正的淨化由房主模擬）。 */
  private emitSpray(players: ViewPlayer[], dt: number) {
    for (const p of players) {
      if (p.weapon === 'seeder') {
        this.emitSeeds(p, dt);
        continue;
      }
      if (p.weapon === 'mister') {
        this.emitMist(p, dt);
        continue;
      }
      if (p.weapon === 'blower') {
        this.emitWind(p, dt);
        continue;
      }
      if (!p.spraying || p.submerged || p.downed || !SPRAY_VISUAL(p.weapon)) {
        this.sprayAcc.delete(p.id);
        continue;
      }
      if (p.weapon === 'spritzer') {
        // 連發噴瓶：又密又細的水滴，散得很開、射程比較短
        const f = WEAPONS.spritzer.fire;
        this.emitDrops(p.id, p.x, p.y, p.aim, dt, { rate: 45, spread: f.spread, range: f.range, minReach: f.minReach, speed: f.speed, size: 1.6, offset: CONFIG.playerRadius + 12, fromCenter: true });
      } else {
        this.emitDrops(p.id, p.x, p.y, p.aim, dt, {
          rate: 30,
          spread: CONFIG.dropletSpread,
          range: CONFIG.sprayRange,
          minReach: CONFIG.dropletMinReach,
          speed: CONFIG.dropletSpeed,
          size: 2.5,
          offset: CONFIG.playerRadius + 12,
        });
      }
    }
  }

  /** 噴出水滴粒子（只是畫面效果，淨化以模擬為準）。key 用來累積每個噴水來源的發射量。 */
  private emitDrops(
    key: string,
    x: number,
    y: number,
    aim: number,
    dt: number,
    o: { rate: number; spread: number; range: number; minReach: number; speed: number; size: number; offset: number; fromCenter?: boolean },
  ) {
    let acc = (this.sprayAcc.get(key) ?? 0) + dt * o.rate;
    while (acc >= 1) {
      acc -= 1;
      const a = aim + (Math.random() - 0.5) * o.spread * 2;
      const reach = o.range * (o.minReach + Math.random() * (1 - o.minReach));
      const life = Math.max(0.02, (o.fromCenter ? reach - o.offset : reach) / o.speed); // fromCenter：射程從中心算起（和模擬一致）
      this.particles.push({
        x: x + Math.cos(a) * o.offset,
        y: y + Math.sin(a) * o.offset,
        vx: Math.cos(a) * o.speed,
        vy: Math.sin(a) * o.speed,
        life,
        max: life,
        size: o.size + Math.random() * o.size * 0.8,
        color: Math.random() < 0.7 ? PALETTE.water : '#ffffff',
        kind: 'drop',
      });
    }
    this.sprayAcc.set(key, acc);
  }

  private updateParticles(dt: number, which: 'drop' | 'other') {
    const ctx = this.ctx;
    const keep: Particle[] = [];
    for (const pt of this.particles) {
      const mine = which === 'drop' ? pt.kind === 'drop' : pt.kind !== 'drop';
      if (!mine) {
        keep.push(pt);
        continue;
      }
      pt.life -= dt;
      if (pt.life <= 0) {
        if (pt.kind === 'drop' && Math.random() < 0.5) {
          for (let k = 0; k < 2; k++) {
            const a = Math.random() * Math.PI * 2;
            keep.push({ x: pt.x, y: pt.y, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, life: 0.25, max: 0.25, size: 2, color: PALETTE.grassLight, kind: 'speck' });
          }
        }
        continue;
      }
      const drag = pt.kind === 'drop' ? 1 : Math.exp(-dt * (pt.kind === 'petal' ? 2.5 : 4));
      pt.vx *= drag;
      pt.vy *= drag;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const f = pt.life / pt.max;
      ctx.globalAlpha = pt.kind === 'drop' ? 0.9 : Math.min(1, f * 1.5);
      ctx.fillStyle = pt.color;
      if (pt.kind === 'petal') {
        pt.spin = (pt.spin ?? 0) + dt * 6;
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.spin);
        ctx.beginPath();
        ctx.ellipse(0, 0, pt.size, pt.size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (pt.kind === 'streak') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = pt.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pt.x - pt.vx * 0.035, pt.y - pt.vy * 0.035);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
        ctx.lineCap = 'butt';
      } else if (pt.kind === 'plus') {
        // 治療的小十字，會往上飄
        pt.vy -= 60 * dt;
        const s = pt.size;
        ctx.fillRect(pt.x - s, pt.y - s * 0.35, s * 2, s * 0.7);
        ctx.fillRect(pt.x - s * 0.35, pt.y - s, s * 0.7, s * 2);
      } else if (pt.kind === 'drop') {
        // 水滴飛行時有一點拋物線高度
        const t = 1 - f;
        const lift = Math.sin(t * Math.PI) * 10;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y - lift, pt.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.kind === 'puff' ? pt.size * (1.6 - f * 0.6) : pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      keep.push(pt);
    }
    ctx.globalAlpha = 1;
    this.particles = keep.length > 2500 ? keep.slice(-2500) : keep;
  }

  private drawRings(dt: number) {
    const ctx = this.ctx;
    const keep: Ring[] = [];
    for (const r of this.rings) {
      r.life -= dt;
      if (r.life <= 0) continue;
      const t = 1 - r.life / r.max;
      const ease = 1 - (1 - t) * (1 - t);
      ctx.globalAlpha = r.life / r.max;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (1 - t * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, Math.max(1, r.r0 + (r.r1 - r.r0) * ease), 0, Math.PI * 2);
      ctx.stroke();
      keep.push(r);
    }
    ctx.globalAlpha = 1;
    this.rings = keep;
  }
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  w = Math.max(0, w);
  h = Math.max(0, h);
  const rr = Math.max(0, Math.min(r, w / 2, h / 2)); // arcTo 不接受負半徑
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
