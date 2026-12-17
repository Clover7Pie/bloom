// 武器示範：大廳武器面板裡循環播放的小場景。只依賴模擬，不碰畫面、網路與音效。
// 示範用的是真正的 createGame / step，所以數值改了示範也會跟著變；
// 它和任何連線會話完全分開，自己持有自己的 GameState。
import { CONFIG, type WeaponId } from '../config';
import { makeMap, type MapDef } from './map';
import { addEnemy, createGame, step } from './sim';
import { IDLE_INPUT, type GameEvent, type GameState, type PlayerInput } from './types';

export type DemoKind = 'fire' | 'ult';

/** 示範裡唯一的玩家 id（也是畫面鏡頭與閃紅的對象）。 */
export const DEMO_PLAYER_ID = 'demo';

/** 大絕的效果結束後多停幾秒再重置，讓觀看的人看清楚結果。 */
export const ULT_SETTLE_SECONDS = 1;

/** 每個示範場景都用固定亂數種子，讓每一輪長得一樣。 */
const DEMO_SEED = 7;

interface Point {
  x: number;
  y: number;
}

/** 主武器示範的腳本：玩家持續按住攻擊 seconds 秒。 */
export interface FireScript {
  seconds: number;
  /** 第 t 秒的瞄準角度（弧度）。 */
  aim: (t: number) => number;
  /** 滑鼠到角色的距離；指向型主武器（水球）才需要，省略 = 200。 */
  aimDist?: number;
  /** 第 t 秒的移動方向（-1..1）；省略 = 站著不動。 */
  move?: (t: number) => { mx: number; my: number };
  /** 怪物被打死後的補充：場上怪物少於起始數量時，每隔 every 秒在 at 補一隻。 */
  refill?: { every: number; at: Point };
}

/** 大絕示範的腳本：開場就集滿，castAt 秒時施放，effectSeconds 秒後效果結束，再多停 ULT_SETTLE_SECONDS 秒。 */
export interface UltScript {
  castAt: number;
  effectSeconds: number;
  aim: number;
  /** 指向型大絕的落點距離（世界像素）；非指向型省略。 */
  aimDist?: number;
}

/**
 * 一把武器的示範腳本。新增武器時在 DEMO_SCRIPTS 補一筆就好。
 * 場景固定是：全部枯土的小空地圖、1 位玩家、幾隻枯萎蟲、1 個巢穴；輔助型武器可以另外放隊友。
 */
export interface DemoScript {
  /** 場景大小（世界像素），也就是畫面照到的範圍；要維持 16:9 才不會有黑邊。 */
  size: { width: number; height: number };
  player: Point;
  bugs: Point[];
  nest: Point;
  fire: FireScript;
  ult: UltScript;
}

export const DEMO_SCRIPTS: Partial<Record<WeaponId, DemoScript>> = {
  can: {
    size: { width: 560, height: 315 },
    player: { x: 150, y: 165 },
    bugs: [
      { x: 290, y: 125 },
      { x: 325, y: 205 },
      { x: 250, y: 245 },
    ],
    nest: { x: 395, y: 155 }, // 離玩家 245：在生命綻放的範圍（230 + 巢穴半徑）內，主武器要靠近才打得到
    fire: {
      seconds: 6,
      aim: (t) => Math.sin((t * Math.PI * 2) / 3) * 0.55,
      refill: { every: 1.2, at: { x: 520, y: 240 } },
    },
    ult: { castAt: 0.5, effectSeconds: 1, aim: 0 },
  },
};

/** 這把武器有沒有示範腳本（沒有的武器，面板顯示佔位畫面）。 */
export function hasDemo(weapon: WeaponId): boolean {
  return DEMO_SCRIPTS[weapon] !== undefined;
}

export interface Demo {
  readonly weapon: WeaponId;
  readonly kind: DemoKind;
  /** 場景大小（世界像素）。 */
  readonly size: { width: number; height: number };
  /** 目前這一輪的模擬狀態；重置後會換成新的物件。 */
  readonly game: GameState;
  /** 已經重置過幾次。 */
  readonly cycle: number;
  /** 這一輪播完了嗎？播完後停在最後一格，下一次 step() 才會重置並重新開始。 */
  readonly finished: boolean;
  /** 推進一格：自動產生這一格的輸入。 */
  step(): void;
  /** 立刻回到初始場景。 */
  reset(): void;
  /** 取出這一格之後新發生的事件（給特效用）。 */
  drainEvents(): GameEvent[];
  /** 取出有變化的地面格子（給畫面更新用）。 */
  takeChangedCells(): number[];
}

/** 建立示範。這把武器還沒有腳本時回傳 null。 */
export function createDemo(weapon: WeaponId, kind: DemoKind): Demo | null {
  const script = DEMO_SCRIPTS[weapon];
  if (!script) return null;
  return new DemoImpl(weapon, kind, script);
}

class DemoImpl implements Demo {
  game!: GameState;
  cycle = 0;
  private ticks = 0;
  private events: GameEvent[] = [];
  private cells: number[] = [];
  private lastRefill = 0;
  private bugCount = 0;
  readonly size: { width: number; height: number };
  private readonly map: MapDef;

  constructor(
    readonly weapon: WeaponId,
    readonly kind: DemoKind,
    private script: DemoScript,
  ) {
    this.size = script.size;
    // 起始全部枯土：出生點的淨化半徑設成 0
    this.map = makeMap({ width: script.size.width, height: script.size.height, spawn: { ...script.player, radius: 0 }, nests: [script.nest] });
    this.build();
  }

  /** 播放總秒數。 */
  private get totalSeconds(): number {
    const { fire, ult } = this.script;
    return this.kind === 'fire' ? fire.seconds : ult.castAt + ult.effectSeconds + ULT_SETTLE_SECONDS;
  }

  get finished(): boolean {
    return this.ticks >= Math.round(this.totalSeconds * CONFIG.tickRate);
  }

  reset() {
    this.cycle++;
    this.build();
  }

  private build() {
    const { script } = this;
    const game = createGame({ players: [{ id: DEMO_PLAYER_ID, name: '示範', color: 0, weapon: this.weapon }], seed: DEMO_SEED, map: this.map });
    for (const b of script.bugs) addEnemy(game, 'bug', b.x, b.y);
    for (const n of game.nests) n.spawnTimer = 1e9; // 場上的怪物由腳本擺放，巢穴不另外生怪
    if (this.kind === 'ult') game.players[0].ult = 1; // 大絕開場就集滿
    this.game = game;
    this.ticks = 0;
    this.lastRefill = 0;
    this.bugCount = script.bugs.length;
    this.events = [];
    this.cells = [];
  }

  step() {
    if (this.finished) this.reset();
    const game = this.game;
    const t = this.ticks / CONFIG.tickRate;
    const p = game.players[0];
    // 示範的玩家不會倒下、不會沒水：這裡只是展示武器，不是在打關卡
    p.hp = CONFIG.maxHp;
    p.water = Math.max(p.water, 30);
    if (this.kind === 'fire') this.refillBugs(t);
    step(game, { [DEMO_PLAYER_ID]: this.inputAt(t) });
    this.ticks++;
    this.events.push(...game.events.splice(0));
    this.cells.push(...game.ground.drainChanges());
  }

  private inputAt(t: number): PlayerInput {
    const seq = this.ticks + 1;
    if (this.kind === 'fire') {
      const f = this.script.fire;
      const move = f.move?.(t) ?? { mx: 0, my: 0 };
      return { ...IDLE_INPUT, seq, ...move, aim: f.aim(t), aimDist: f.aimDist ?? 200, fire: true };
    }
    const u = this.script.ult;
    const cast = this.ticks === Math.round(u.castAt * CONFIG.tickRate);
    return { ...IDLE_INPUT, seq, aim: u.aim, aimDist: u.aimDist ?? 0, ult: cast };
  }

  /** 怪物被打死後補一隻，讓主武器示範一直有東西可以打。 */
  private refillBugs(t: number) {
    const refill = this.script.fire.refill;
    if (!refill || this.game.enemies.length >= this.bugCount || t - this.lastRefill < refill.every) return;
    addEnemy(this.game, 'bug', refill.at.x, refill.at.y);
    this.lastRefill = t;
  }

  drainEvents(): GameEvent[] {
    return this.events.splice(0);
  }

  takeChangedCells(): number[] {
    return this.cells.splice(0);
  }
}
