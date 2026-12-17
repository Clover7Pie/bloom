// 房主會話：管理大廳、跑權威模擬、送快照給所有客戶端。
import { APP_VERSION } from '../version';
import { CONFIG, DEFAULT_WEAPON, isWeaponId, type WeaponId } from '../config';
import { createGame, step } from '../sim/sim';
import { summonMaxHp } from '../sim/weapons';
import { IDLE_INPUT, type GameEvent, type GameState, type MatchResult, type PlayerInput, type PlayerSlot, type Projectile } from '../sim/types';
import { encodeCellDiff, round1, sanitizeInput, type HostMsg, type RejectReason, type Snapshot } from './protocol';
import type { HostEndpoint, Link } from './transport';
import type { GameSession, SessionPhase, View } from './view';

const HOST_ID = 'h';

const progressOf = (b: Projectile) => (b.maxLife > 0 ? Math.max(0, Math.min(1, 1 - b.life / b.maxLife)) : 1);
const INPUT_QUEUE_MAX = 8;

interface Remote {
  link: Link;
  id: string | null; // 收到 hello 之前是 null
  queue: PlayerInput[];
  last: PlayerInput;
}

export class HostSession implements GameSession {
  readonly role = 'host';
  phase: SessionPhase = 'lobby';
  lobby: PlayerSlot[];
  readonly selfId = HOST_ID;
  result: MatchResult | null = null;
  readonly closedReason = null;
  game: GameState | null = null;
  onChange: (() => void) | null = null;

  private remotes: Remote[] = [];
  private nextClient = 1;
  private hostTicks = 0;
  private netEvents: GameEvent[] = [];
  private netCells = new Set<number>();
  private localEvents: GameEvent[] = [];
  private localCells: number[] = [];

  constructor(
    private endpoint: HostEndpoint,
    hostName: string,
    private opts: { seed?: number; /** 房主自己的版本號（預設用建置時注入的版本）；測試用來模擬版本不同。 */ version?: string } = {},
  ) {
    this.lobby = [{ id: HOST_ID, name: hostName, color: 0, weapon: DEFAULT_WEAPON }];
    endpoint.onLink((link) => this.accept(link));
  }

  private accept(link: Link) {
    const remote: Remote = { link, id: null, queue: [], last: IDLE_INPUT };
    this.remotes.push(remote);
    link.onMessage((m) => this.receive(remote, m));
    link.onClose(() => this.drop(remote));
  }

  /** 客戶端的訊息不可信：先檢查格式再使用。 */
  private receive(r: Remote, raw: unknown) {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as { t?: unknown; name?: unknown; i?: unknown; w?: unknown; v?: unknown };
    if (msg.t === 'hello') {
      if (r.id) return;
      // 版本不同時雙方的移動預測數值不一致，所以先比對版本再看房間狀態
      if (msg.v !== this.version) return this.reject(r, 'version');
      if (this.phase !== 'lobby') return this.reject(r, 'in-game');
      if (this.lobby.length >= CONFIG.maxPlayers) return this.reject(r, 'full');
      r.id = `c${this.nextClient++}`;
      const used = new Set(this.lobby.map((p) => p.color));
      const color = [0, 1, 2, 3].find((c) => !used.has(c)) ?? 0;
      const name = typeof msg.name === 'string' ? msg.name.trim().slice(0, 12) : '';
      const weapon = isWeaponId(msg.w) ? msg.w : DEFAULT_WEAPON;
      this.lobby.push({ id: r.id, name: name || '園丁', color, weapon });
      this.sendTo(r, { t: 'welcome', you: r.id });
      this.broadcastLobby();
    } else if (msg.t === 'pick' && r.id) {
      if (isWeaponId(msg.w)) this.setWeapon(r.id, msg.w);
    } else if (msg.t === 'input' && r.id && this.phase === 'playing') {
      const input = sanitizeInput(msg.i);
      if (!input) return;
      r.queue.push(input);
      if (r.queue.length > INPUT_QUEUE_MAX) r.queue.shift();
    }
  }

  /** 房主自己在大廳選武器。 */
  pickWeapon(w: WeaponId) {
    this.setWeapon(HOST_ID, w);
  }

  /** 只有在大廳時才能換武器。 */
  private setWeapon(id: string, w: WeaponId) {
    if (this.phase !== 'lobby') return;
    const slot = this.lobby.find((p) => p.id === id);
    if (!slot || slot.weapon === w) return;
    slot.weapon = w;
    this.broadcastLobby();
  }

  private get version(): string {
    return this.opts.version ?? APP_VERSION;
  }

  private reject(r: Remote, reason: RejectReason) {
    this.sendTo(r, reason === 'version' ? { t: 'reject', reason, hostVersion: this.version } : { t: 'reject', reason });
    this.remotes = this.remotes.filter((x) => x !== r);
    // 稍等再關，讓拒絕訊息有時間送達（客戶端收到後也會自己關閉）
    setTimeout(() => r.link.close(), 1000);
  }

  private drop(r: Remote) {
    if (!this.remotes.includes(r)) return;
    this.remotes = this.remotes.filter((x) => x !== r);
    if (!r.id) return;
    this.lobby = this.lobby.filter((p) => p.id !== r.id);
    if (this.game) this.game.players = this.game.players.filter((p) => p.id !== r.id);
    this.broadcastLobby();
  }

  private sendTo(r: Remote, msg: HostMsg) {
    r.link.send(msg);
  }

  private broadcast(msg: HostMsg) {
    for (const r of this.remotes) if (r.id) r.link.send(msg);
  }

  private broadcastLobby() {
    this.broadcast({ t: 'lobby', players: this.lobby, open: this.phase === 'lobby' });
    this.onChange?.();
  }

  start() {
    if (this.phase !== 'lobby') return;
    const seed = this.opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.game = createGame({ players: this.lobby.map((p) => ({ ...p })), seed });
    this.result = null;
    this.hostTicks = 0;
    this.netEvents = [];
    this.netCells.clear();
    this.localEvents = [];
    this.localCells = [];
    for (const r of this.remotes) {
      r.queue = [];
      r.last = IDLE_INPUT;
    }
    this.phase = 'playing';
    this.broadcast({ t: 'start', seed, players: this.lobby });
    this.onChange?.();
  }

  backToLobby() {
    if (this.phase !== 'results') return;
    this.phase = 'lobby';
    this.game = null;
    this.broadcastLobby();
  }

  /** 推進一格模擬。localInput 是房主自己的輸入。 */
  tick(localInput: PlayerInput) {
    const game = this.game;
    if (this.phase !== 'playing' || !game) return;

    const inputs: Record<string, PlayerInput> = { [HOST_ID]: localInput };
    for (const r of this.remotes) {
      if (!r.id) continue;
      const next = r.queue.shift();
      if (next) r.last = next;
      else r.last = { ...r.last, ult: false }; // 沒收到就沿用上一個，但大絕不重複按
      inputs[r.id] = next ?? r.last;
    }
    step(game, inputs);
    this.hostTicks++;

    const events = game.events.splice(0);
    this.localEvents.push(...events);
    this.netEvents.push(...events);
    const cells = game.ground.drainChanges();
    this.localCells.push(...cells);
    for (const c of cells) this.netCells.add(c);

    const ended = game.phase === 'ended';
    const due =
      Math.floor(((this.hostTicks + 1) * CONFIG.snapshotRate) / CONFIG.tickRate) >
      Math.floor((this.hostTicks * CONFIG.snapshotRate) / CONFIG.tickRate);
    if (due || ended) this.broadcast({ t: 'snap', s: this.snapshot(game) });

    if (ended) {
      this.result = game.result;
      this.phase = 'results';
      this.broadcast({ t: 'end', result: game.result! });
      this.onChange?.();
    }
  }

  private snapshot(game: GameState): Snapshot {
    const g = encodeCellDiff(game.ground, [...this.netCells]);
    this.netCells.clear();
    const ev = this.netEvents;
    this.netEvents = [];
    return {
      tick: game.tick,
      timeLeft: round1(game.timeLeft),
      players: game.players.map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        aim: Math.round(p.aim * 100) / 100,
        ba: Math.round(p.beamAim * 1000) / 1000,
        hp: Math.round(p.hp),
        water: Math.round(p.water),
        ult: Math.round(p.ult * 100) / 100,
        sub: p.submerged,
        spr: p.spraying,
        down: p.downed,
        bf: p.buff?.kind ?? null,
        bl: Math.round((p.buff?.left ?? 0) * 1000) / 1000, // 客戶端靠它算出強化在哪一格結束，精度要小於一格
        iv: round1(p.invulnLeft),
        ds: p.dash ? [p.dash.dx, p.dash.dy, p.dash.left] : null,
        rt: round1(p.respawnTimer),
        seq: p.lastSeq,
      })),
      enemies: game.enemies.map((e) => ({ id: e.id, k: e.kind, x: round1(e.x), y: round1(e.y), hp: Math.round(e.hp), sl: Math.round(e.slow * 100) / 100, ro: e.rootLeft > 0 ? 1 : 0, vu: e.vulnLeft > 0 ? 1 : 0 })),
      nests: game.nests.map((n) => ({ id: n.id, hp: Math.round(n.hp), alive: n.alive, ns: round1(n.noSpawnLeft), st: round1(n.stallLeft) })),
      spores: game.spores.map((s) => ({ id: s.id, x: round1(s.x), y: round1(s.y) })),
      balloons: game.projectiles
        .filter((b) => b.kind === 'balloon')
        .map((b) => ({ id: b.id, x: round1(b.x), y: round1(b.y), p: Math.round(progressOf(b) * 100) / 100, f: b.falling ? 1 : 0 })),
      zones: game.zones.map((z) => ({ id: z.id, k: z.kind, x: round1(z.x), y: round1(z.y), r: z.r, l: round1(z.left) })),
      bubbles: game.projectiles.filter((b) => b.kind === 'bubble').map((b) => ({ id: b.id, x: round1(b.x), y: round1(b.y) })),
      summons: game.summons.map((s) => ({ id: s.id, k: s.kind, x: round1(s.x), y: round1(s.y), hp: Math.round(s.hp), l: round1(s.left), a: Math.round(s.aim * 100) / 100, f: s.firing ? 1 : 0, o: s.owner })),
      g,
      ev,
    };
  }

  view(): View | null {
    const game = this.game;
    if (!game) return null;
    return {
      map: game.map,
      ground: game.ground,
      selfId: HOST_ID,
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

  takeChangedCells(): number[] {
    return this.localCells.splice(0);
  }

  drainEvents(): GameEvent[] {
    return this.localEvents.splice(0);
  }

  close() {
    this.phase = 'closed';
    this.endpoint.close();
  }
}
