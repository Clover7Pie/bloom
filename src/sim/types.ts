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
}

export interface Player extends PlayerSlot {
  x: number;
  y: number;
  aim: number;
  hp: number;
  water: number;
  ult: number; // 0..1
  submerged: boolean;
  spraying: boolean;
  downed: boolean;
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
}

export interface Droplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  owner: string;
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
  | { type: 'enemySpawn'; x: number; y: number }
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
  droplets: Droplet[];
  spores: Spore[];
  events: GameEvent[];
  nextId: number;
  rng: number; // 亂數狀態
  difficulty: { nestHp: number; spread: number; spawnCap: number };
  result: MatchResult | null;
}
