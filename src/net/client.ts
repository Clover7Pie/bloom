// 客戶端會話：送輸入給房主、接收快照；自己的角色用預測，其他角色用內插。
import { APP_VERSION } from '../version';
import { CONFIG, type WeaponId } from '../config';
import type { Ground } from '../sim/ground';
import { advanceBuff, movePlayer, speedMulOf, stepDash, type Circle, type Mover } from '../sim/movement';
import { createGame } from '../sim/sim';
import { minWaterToFire, nextBeamAim, summonMaxHp } from '../sim/weapons';
import type { Buff, Dash, GameEvent, GameState, MatchResult, PlayerInput, PlayerSlot } from '../sim/types';
import { applyCellDiff, type HostMsg, type Snapshot } from './protocol';
import type { Link } from './transport';
import type { CloseReason, GameSession, SessionPhase, View, ViewPlayer } from './view';

const TICK_MS = 1000 / CONFIG.tickRate;
const BUFFER_MAX = 12;
const SMOOTH_PER_MS = 0.012; // 預測修正的平滑速度

interface Buffered {
  recv: number;
  snap: Snapshot;
}

export class ClientSession implements GameSession {
  readonly role = 'client';
  phase: SessionPhase = 'connecting';
  lobby: PlayerSlot[] = [];
  selfId: string | null = null;
  result: MatchResult | null = null;
  closedReason: CloseReason | null = null;
  /** 被拒絕的原因是版本不同時，房主的版本號。 */
  hostVersion: string | null = null;
  onChange: (() => void) | null = null;
  /** 每收到一個快照就呼叫（除錯與測試用）。 */
  onSnapshot: ((s: Snapshot) => void) | null = null;

  private mirror: GameState | null = null; // 開局時建立的本地副本（地圖、巢穴、名單）
  private buffer: Buffered[] = [];
  private clockOffset: number | null = null;
  private seq = 0;
  private pending: PlayerInput[] = [];
  private pred: Mover = { x: 0, y: 0, submerged: false, downed: false };
  /** 自己的自身強化：只從快照得知（不預測強化的開始），重播與預測時照房主的規則倒數。 */
  private predBuff: Pick<Buff, 'kind' | 'left'> | null = null;
  /** 自己的衝刺：同樣只從快照得知，重播時用共用的衝刺推進。 */
  private predDash: Dash | null = null;
  private lastInput: PlayerInput | null = null;
  private beamAim = 0; // 自己的水柱角度：本地照房主同樣的規則算，不必等快照
  private smoothX = 0;
  private smoothY = 0;
  private lastViewAt: number | null = null;
  private events: GameEvent[] = [];
  private cells: number[] = [];

  constructor(
    private link: Link,
    name: string,
    private clock: () => number = () => performance.now(),
    weapon?: WeaponId,
    /** 自己的版本號（預設用建置時注入的版本）；測試用來模擬版本不同。 */
    version: string = APP_VERSION,
  ) {
    link.onMessage((m) => this.receive(m as HostMsg));
    link.onClose(() => this.closed(this.closedReason ?? 'host-left'));
    link.send({ t: 'hello', name, v: version, w: weapon });
  }

  /** 在大廳選武器；房主確認後會隨大廳名單廣播回來。 */
  pickWeapon(w: WeaponId) {
    if (this.phase === 'closed') return;
    this.link.send({ t: 'pick', w });
  }

  private selfWeapon(): WeaponId {
    return this.mirror?.players.find((p) => p.id === this.selfId)?.weapon ?? 'can';
  }

  /** 照房主的規則推進自己的水柱角度一格。water = 目前已知的生命水。 */
  private stepBeam(input: PlayerInput, water: number) {
    const weapon = this.selfWeapon();
    const spraying = input.fire && !this.pred.submerged && !this.pred.downed && water >= minWaterToFire(weapon);
    this.beamAim = nextBeamAim(weapon, this.beamAim, input.aim, spraying);
  }

  /** 最新快照裡自己的生命水。 */
  private knownWater(): number {
    return this.buffer.at(-1)?.snap.players.find((p) => p.id === this.selfId)?.water ?? Infinity;
  }

  /** 照房主的順序預測自己移動一格：先倒數強化，再用武器 × 強化的移速倍率移動。 */
  private predictMove(input: PlayerInput, solids: Circle[]) {
    const mirror = this.mirror!;
    if (!this.pred.downed) this.predBuff = advanceBuff(this.predBuff, 1 / CONFIG.tickRate);
    if (this.predDash && !this.pred.downed) {
      stepDash(this.pred, this.predDash, mirror.map, solids, 1 / CONFIG.tickRate);
      if (this.predDash.left <= 0) this.predDash = null;
      return;
    }
    const mul = speedMulOf({ weapon: this.selfWeapon(), buff: this.predBuff });
    movePlayer(this.pred, input, mirror.ground, mirror.map, solids, 1 / CONFIG.tickRate, mul);
  }

  get ground(): Ground | null {
    return this.mirror?.ground ?? null;
  }

  private closed(reason: CloseReason) {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    this.closedReason = reason;
    this.onChange?.();
  }

  private receive(msg: HostMsg) {
    switch (msg.t) {
      case 'welcome':
        this.selfId = msg.you;
        break;
      case 'reject':
        if (msg.reason === 'version') this.hostVersion = msg.hostVersion;
        this.closedReason = msg.reason;
        this.closed(msg.reason);
        this.link.close();
        break;
      case 'lobby':
        this.lobby = msg.players;
        if (this.phase === 'connecting' || (this.phase === 'results' && msg.open)) this.phase = 'lobby';
        this.onChange?.();
        break;
      case 'start':
        this.begin(msg.seed, msg.players);
        break;
      case 'snap':
        this.applySnapshot(msg.s);
        break;
      case 'end':
        this.result = msg.result;
        this.phase = 'results';
        this.onChange?.();
        break;
    }
  }

  private begin(seed: number, players: PlayerSlot[]) {
    this.mirror = createGame({ players, seed });
    this.lobby = players;
    this.buffer = [];
    this.clockOffset = null;
    this.pending = [];
    this.events = [];
    this.cells = [];
    this.result = null;
    const self = this.mirror.players.find((p) => p.id === this.selfId);
    this.pred = { x: self?.x ?? 0, y: self?.y ?? 0, submerged: false, downed: false };
    this.predBuff = null;
    this.predDash = null;
    this.smoothX = this.smoothY = 0;
    this.phase = 'playing';
    this.onChange?.();
  }

  private applySnapshot(s: Snapshot) {
    const mirror = this.mirror;
    if (!mirror) return;
    const now = this.clock();
    applyCellDiff(mirror.ground, s.g);
    for (const c of mirror.ground.drainChanges()) this.cells.push(c);
    for (const e of s.ev) this.events.push(e);
    for (const n of s.nests) {
      const local = mirror.nests.find((x) => x.id === n.id);
      if (local) {
        local.hp = n.hp;
        local.alive = n.alive;
        local.noSpawnLeft = n.ns ?? 0;
        local.stallLeft = n.st ?? 0;
      }
    }

    const sample = now - s.tick * TICK_MS;
    this.clockOffset = this.clockOffset === null ? sample : Math.min(sample, this.clockOffset * 0.95 + sample * 0.05);
    this.buffer.push({ recv: now, snap: s });
    if (this.buffer.length > BUFFER_MAX) this.buffer.shift();

    this.reconcile(s);
    this.onSnapshot?.(s);
  }

  private solids(): Circle[] {
    return (this.mirror?.nests ?? []).filter((n) => n.alive).map((n) => ({ x: n.x, y: n.y, r: CONFIG.nestRadius }));
  }

  /** 以房主的位置為準，重播房主還沒處理的輸入。 */
  private reconcile(s: Snapshot) {
    const me = s.players.find((p) => p.id === this.selfId);
    if (!me || !this.mirror) return;
    const beforeX = this.pred.x;
    const beforeY = this.pred.y;
    this.pending = this.pending.filter((i) => i.seq > me.seq);
    this.pred = { x: me.x, y: me.y, submerged: me.sub, downed: me.down };
    // 剩餘時間對齊到整格，倒數時才會和房主在同一格結束
    this.predBuff = me.bf && !me.down ? { kind: me.bf, left: Math.round(me.bl * CONFIG.tickRate) / CONFIG.tickRate } : null;
    this.predDash = me.ds && !me.down ? { dx: me.ds[0], dy: me.ds[1], left: me.ds[2] } : null;
    this.beamAim = me.ba;
    const solids = this.solids();
    for (const input of this.pending) {
      this.predictMove(input, solids);
      this.stepBeam(input, me.water);
    }
    // 把修正量記成視覺偏移，之後慢慢歸零，避免角色瞬移
    this.smoothX += beforeX - this.pred.x;
    this.smoothY += beforeY - this.pred.y;
    if (Math.hypot(this.smoothX, this.smoothY) > 120) this.smoothX = this.smoothY = 0;
  }

  tick(input: PlayerInput) {
    if (this.phase !== 'playing' || !this.mirror) return;
    const i = { ...input, seq: ++this.seq };
    this.lastInput = i;
    this.link.send({ t: 'input', i });
    this.pending.push(i);
    this.stepBeam(i, this.knownWater());
    this.predictMove(i, this.solids());
  }

  view(nowMs: number): View | null {
    const mirror = this.mirror;
    if (!mirror || !this.selfId) return null;
    const latest = this.buffer.at(-1)?.snap;

    // 預測修正的平滑
    if (this.lastViewAt !== null) {
      const k = Math.exp(-Math.max(0, nowMs - this.lastViewAt) * SMOOTH_PER_MS);
      this.smoothX *= k;
      this.smoothY *= k;
    }
    this.lastViewAt = nowMs;

    const slotOf = (id: string) => mirror.players.find((p) => p.id === id) ?? this.lobby.find((p) => p.id === id);
    let players: ViewPlayer[];
    if (!latest) {
      players = mirror.players.map((p) => ({ ...p, invulnerable: false, dashing: false }));
    } else {
      const lerp = this.interpolator(nowMs);
      players = latest.players.map((sp) => {
        const slot = slotOf(sp.id) ?? { id: sp.id, name: '?', color: 0, weapon: 'can' as const };
        const pos = lerp('p', sp.id, sp.x, sp.y);
        return {
          id: sp.id,
          name: slot.name,
          color: slot.color,
          weapon: slot.weapon,
          x: pos.x,
          y: pos.y,
          aim: sp.aim,
          beamAim: sp.ba,
          hp: sp.hp,
          water: sp.water,
          ult: sp.ult,
          submerged: sp.sub,
          spraying: sp.spr,
          downed: sp.down,
          buff: sp.bf ? { kind: sp.bf, left: sp.bl } : null,
          invulnerable: (sp.iv ?? 0) > 0 || !!sp.ds, // 衝刺途中也無敵
          dashing: !!sp.ds,
          respawnTimer: sp.rt,
        };
      });
    }

    const me = players.find((p) => p.id === this.selfId);
    if (me) {
      me.x = this.pred.x + this.smoothX;
      me.y = this.pred.y + this.smoothY;
      me.submerged = this.pred.submerged;
      if (this.lastInput) {
        me.aim = this.lastInput.aim;
        me.spraying = this.lastInput.fire && !me.submerged && !me.downed && me.water >= minWaterToFire(me.weapon);
        me.beamAim = this.beamAim;
      }
    }

    const lerp = this.interpolator(nowMs);
    return {
      map: mirror.map,
      ground: mirror.ground,
      selfId: this.selfId,
      players,
      enemies: (latest?.enemies ?? []).map((e) => ({ id: e.id, kind: e.k, hp: e.hp, slow: e.sl ?? 0, rooted: e.ro === 1, vulnerable: e.vu === 1, ...lerp('e', e.id, e.x, e.y) })),
      nests: mirror.nests.map((n) => ({ id: n.id, x: n.x, y: n.y, hp: n.hp, maxHp: n.maxHp, alive: n.alive, noSpawn: n.alive && n.noSpawnLeft > 0, stalled: n.alive && n.stallLeft > 0 })),
      spores: (latest?.spores ?? []).map((s) => ({ id: s.id, ...lerp('s', s.id, s.x, s.y) })),
      balloons: (latest?.balloons ?? []).map((b) => ({ id: b.id, progress: b.p, falling: b.f === 1, ...lerp('b', b.id, b.x, b.y) })),
      zones: (latest?.zones ?? []).map((z) => ({ id: z.id, kind: z.k, x: z.x, y: z.y, r: z.r, left: z.l })),
      bubbles: (latest?.bubbles ?? []).map((b) => ({ id: b.id, ...lerp('u', b.id, b.x, b.y) })),
      summons: (latest?.summons ?? []).map((s) => ({ id: s.id, kind: s.k, x: s.x, y: s.y, hp: s.hp, maxHp: summonMaxHp(s.k), left: s.l, aim: s.a, firing: s.f === 1, owner: s.o })),
      timeLeft: latest?.timeLeft ?? mirror.timeLeft,
    };
  }

  /** 回傳一個函式：給實體 id 與最新位置，算出內插延遲後的位置。 */
  private interpolator(nowMs: number) {
    const buf = this.buffer;
    if (buf.length < 2 || this.clockOffset === null) return (_k: string, _id: string | number, x: number, y: number) => ({ x, y });
    const renderTick = (nowMs - CONFIG.interpDelayMs - this.clockOffset) / TICK_MS;
    let a = buf[0].snap;
    let b = buf[0].snap;
    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i].snap.tick <= renderTick && buf[i + 1].snap.tick >= renderTick) {
        a = buf[i].snap;
        b = buf[i + 1].snap;
        break;
      }
      if (buf[i + 1].snap.tick < renderTick) a = b = buf[i + 1].snap;
    }
    const span = b.tick - a.tick;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTick - a.tick) / span)) : 0;
    const find = (s: Snapshot, kind: string, id: string | number) =>
      kind === 'p'
        ? s.players.find((p) => p.id === id)
        : kind === 'e'
          ? s.enemies.find((e) => e.id === id)
          : kind === 'b'
            ? s.balloons.find((b) => b.id === id)
            : kind === 'u'
              ? (s.bubbles ?? []).find((b) => b.id === id)
              : s.spores.find((x) => x.id === id);
    return (kind: string, id: string | number, x: number, y: number) => {
      const pa = find(a, kind, id);
      const pb = find(b, kind, id);
      if (!pa || !pb) return { x, y };
      return { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
    };
  }

  takeChangedCells(): number[] {
    return this.cells.splice(0);
  }

  drainEvents(): GameEvent[] {
    return this.events.splice(0);
  }

  close() {
    this.closedReason = this.closedReason ?? 'host-left';
    this.phase = 'closed';
    this.link.close();
  }
}
