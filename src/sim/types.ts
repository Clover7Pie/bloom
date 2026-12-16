import type { WeaponId } from '../config';
import type { Ground } from './ground';
import type { MapDef } from './map';

/** 一個玩家在一格模擬中的輸入。 */
export interface PlayerInput {
  seq: number;
  mx: number; // 移動向量 -1..1
  my: number;
  aim: number; // 瞄準角度（弧度）
  aimDist: number; // 滑鼠到角色的距離（世界像素），指向型攻擊與大絕用
  fire: boolean;
  sub: boolean; // 潛入草叢
  ult: boolean; // 施放大絕（按下那一格為 true）
}

export const IDLE_INPUT: PlayerInput = { seq: 0, mx: 0, my: 0, aim: 0, aimDist: 0, fire: false, sub: false, ult: false };

export interface PlayerSlot {
  id: string;
  name: string;
  color: number; // 0..3
  weapon: WeaponId;
}

export interface PlayerStats {
  purified: number;
  kills: number;
  nestDamage: number;
  downs: number;
  healed: number; // 治療：實際補給隊友的血量加水量（超過上限的不算）
}

export interface Player extends PlayerSlot {
  x: number;
  y: number;
  aim: number;
  beamAim: number; // 水柱實際的角度（會慢半拍追向瞄準）
  hp: number;
  water: number;
  ult: number; // 0..1
  submerged: boolean;
  spraying: boolean;
  downed: boolean;
  buff: Buff | null;
  invulnLeft: number; // 無敵剩餘秒數：期間不受任何傷害
  dash: Dash | null; // 衝刺中（深根穿刺）
  respawnTimer: number;
  sprayCooldown: number;
  sinceHurt: number;
  lastSeq: number;
  stats: PlayerStats;
}

export type EnemyKind = 'bug' | 'spitter';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  nestId: number;
  attackCd: number;
  retarget: number;
  goalX: number;
  goalY: number;
  vx: number; // 擊退速度
  vy: number;
  stuck: number; // 卡住多久了
  detour: number; // 繞路剩餘時間
  detourAngle: number;
  slow: number; // 減速的幅度 0..1（0.5 = 走路速度剩一半）；0 = 沒有減速
  slowLeft: number; // 減速剩餘秒數
  rootLeft: number; // 定身剩餘秒數：期間不移動、不攻擊、不會被推動
  vulnLeft: number; // 易傷剩餘秒數：期間受到的傷害增加
}

export interface Nest {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  spawnTimer: number;
  spawnIndex: number;
  spreadAcc: number;
  noSpawnLeft: number; // 禁止生怪剩餘秒數（藤蔓牢籠）：期間不生怪，照常蔓延
  stallLeft: number; // 停擺剩餘秒數（深根穿刺）：期間不蔓延也不生怪
}

/**
 * 彈體。drop = 噴壺的水滴；balloon = 拋物線水球（地面位置直線移動，落地才結算）。
 * falling = 從空中直直落下（豪雨），fromUlt = 大絕產生的，淨化不集氣。
 */
export type ProjectileKind = 'drop' | 'spritz' | 'balloon' | 'jet' | 'bubble';

export interface Projectile {
  id: number;
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  owner: string;
  fromUlt: boolean;
  falling: boolean;
  pierce?: number; // 高壓水彈：還能穿透幾隻怪
  hits?: number[]; // 高壓水彈：已經打過的怪物（不重複打）
  burst?: number; // 高壓水彈：命中處爆出的淨化半徑（大絕強化期間），0 = 沒有
}

/** 自身強化：跟著玩家走，時間到或倒地就結束。torrent = 激流穿透，sprint = 花海疾走。 */
export type BuffKind = 'torrent' | 'sprint';

export interface Buff {
  kind: BuffKind;
  left: number; // 剩餘秒數
  rams?: { id: number; cd: number }[]; // 花海疾走：剛撞過的怪物與再撞的冷卻
}

/** 衝刺：朝 (dx, dy) 單位方向推進，left = 還能衝多遠。hits = 這次衝刺已經打過的怪物。 */
export interface Dash {
  dx: number;
  dy: number;
  left: number;
  hits?: number[];
}

/** 場地效果：放在地上、持續一段時間的東西。擁有者倒地或離開後照常進行到結束。rain = 豪雨，fog = 晨霧。 */
export type ZoneKind = 'rain' | 'fog';

export interface Zone {
  id: number;
  kind: ZoneKind;
  x: number;
  y: number;
  r: number;
  left: number; // 剩餘秒數
  owner: string;
  spawned: number; // 豪雨：已經落下幾顆水球；晨霧：已經淨化了幾處地面
}

/** 召喚物的種類。目前只有向日葵哨兵。 */
export type SummonKind = 'sunflower';

/**
 * 召喚物：放在場上、有血量和剩餘時間的幫手。怪物在仇恨範圍內會優先攻擊它。
 * 擁有者倒地或斷線後照常存在；擁有者斷線後，它的擊殺和淨化不記給任何人。
 */
export interface Summon {
  id: number;
  kind: SummonKind;
  x: number;
  y: number;
  hp: number;
  left: number; // 剩餘秒數
  owner: string;
  aim: number; // 最後一次瞄準的方向
  firing: boolean; // 這一格有沒有目標可以噴
  fireCd: number; // 下一發的倒數
  auraCd: number; // 下一次淨化周圍的倒數
}

export interface Spore {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

export type GameEvent =
  | { type: 'ult'; x: number; y: number; by: string; weapon: WeaponId; angle: number }
  | { type: 'enemyKilled'; x: number; y: number; kind: EnemyKind }
  | { type: 'nestDestroyed'; x: number; y: number }
  | { type: 'playerDown'; id: string; x: number; y: number }
  | { type: 'playerRespawn'; id: string }
  | { type: 'playerHurt'; id: string }
  | { type: 'enemyHit'; x: number; y: number }
  | { type: 'sporeLand'; x: number; y: number }
  | { type: 'sporeShot'; x: number; y: number }
  | { type: 'sporeBlown'; x: number; y: number } // 孢子被吹葉機吹散
  | { type: 'vines'; x: number; y: number; r: number } // 藤蔓牢籠的落點
  | { type: 'dashNest'; x: number; y: number } // 衝刺撞到巢穴
  | { type: 'healed'; id: string; by: string; x: number; y: number } // 露珠水泡補給了隊友
  | { type: 'blessed'; id: string; x: number; y: number } // 被甘霖補滿
  | { type: 'summonGone'; kind: SummonKind; x: number; y: number; killed: boolean } // 召喚物被打死（killed）或時間到消失
  | { type: 'enemySpawn'; x: number; y: number }
  | { type: 'shot'; by: string; weapon: WeaponId; x: number; y: number; a: number }
  | { type: 'splash'; x: number; y: number; r: number }
  | { type: 'end' };

export interface PlayerResult extends PlayerSlot {
  stats: PlayerStats;
}

export interface MatchResult {
  coverage: number;
  stars: number;
  cleared: boolean;
  players: PlayerResult[];
}

export interface GameState {
  tick: number;
  timeLeft: number;
  phase: 'playing' | 'ended';
  map: MapDef;
  ground: Ground;
  players: Player[];
  enemies: Enemy[];
  nests: Nest[];
  projectiles: Projectile[];
  zones: Zone[];
  summons: Summon[];
  spores: Spore[];
  events: GameEvent[];
  nextId: number;
  rng: number; // 亂數狀態
  difficulty: { nestHp: number; spread: number; spawnCap: number };
  result: MatchResult | null;
}
