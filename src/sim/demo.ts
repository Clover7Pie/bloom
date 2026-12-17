// 武器示範：大廳武器面板裡循環播放的小場景。只依賴模擬，不碰畫面、網路與音效。
// 示範用的是真正的 createGame / step，所以數值改了示範也會跟著變；
// 它和任何連線會話完全分開，自己持有自己的 GameState。
import { CONFIG, type WeaponId } from '../config';
import { makeMap, type MapDef } from './map';
import { addEnemy, createGame, step } from './sim';
import { waterMaxOf } from './weapons';
import { IDLE_INPUT, type GameEvent, type GameState, type Player, type PlayerInput, type PlayerSlot } from './types';

export type DemoKind = 'fire' | 'ult';

/** 示範裡唯一的玩家 id（也是畫面鏡頭與閃紅的對象）。 */
export const DEMO_PLAYER_ID = 'demo';

/** 示範裡的隊友（第二個玩家，不需要輸入）。 */
export const DEMO_MATE_ID = 'mate';

/** 倒地的隊友自己復活的倒數：設得遠遠大於任何一輪示範，才不會在被救起來之前就自己爬起來。 */
const MATE_DOWN_SECONDS = 1e9;

/** 大絕的效果結束後多停幾秒再重置，讓觀看的人看清楚結果。 */
export const ULT_SETTLE_SECONDS = 1;

/** 每個示範場景都用固定亂數種子，讓每一輪長得一樣。 */
const DEMO_SEED = 7;

export interface Point {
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
  /** 第 t 秒的移動方向（-1..1，t 從這一輪開場算起）；省略 = 站著不動。 */
  move?: (t: number) => { mx: number; my: number };
  /** true = 施放之後持續按住主武器的開火鍵（激流穿透這類強化主武器的大絕需要）。 */
  fire?: boolean;
  /** 大絕示範裡怪物的血量；省略 = 一般血量。有些大絕一下就能打死怪物，看不出推開的效果，就調高。 */
  enemyHp?: number;
  /** 大絕示範自己的怪物位置；省略 = 跟主武器示範一樣（DemoScript.bugs）。 */
  bugs?: Point[];
  /** 大絕示範專用的隊友（例如倒地的隊友）；省略 = 沿用 DemoScript.mate。 */
  mate?: MateSpec;
}

/**
 * 場景裡的隊友（輔助型武器用）：不連線、不需要輸入，只是站在原地讓武器有東西可以補給。
 * 示範每格會把示範玩家的血量水量補滿，但隊友不會：沒被補給時，他的血量、水量和倒地狀態都維持原樣。
 */
export interface MateSpec {
  at: Point;
  /** 初始血量；省略 = 滿血。倒地時固定是 0。 */
  hp?: number;
  /** 初始水量；省略 = 滿水。 */
  water?: number;
  /** 倒地狀態（只有被甘霖之類的復活效果才會起來）；省略 = 沒倒地。 */
  downed?: boolean;
}

/**
 * 一把武器的示範腳本。新增武器時在 DEMO_SCRIPTS 補一筆就好。
 * 場景固定是：全部枯土的小空地圖、1 位玩家、幾隻枯萎蟲、1 個巢穴；
 * 另外可以放孢子噴吐者（spitters）與隊友（mate），兩者都是選用欄位。
 */
export interface DemoScript {
  /** 場景大小（世界像素），也就是畫面照到的範圍；要維持 16:9 才不會有黑邊。 */
  size: { width: number; height: number };
  player: Point;
  bugs: Point[];
  /** 孢子噴吐者（站著不動、朝玩家吐孢子）；吹葉機要靠它才示範得出吹散孢子。省略 = 沒有。 */
  spitters?: Point[];
  /** 隊友（兩段示範都有；大絕示範可用 ult.mate 換掉）；省略 = 只有示範玩家一個人。 */
  mate?: MateSpec;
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
  hose: {
    size: { width: 640, height: 360 },
    player: { x: 60, y: 180 },
    bugs: [
      { x: 190, y: 172 },
      { x: 270, y: 190 },
      { x: 350, y: 175 },
      { x: 430, y: 188 },
    ],
    nest: { x: 570, y: 300 },
    fire: {
      seconds: 6,
      // 每 1.5 秒突然把瞄準從一側甩到另一側：水柱轉速有限，會慢半拍追過去
      aim: (t) => (Math.floor(t / 1.5) % 2 === 0 ? -0.6 : 0.6),
      refill: { every: 1.2, at: { x: 600, y: 180 } },
    },
    ult: { castAt: 0.8, effectSeconds: 1.2, aim: 0, enemyHp: 220 },
  },
  seeder: {
    size: { width: 640, height: 360 },
    player: { x: 320, y: 180 },
    bugs: [
      { x: 470, y: 90 },
      { x: 480, y: 270 },
      { x: 170, y: 280 },
      { x: 160, y: 80 },
    ],
    nest: { x: 560, y: 290 },
    fire: {
      seconds: 8,
      aim: () => 0,
      // 慢慢繞一個橢圓：邊走邊撒，路線留在場景裡，怪物追上來會被撒種打傷
      move: (t) => ({ mx: 0.6 * Math.cos(t), my: 0.48 * Math.sin(t) }),
      refill: { every: 1.2, at: { x: 600, y: 60 } },
    },
    ult: {
      castAt: 0.4,
      effectSeconds: 4, // 疾走其實有 8 秒，示範只看前 4 秒就夠看出花海與撞飛
      aim: 0,
      // 施放之後跑一個橫的 8 字：一次次穿過場景中央（怪物會聚過來的地方），路線留在場景裡
      move: (t) => (t < 0.4 ? { mx: 0, my: 0 } : { mx: Math.cos((t - 0.4) * 1.8), my: Math.cos((t - 0.4) * 3.6) }),
    },
  },
  mister: {
    size: { width: 640, height: 360 },
    player: { x: 90, y: 180 },
    bugs: [
      { x: 440, y: 100 },
      { x: 460, y: 180 },
      { x: 450, y: 260 },
      { x: 400, y: 140 },
    ],
    nest: { x: 560, y: 290 },
    fire: {
      seconds: 7,
      aim: (t) => Math.sin(t * 1.5) * 0.5,
      refill: { every: 1.2, at: { x: 600, y: 180 } },
    },
    // 開場先讓玩家看到施放距離圈與落點範圍（面板畫的預覽），再把霧放在前方 300 的位置
    ult: { castAt: 1, effectSeconds: 4, aim: 0, aimDist: 300 },
  },
  jet: {
    size: { width: 640, height: 360 },
    player: { x: 60, y: 180 },
    // 怪物排成一直線朝玩家走過來，水彈才看得出穿透
    bugs: [
      { x: 190, y: 180 },
      { x: 260, y: 176 },
      { x: 330, y: 184 },
      { x: 390, y: 180 },
    ],
    nest: { x: 560, y: 300 },
    fire: {
      seconds: 6,
      aim: (t) => Math.sin(t * 1.3) * 0.15, // 微微左右掃，路線上的淨化比較寬
      refill: { every: 0.9, at: { x: 360, y: 180 } },
    },
    ult: { castAt: 0.5, effectSeconds: 3.5, aim: 0, fire: true, enemyHp: 450 },
  },
  spritzer: {
    size: { width: 640, height: 360 },
    player: { x: 80, y: 180 },
    bugs: [
      { x: 330, y: 70 },
      { x: 360, y: 180 },
      { x: 330, y: 290 },
      { x: 470, y: 110 },
      { x: 480, y: 250 },
    ],
    nest: { x: 590, y: 180 },
    fire: {
      seconds: 6,
      aim: (t) => Math.sin(t * 1.4) * 0.3, // 左右掃動，加上本身很大的散布，噴出一整片
      refill: { every: 1, at: { x: 440, y: 120 } },
    },
    // 開場先讓玩家看到施放距離圈與落點範圍，再把向日葵種在前方 300 的位置
    ult: {
      castAt: 1.2,
      effectSeconds: 5,
      aim: 0,
      aimDist: 300,
      // 怪物從遠處過來：離玩家比較遠，一開始不會衝向玩家，向日葵種下後才被吸引過去
      bugs: [
        { x: 500, y: 100 },
        { x: 570, y: 190 },
        { x: 600, y: 270 },
      ],
    },
  },
  balloon: {
    size: { width: 560, height: 315 },
    player: { x: 90, y: 160 },
    bugs: [
      { x: 250, y: 90 },
      { x: 250, y: 235 },
    ],
    nest: { x: 360, y: 160 }, // 離玩家 270：在水球射程（300）內
    fire: { seconds: 5, aim: () => 0, aimDist: 270 }, // 滑鼠指在巢穴上，水球拋物線落在巢穴中心
    // 開場先讓玩家看到施放距離圈與落點範圍，1.2 秒時把水球雨降在玩家與巢穴之間：怪物衝過來會被雨打中，巢穴也在範圍內
    ult: { castAt: 1.2, effectSeconds: 3.5, aim: 0, aimDist: 210 },
  },
  drill: {
    size: { width: 560, height: 315 },
    player: { x: 110, y: 160 },
    bugs: [
      { x: 270, y: 120 },
      { x: 270, y: 200 },
    ],
    nest: { x: 330, y: 160 },
    // 水柱只有 90：先朝巢穴走過去貼上它，再原地猛鑽
    fire: { seconds: 5, aim: () => 0, move: (t) => ({ mx: t < 1.1 ? 1 : 0, my: 0 }) },
    // 站在 220 外朝巢穴衝刺，衝完撞上巢穴；效果只算衝刺本身，停擺的倒數留在畫面上多看一下
    ult: { castAt: 0.5, effectSeconds: 1.5, aim: 0 },
  },
  dew: {
    size: { width: 480, height: 270 },
    player: { x: 240, y: 150 },
    bugs: [{ x: 470, y: 205 }],
    mate: { at: { x: 100, y: 60 }, hp: 30, water: 10 }, // 受傷又缺水的隊友，在玩家的左上方
    nest: { x: 400, y: 55 },
    // 前 2.2 秒瞄準隊友補給；之後轉向從右邊衝過來咬人的怪物，讓牠減速
    fire: { seconds: 5, aim: (t) => (t < 2.2 ? -2.62 : 0.3) },
    // 大絕示範：隊友倒在地上，甘霖一放就在原地起身
    ult: { castAt: 0.5, effectSeconds: 1, aim: 0, mate: { at: { x: 100, y: 60 }, downed: true, water: 0 } },
  },
  blower: {
    size: { width: 560, height: 315 },
    player: { x: 100, y: 160 },
    bugs: [
      { x: 200, y: 130 },
      { x: 215, y: 190 },
    ],
    spitters: [{ x: 420, y: 160 }], // 孢子沿著這條線飛向玩家，正好穿過風的錐形範圍
    nest: { x: 490, y: 60 },
    fire: { seconds: 6, aim: (t) => Math.sin((t * Math.PI * 2) / 3) * 0.2 }, // 風向左右輕輕掃動
    // 牢籠落在玩家前方 150（x = 250），罩住衝過來的蟲和遠處的噴吐者；被定身後原地不動
    ult: { castAt: 1.2, effectSeconds: 3, aim: 0, aimDist: 150 }, // 開場先讓玩家看到落點預覽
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
  /**
   * 玩家的「滑鼠」現在指在世界的哪裡：下一格輸入的瞄準方向與距離換成世界座標。
   * 給繪圖器畫指向型攻擊的預覽（大絕的施放距離圈與落點範圍、水球的落點準星），所有指向型武器共用。
   */
  readonly aimWorld: Point;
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
  private enemyCount = 0;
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

  get aimWorld(): Point {
    const p = this.game.players[0];
    const { aim, aimDist } = this.inputAt(this.ticks / CONFIG.tickRate);
    return { x: p.x + Math.cos(aim) * aimDist, y: p.y + Math.sin(aim) * aimDist };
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
    const slots: PlayerSlot[] = [{ id: DEMO_PLAYER_ID, name: '示範', color: 0, weapon: this.weapon }];
    const mateSpec = (this.kind === 'ult' ? script.ult.mate : undefined) ?? script.mate;
    if (mateSpec) slots.push({ id: DEMO_MATE_ID, name: '隊友', color: 1, weapon: 'can' });
    const game = createGame({ players: slots, seed: DEMO_SEED, map: this.map });
    for (const b of (this.kind === 'ult' && script.ult.bugs) || script.bugs) {
      const bug = addEnemy(game, 'bug', b.x, b.y);
      if (this.kind === 'ult' && script.ult.enemyHp !== undefined) bug.hp = script.ult.enemyHp;
    }
    for (const sp of script.spitters ?? []) addEnemy(game, 'spitter', sp.x, sp.y);
    if (mateSpec) this.placeMate(game.players[1], mateSpec);
    for (const n of game.nests) n.spawnTimer = 1e9; // 場上的怪物由腳本擺放，巢穴不另外生怪
    if (this.kind === 'ult') game.players[0].ult = 1; // 大絕開場就集滿
    this.game = game;
    this.ticks = 0;
    this.lastRefill = 0;
    this.enemyCount = game.enemies.length;
    this.events = [];
    this.cells = [];
  }

  /** 把隊友擺到定位，套上腳本指定的血量、水量與倒地狀態。 */
  private placeMate(mate: Player, spec: MateSpec) {
    mate.x = spec.at.x;
    mate.y = spec.at.y;
    mate.downed = spec.downed ?? false;
    mate.hp = mate.downed ? 0 : (spec.hp ?? CONFIG.maxHp);
    mate.water = spec.water ?? waterMaxOf(mate);
    if (mate.downed) mate.respawnTimer = MATE_DOWN_SECONDS;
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
    const mate = game.players.find((q) => q.id === DEMO_MATE_ID);
    const mateBefore = mate && { hp: mate.hp, water: mate.water, downed: mate.downed };
    step(game, { [DEMO_PLAYER_ID]: this.inputAt(t) });
    // 隊友是道具：沒被補給時，不讓他自己回血回水（待機回復）、被怪物咬傷或倒地，才看得出補給的效果
    if (mate && mateBefore && !game.events.some((e) => (e.type === 'healed' || e.type === 'blessed') && e.id === mate.id)) {
      Object.assign(mate, mateBefore);
      game.events = game.events.filter((e) => !((e.type === 'playerHurt' || e.type === 'playerDown') && e.id === mate.id));
    }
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
    const move = u.move?.(t) ?? { mx: 0, my: 0 };
    return { ...IDLE_INPUT, seq, ...move, aim: u.aim, aimDist: u.aimDist ?? 0, fire: u.fire === true && t >= u.castAt, ult: cast };
  }

  /** 怪物被打死後補一隻，讓主武器示範一直有東西可以打。 */
  private refillBugs(t: number) {
    const refill = this.script.fire.refill;
    if (!refill || this.game.enemies.length >= this.enemyCount || t - this.lastRefill < refill.every) return;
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
