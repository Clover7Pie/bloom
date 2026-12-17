// 進入點：串起畫面流程、固定頻率的模擬、繪製迴圈與音效。
import { AudioEngine, hasSprayLoop } from './client/audio';
import { Hud } from './client/hud';
import { InputController } from './client/input';
import { Renderer } from './client/renderer';
import { CONFIG, DEFAULT_WEAPON, isWeaponId, type WeaponId } from './config';
import { ClientSession } from './net/client';
import { HostSession } from './net/host';
import { hostRoom, joinRoom, PeerError } from './net/peerTransport';
import { parseRoomInput } from './net/protocol';
import type { CloseReason, GameSession, SessionPhase, ViewPlayer } from './net/view';
import { Screens } from './ui/screens';
import { APP_VERSION } from './version';

const TICK_MS = 1000 / CONFIG.tickRate;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const muteBtn = document.getElementById('mute') as HTMLButtonElement;
const renderer = new Renderer(canvas);
const hud = new Hud(renderer);
const input = new InputController(canvas);
const audio = new AudioEngine();
const screens = new Screens();

let session: GameSession | null = null;
let roomCode = '';
let viewingResults = false;
let lastPhase: SessionPhase | null = null;
let connectToken = 0;
let selfScreen: { x: number; y: number } | null = null;
let lastSelf: ViewPlayer | null = null;
let wasSubmerged = false;
let rushShown = false;

const CLOSE_TEXT: Record<Exclude<CloseReason, 'version'>, string> = {
  'host-left': '房主已離開，回到主選單。',
  full: '房間已滿（最多 4 人）。',
  'in-game': '這個房間正在遊戲中，請等下一場再加入。',
  error: '連線中斷了。',
};

/** 連線關閉後要在標題畫面顯示的提示。 */
function closeText(s: GameSession): string {
  const reason = s.closedReason ?? 'error';
  if (reason !== 'version') return CLOSE_TEXT[reason];
  const hostVersion = s instanceof ClientSession ? s.hostVersion : null;
  return `房主的版本是 v${hostVersion ?? '?'}，你的是 v${APP_VERSION}，請重新整理頁面。`;
}

function urlRoom(): string | null {
  return parseRoomInput(new URLSearchParams(location.search).get('room') ?? '');
}

function setUrlRoom(code: string | null) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

function rememberName(name: string) {
  localStorage.setItem('bloom-name', name.slice(0, 12));
}

/** 上次選的武器；第一次預設噴壺。 */
function savedWeapon(): WeaponId {
  const w = localStorage.getItem('bloom-weapon');
  return isWeaponId(w) ? w : DEFAULT_WEAPON;
}

function inviteLink(code: string) {
  return `${location.origin}${location.pathname}?room=${code}`;
}

function errorText(e: unknown) {
  return e instanceof PeerError ? e.message : '連線失敗，請再試一次。';
}

// ── 畫面流程 ──

function showTitle(message?: string) {
  session = null;
  roomCode = '';
  viewingResults = false;
  lastPhase = null;
  input.enabled = false;
  audio.setSpraying(false);
  audio.setRush(false);
  audio.playTrack('menu');
  canvas.classList.add('hidden');
  screens.title({
    name: localStorage.getItem('bloom-name') ?? '',
    room: urlRoom(),
    onCreate: (name) => void createRoom(name),
    onJoin: (name, code) => void joinRoomFlow(name, code),
  });
  if (message) screens.toast(message);
}

async function createRoom(name: string) {
  rememberName(name);
  audio.unlock();
  audio.click();
  const token = ++connectToken;
  screens.connecting('正在建立房間…', () => {
    connectToken++;
    showTitle();
  });
  try {
    const { code, endpoint } = await hostRoom();
    if (token !== connectToken) return endpoint.close();
    roomCode = code;
    setUrlRoom(null);
    const host = new HostSession(endpoint, name);
    host.pickWeapon(savedWeapon());
    attach(host);
  } catch (e) {
    if (token === connectToken) showTitle(errorText(e));
  }
}

async function joinRoomFlow(name: string, raw: string) {
  const code = parseRoomInput(raw);
  if (!code) {
    screens.toast('房號是 6 碼英文和數字喔。');
    return;
  }
  rememberName(name);
  audio.unlock();
  audio.click();
  const token = ++connectToken;
  screens.connecting(`正在連線到房間 ${code}…`, () => {
    connectToken++;
    showTitle();
  });
  try {
    const link = await joinRoom(code);
    if (token !== connectToken) return link.close();
    roomCode = code;
    setUrlRoom(code);
    attach(new ClientSession(link, name, undefined, savedWeapon()));
  } catch (e) {
    if (token === connectToken) showTitle(errorText(e));
  }
}

function attach(s: GameSession) {
  session = s;
  lastPhase = null;
  s.onChange = sync;
  sync();
}

function leave() {
  audio.click();
  // 先拔掉回呼：關閉連線時觸發的狀態變更不該再更新畫面（否則會誤報「連線中斷」）
  const s = session;
  session = null;
  if (s) {
    s.onChange = null;
    s.close();
  }
  setUrlRoom(null);
  showTitle();
}

function sync() {
  const s = session;
  if (!s) return;
  const phase = s.phase;
  const changed = phase !== lastPhase;
  lastPhase = phase;

  if (phase === 'closed') {
    showTitle(closeText(s));
    return;
  }
  if (phase === 'connecting') {
    screens.connecting('等待房主回應…', leave);
    return;
  }
  if (phase === 'playing') {
    if (changed) enterMatch();
    return;
  }

  input.enabled = false;
  audio.setSpraying(false);
  audio.setRush(false);
  if (phase === 'results' && changed) {
    viewingResults = true;
    audio.endJingle(!!s.result?.cleared);
    audio.playTrack('menu');
  }
  if (viewingResults && s.result) showResults(s);
  else showLobby(s);
}

function enterMatch() {
  viewingResults = false;
  rushShown = false;
  wasSubmerged = false;
  screens.hide();
  canvas.classList.remove('hidden');
  hud.reset();
  input.reset();
  input.enabled = true;
  audio.playTrack('match');
  audio.start();
  hud.banner('開始淨化！', '#c8ff9a', '把枯土噴成草地，拆掉枯萎之巢！', 2.6);
}

function showLobby(s: GameSession) {
  canvas.classList.add('hidden');
  audio.playTrack('menu');
  screens.lobby({
    code: roomCode,
    players: s.lobby,
    selfId: s.selfId,
    hostId: 'h',
    isHost: s instanceof HostSession,
    onStart: () => {
      audio.click();
      if (s instanceof HostSession) s.start();
    },
    onLeave: leave,
    onCopyCode: () => copy(roomCode, '已複製房號！'),
    onCopyLink: () => copy(inviteLink(roomCode), '已複製邀請連結！'),
    onPick: (w) => {
      audio.click();
      localStorage.setItem('bloom-weapon', w);
      s.pickWeapon(w);
    },
  });
}

function showResults(s: GameSession) {
  const isHost = s instanceof HostSession;
  screens.results({
    result: s.result!,
    selfId: s.selfId,
    note: isHost ? null : s.phase === 'lobby' ? '房主已經回到大廳了。' : '等房主決定要不要再來一場。',
    againLabel: '再來一場',
    onAgain: () => {
      audio.click();
      viewingResults = false;
      if (s instanceof HostSession) s.backToLobby();
      sync();
    },
    onLeave: leave,
  });
}

function copy(text: string, ok: string) {
  audio.click();
  // 非 https 環境（例如區網 http）沒有剪貼簿 API，直接把內容顯示出來
  if (!navigator.clipboard) {
    screens.toast(text, 6000);
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => screens.toast(ok, 2000),
    () => screens.toast(text, 6000),
  );
}

// ── 固定頻率模擬（放在 Worker 計時，背景分頁也不會被降速太多）──

const ticker = new Worker(
  URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${TICK_MS / 2});`], { type: 'text/javascript' })),
);
let tickAcc = 0;
let tickLast = performance.now();
ticker.onmessage = () => {
  const now = performance.now();
  tickAcc += now - tickLast;
  tickLast = now;
  let n = 0;
  while (tickAcc >= TICK_MS && n < 5) {
    tickAcc -= TICK_MS;
    fixedTick();
    n++;
  }
  if (tickAcc > TICK_MS * 5) tickAcc = 0;
};

function fixedTick() {
  const s = session;
  if (!s || s.phase !== 'playing') return;
  const inp = input.sample(selfScreen, renderer.scale);
  if (inp.fire && lastSelf && !lastSelf.submerged && !lastSelf.downed && lastSelf.water < CONFIG.waterPerDroplet) hud.noteDry();
  s.tick(inp);
  // 分頁在背景時不會繪製：照樣更新地面圖層，事件直接丟掉，避免切回來時一次爆發
  if (document.hidden) {
    renderer.markCells(s.takeChangedCells());
    s.drainEvents();
  }
}

// ── 繪製迴圈 ──

let lastFrame = performance.now();
function frame(now: number) {
  try {
    drawFrame(now);
  } catch (e) {
    console.error(e); // 單一幀出錯不能讓整個繪製迴圈停掉
  }
  requestAnimationFrame(frame);
}

function drawFrame(now: number) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const s = session;
  const showing = s && (s.phase === 'playing' || (viewingResults && s.phase !== 'closed'));
  const view = showing ? s.view(now) : null;
  if (s && view) {
    renderer.markCells(s.takeChangedCells());
    const events = s.drainEvents();
    renderer.handleEvents(events, view.selfId);
    audio.events(events, view.selfId, { x: renderer.camX, y: renderer.camY });
    for (const e of events) {
      if (e.type === 'nestDestroyed') {
        const left = view.nests.filter((n) => n.alive).length;
        hud.banner('巢穴淨化成功！', '#c8ff9a', left > 0 ? `還剩 ${left} 個枯萎之巢` : '所有巢穴都拆掉了！');
      }
    }
    const ptr = input.pointer;
    renderer.aimWorld = s.phase === 'playing' ? renderer.toWorld(ptr.x, ptr.y) : null;
    renderer.render(view, dt);
    const self = view.players.find((p) => p.id === view.selfId) ?? null;
    lastSelf = self;
    selfScreen = self ? renderer.toScreen(self.x, self.y) : null;
    if (s.phase === 'playing') {
      hud.render(view, dt);
      if (self?.submerged && !wasSubmerged) audio.submerge();
      wasSubmerged = !!self?.submerged;
      audio.setSpraying(!!self?.spraying && hasSprayLoop(self.weapon), self?.weapon);
      if (!rushShown && view.timeLeft <= CONFIG.finalRushSeconds) {
        rushShown = true;
        hud.banner('最後 30 秒！', '#ffd84a', '衝刺！');
        audio.rushAlert();
        audio.setRush(true);
      }
    }
  } else {
    // 不在對局中時，持續把佇列清空，避免累積
    s?.takeChangedCells();
    s?.drainEvents();
  }
}
requestAnimationFrame(frame);

// ── 其他 ──

const unlock = () => audio.unlock();
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', (e) => {
  unlock();
  if (e.key.toLowerCase() === 'm' && !(e.target instanceof HTMLInputElement)) toggleMute();
});
function toggleMute() {
  const muted = audio.toggleMute();
  muteBtn.textContent = muted ? '🔇' : '🔊';
}
muteBtn.textContent = audio.muted ? '🔇' : '🔊';
muteBtn.addEventListener('click', toggleMute);
window.addEventListener('pagehide', () => session?.close());

showTitle();
