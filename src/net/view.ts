// 畫面需要的資料：房主直接從模擬狀態取，客戶端從快照內插與預測組出來。
import type { WeaponId } from '../config';
import type { Ground } from '../sim/ground';
import type { MapDef } from '../sim/map';
import type { Buff, EnemyKind, GameEvent, GameState, MatchResult, PlayerInput, PlayerSlot, Projectile, SummonKind, ZoneKind } from '../sim/types';
import { summonMaxHp } from '../sim/weapons';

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

/** 彈體飛行的進度 0..1（水球畫拋物線用）。 */
export const progressOf = (b: Projectile) => (b.maxLife > 0 ? Math.max(0, Math.min(1, 1 - b.life / b.maxLife)) : 1);

/** 從模擬狀態組出畫面需要的資料。房主的會話和武器示範共用；selfId 是鏡頭跟隨與閃紅的那個玩家。 */
export function buildView(game: GameState, selfId: string): View {
  return {
    map: game.map,
    ground: game.ground,
    selfId,
    players: game.players.map((p) => ({ ...p, buff: p.buff ? { ...p.buff } : null, invulnerable: p.invulnLeft > 0 || p.dash !== null, dashing: p.dash !== null })),
    enemies: game.enemies.map((e) => ({ id: e.id, kind: e.kind, x: e.x, y: e.y, hp: e.hp, slow: e.slow, rooted: e.rootLeft > 0, vulnerable: e.vulnLeft > 0 })),
    nests: game.nests.map((n) => ({ id: n.id, x: n.x, y: n.y, hp: n.hp, maxHp: n.maxHp, alive: n.alive, noSpawn: n.alive && n.noSpawnLeft > 0, stalled: n.alive && n.stallLeft > 0 })),
    spores: game.spores.map((s) => ({ id: s.id, x: s.x, y: s.y })),
    balloons: game.projectiles
      .filter((b) => b.kind === 'balloon')
      .map((b) => ({ id: b.id, x: b.x, y: b.y, progress: progressOf(b), falling: b.falling })),
    zones: game.zones.map((z) => ({ id: z.id, kind: z.kind, x: z.x, y: z.y, r: z.r, left: z.left })),
    bubbles: game.projectiles.filter((b) => b.kind === 'bubble').map((b) => ({ id: b.id, x: b.x, y: b.y })),
    summons: game.summons.map((s) => ({ id: s.id, kind: s.kind, x: s.x, y: s.y, hp: s.hp, maxHp: summonMaxHp(s.kind), left: s.left, aim: s.aim, firing: s.firing, owner: s.owner })),
    timeLeft: game.timeLeft,
  };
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
