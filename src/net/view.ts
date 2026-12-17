// 畫面需要的資料：房主直接從模擬狀態取，客戶端從快照內插與預測組出來。
import type { WeaponId } from '../config';
import type { Ground } from '../sim/ground';
import type { MapDef } from '../sim/map';
import type { Buff, EnemyKind, GameEvent, MatchResult, PlayerInput, PlayerSlot, SummonKind, ZoneKind } from '../sim/types';

export interface ViewPlayer extends PlayerSlot {
  x: number;
  y: number;
  aim: number;
  beamAim: number;
  hp: number;
  water: number;
  ult: number;
  submerged: boolean;
  spraying: boolean;
  downed: boolean;
  buff: Buff | null;
  invulnerable: boolean;
  dashing: boolean;
  respawnTimer: number;
}

export interface ViewEnemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  slow: number; // 減速幅度 0..1，0 = 沒有減速
  rooted: boolean;
  vulnerable: boolean;
}

export interface ViewNest {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  noSpawn: boolean; // 被藤蔓牢籠禁止生怪
  stalled: boolean; // 被深根穿刺撞到而停擺
}

export interface ViewBalloon {
  id: number;
  x: number;
  y: number;
  progress: number; // 0..1
  falling: boolean;
}

export interface ViewZone {
  id: number;
  kind: ZoneKind;
  x: number;
  y: number;
  r: number;
  left: number;
}

export interface ViewSummon {
  id: number;
  kind: SummonKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  left: number;
  aim: number;
  firing: boolean;
  owner: string;
}

export interface View {
  map: MapDef;
  ground: Ground;
  selfId: string;
  players: ViewPlayer[];
  enemies: ViewEnemy[];
  nests: ViewNest[];
  spores: { id: number; x: number; y: number }[];
  balloons: ViewBalloon[];
  bubbles: { id: number; x: number; y: number }[]; // 露珠水泡
  zones: ViewZone[];
  summons: ViewSummon[];
  timeLeft: number;
}

export type SessionPhase = 'connecting' | 'lobby' | 'playing' | 'results' | 'closed';
export type CloseReason = 'host-left' | 'full' | 'in-game' | 'version' | 'error';

/** 介面層只透過這個介面操作連線，不管自己是房主還是客戶端。 */
export interface GameSession {
  readonly role: 'host' | 'client';
  readonly phase: SessionPhase;
  readonly lobby: PlayerSlot[];
  readonly selfId: string | null;
  readonly result: MatchResult | null;
  readonly closedReason: CloseReason | null;
  /** 階段或大廳名單改變時呼叫。 */
  onChange: (() => void) | null;
  tick(input: PlayerInput): void;
  /** 在大廳選武器（不在大廳時無效）。 */
  pickWeapon(w: WeaponId): void;
  view(nowMs: number): View | null;
  /** 取出自上次以來有變化的地面格子（給畫面更新用）。 */
  takeChangedCells(): number[];
  drainEvents(): GameEvent[];
  close(): void;
}
