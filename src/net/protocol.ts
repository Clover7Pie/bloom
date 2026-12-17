// 房主與客戶端之間的訊息格式。PeerJS 用 JSON 序列化傳送。
import { CONFIG, type WeaponId } from '../config';
import { PURIFIED, type Ground } from '../sim/ground';
import type { BuffKind, EnemyKind, GameEvent, MatchResult, PlayerInput, PlayerSlot, SummonKind, ZoneKind } from '../sim/types';

// ── 地面變化 ──

/** p = 變成淨化地的格子，w = 變回枯土的格子；兩者都是排序後的差值編碼。 */
export interface CellDiff {
  p: number[];
  w: number[];
}

function deltaEncode(sorted: number[]): number[] {
  const out: number[] = [];
  let prev = 0;
  for (const v of sorted) {
    out.push(v - prev);
    prev = v;
  }
  return out;
}

function deltaDecode(deltas: number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const d of deltas) {
    acc += d;
    out.push(acc);
  }
  return out;
}

/** 依目前地面狀態，把有變化的格子編碼成要傳出去的資料。 */
export function encodeCellDiff(ground: Ground, changed: number[]): CellDiff {
  const p: number[] = [];
  const w: number[] = [];
  for (const i of changed) (ground.cells[i] === PURIFIED ? p : w).push(i);
  p.sort((a, b) => a - b);
  w.sort((a, b) => a - b);
  return { p: deltaEncode(p), w: deltaEncode(w) };
}

export function applyCellDiff(ground: Ground, diff: CellDiff): void {
  for (const i of deltaDecode(diff.p)) ground.setIndex(i, PURIFIED);
  for (const i of deltaDecode(diff.w)) ground.setIndex(i, 0);
}

// ── 房號 ──

const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
}

export function roomPeerId(code: string): string {
  return CONFIG.roomPrefix + code;
}

/** 從使用者輸入（房號、完整 ID 或分享網址）取出 6 碼房號；無效時回傳 null。 */
export function parseRoomInput(raw: string): string | null {
  let text = raw.trim();
  const fromUrl = /[?&]room=([^&#\s]+)/i.exec(text);
  if (fromUrl) {
    try {
      text = decodeURIComponent(fromUrl[1]);
    } catch {
      return null;
    }
  }
  text = text.toUpperCase();
  const prefix = CONFIG.roomPrefix.toUpperCase();
  if (text.startsWith(prefix)) text = text.slice(prefix.length);
  return /^[A-HJKMNP-Z2-9]{6}$/.test(text) ? text : null;
}

// ── 訊息 ──

export interface PlayerSnap {
  id: string;
  x: number;
  y: number;
  aim: number;
  ba: number; // 水柱實際角度
  hp: number;
  water: number;
  ult: number;
  sub: boolean;
  spr: boolean;
  down: boolean;
  bf: BuffKind | null; // 自身強化
  bl: number; // 自身強化剩餘秒數
  iv: number; // 無敵剩餘秒數
  ds: [number, number, number] | null; // 衝刺：方向 x、方向 y、剩餘距離（客戶端重播要用，不取整）
  rt: number; // 復活倒數
  seq: number; // 房主已處理到的輸入序號
}

export interface EnemySnap {
  id: number;
  k: EnemyKind;
  x: number;
  y: number;
  hp: number;
  sl: number; // 減速幅度 0..1，0 = 沒有減速
  ro: 0 | 1; // 定身中
  vu: 0 | 1; // 易傷中
}

export interface NestSnap {
  id: number;
  hp: number;
  alive: boolean;
  ns: number; // 禁止生怪剩餘秒數
  st: number; // 停擺剩餘秒數
}

export interface SporeSnap {
  id: number;
  x: number;
  y: number;
}

/** 水球：p = 飛行進度 0..1，f = 1 代表從空中落下（豪雨）。 */
export interface BalloonSnap {
  id: number;
  x: number;
  y: number;
  p: number;
  f: 0 | 1;
}

export interface ZoneSnap {
  id: number;
  k: ZoneKind;
  x: number;
  y: number;
  r: number;
  l: number; // 剩餘秒數
}

/** 召喚物：a = 噴水方向，f = 這一格有沒有在噴，o = 擁有者。 */
export interface SummonSnap {
  id: number;
  k: SummonKind;
  x: number;
  y: number;
  hp: number;
  l: number; // 剩餘秒數
  a: number;
  f: 0 | 1;
  o: string;
}

export interface Snapshot {
  tick: number;
  timeLeft: number;
  players: PlayerSnap[];
  enemies: EnemySnap[];
  nests: NestSnap[];
  spores: SporeSnap[];
  balloons: BalloonSnap[];
  bubbles: SporeSnap[]; // 露珠水泡（只要位置）
  zones: ZoneSnap[];
  summons: SummonSnap[];
  g: CellDiff;
  ev: GameEvent[];
}

export type RejectReason = 'full' | 'in-game' | 'version';

/** hello 的 v 是客戶端的版本號；房主比對不同就拒絕。 */
export type ClientMsg = { t: 'hello'; name: string; v: string; w?: WeaponId } | { t: 'input'; i: PlayerInput } | { t: 'pick'; w: WeaponId };

export type HostMsg =
  | { t: 'welcome'; you: string }
  | { t: 'reject'; reason: Exclude<RejectReason, 'version'> }
  | { t: 'reject'; reason: 'version'; hostVersion: string } // 版本不同：帶上房主的版本號
  | { t: 'lobby'; players: PlayerSlot[]; open: boolean } // open = 房主在大廳（可以準備下一場）
  | { t: 'start'; seed: number; players: PlayerSlot[] }
  | { t: 'snap'; s: Snapshot }
  | { t: 'end'; result: MatchResult };

export const round1 = (v: number) => Math.round(v * 10) / 10;

const finite = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const AIM_DIST_MAX = 4000;

/** 把客戶端送來（不可信）的輸入整理成合法的 PlayerInput；格式不對回傳 null。 */
export function sanitizeInput(raw: unknown): PlayerInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    seq: Math.max(0, Math.floor(finite(r.seq))),
    mx: clamp1(finite(r.mx)),
    my: clamp1(finite(r.my)),
    aim: finite(r.aim),
    aimDist: Math.max(0, Math.min(AIM_DIST_MAX, finite(r.aimDist))),
    fire: r.fire === true,
    sub: r.sub === true,
    ult: r.ult === true,
  };
}
