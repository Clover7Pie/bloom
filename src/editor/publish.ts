// 發布流程：與 Vite、Node 都無關，檔案讀寫、指令執行、吞吐量量測、時鐘都由外面注入，測試換成假的。
//
// 發布預覽（GET）：比對「上次提交（HEAD）」與「磁碟上目前」的設定檔、版面檔，列出改了什麼，並附上前置檢查結果。
// 發布（POST）：前置檢查 → 跑測試 → 版本號 +0.0.1 → 更新紀錄 → git add → git commit → git push。
// 任何一步失敗就停下來，把這次發布改動的版本號與更新紀錄還原。

import { findNode, listLeaves, ConfigSyntaxError, type ValueNode } from './configSource';
import { SCREEN_BLOCKS, getBlockConfig, type BlockConfig, type LayoutFile, type LayoutScreen } from '../ui/layout';

export const PUBLISH_PREVIEW_PATH = '/__editor/api/publish/preview';
export const PUBLISH_PATH = '/__editor/api/publish';

const CONFIG_FILE = 'src/config.ts';
const LAYOUT_FILE = 'src/ui/layout.json';
const PACKAGE_FILE = 'package.json';
const LOCK_FILE = 'package-lock.json';
const CHANGELOG_FILE = 'CHANGELOG.md';
/** 一次發布的 commit 只能包含這 5 個檔案。 */
export const PUBLISH_FILES: readonly string[] = [CONFIG_FILE, LAYOUT_FILE, PACKAGE_FILE, LOCK_FILE, CHANGELOG_FILE];
/** 未提交的修改只允許出現在這兩個檔案。 */
const ALLOWED_DIRTY: readonly string[] = [CONFIG_FILE, LAYOUT_FILE];
/** 比對數值的頂層常數。 */
const VALUE_ROOTS: readonly string[] = ['CONFIG', 'WEAPONS'];
/** 用目前的 node 直接執行 vitest（不經 shell，Windows 上也能跑）。 */
const VITEST_ENTRY = 'node_modules/vitest/vitest.mjs';
const NONE = '（無）';
const CO_AUTHOR = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
const CHANGELOG_TITLE = '# 更新紀錄';

/** 各步驟的逾時（毫秒）。push 可能卡在登入視窗、測試可能卡住，都不能讓排隊的請求永遠等下去。 */
export const TEST_TIMEOUT_MS = 5 * 60 * 1000;
export const PUSH_TIMEOUT_MS = 2 * 60 * 1000;
export const GIT_TIMEOUT_MS = 30 * 1000;
/** 更新紀錄與套件檔不能有任何未提交的狀態（含未追蹤）：它們會被這次 commit 一起帶進去。 */
const PROTECTED_FILES: readonly string[] = [CHANGELOG_FILE, PACKAGE_FILE, LOCK_FILE];

const SCREEN_LABELS: Record<LayoutScreen, string> = { hud: '對局畫面', title: '標題畫面', lobby: '大廳', results: '結算畫面' };

// ── 型別 ──

export interface RunResult {
  code: number;
  output: string;
  /** 超過逾時時間被終止（此時 code 是 -1） */
  timedOut?: boolean;
}

/** 執行指令的選項：timeoutMs 內沒結束就終止它，回傳 timedOut: true。 */
export interface RunOptions {
  timeoutMs?: number;
}

/** 一次吞吐量量測的結果：由開發伺服器用「磁碟上最新的設定」現算。 */
export interface BalanceMeasure {
  /** 噴壺的吞吐量（基準） */
  base: number;
  /** 允許的比例，例如 0.25 = ±25% */
  tolerance: number;
  weapons: { id: string; name: string; value: number }[];
}

/** 發布流程在檔案讀寫、指令執行之外需要的依賴。 */
export interface PublishEnv {
  /** 每次呼叫都要用最新的設定檔重新量測（開發伺服器的模組只載入一次，不能快取）。 */
  measureBalance(): Promise<BalanceMeasure>;
  /** 刪檔：發布前更新紀錄不存在、發布失敗時要把剛建立的更新紀錄刪掉。 */
  removeFile(path: string): Promise<void>;
  /** 執行測試用的 node 執行檔路徑（process.execPath） */
  nodePath: string;
  now(): Date;
}

export interface PublishIO extends PublishEnv {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  run(command: string, args: string[], options?: RunOptions): Promise<RunResult>;
}

export interface ValueChange {
  path: string;
  /** 中文名稱；說明表沒有時是欄位路徑 */
  name: string;
  from: string;
  to: string;
  summary: string;
}

export interface LayoutChange {
  screen: LayoutScreen;
  block: string;
  /** 例如「大廳「武器資訊面板」」 */
  label: string;
  fields: { name: string; from: string; to: string }[];
  summary: string;
}

export interface PublishCheck {
  id: 'branch' | 'files' | 'changes' | 'throughput';
  label: string;
  ok: boolean;
  /** 沒通過時的原因；通過時是空字串 */
  detail: string;
}

export interface PublishPreview {
  ok: true;
  version: string;
  nextVersion: string;
  /** 設定檔與版面檔目前內容的雜湊；發布時要帶回來，內容在預覽之後又被改過就拒絕 */
  fingerprint: string;
  values: ValueChange[];
  layout: LayoutChange[];
  checks: PublishCheck[];
  canPublish: boolean;
}

export type PublishPreviewResult = PublishPreview | { ok: false; error: string };

export type PublishStage = 'precheck' | 'test' | 'write' | 'commit' | 'push';

export type PublishResult =
  | { ok: true; version: string; entry: string; message: string }
  | {
      ok: false;
      stage: PublishStage;
      error: string;
      /** 下一步建議 */
      hint?: string;
      /** stage === 'test'：失敗的測試項目 */
      failedTests?: string[];
      /** 內容與預覽（或檢查）時不一致：HTTP 409 */
      conflict?: boolean;
    };

// ── 小工具 ──

function formatNumber(n: number): string {
  return String(Object.is(n, -0) ? 0 : n);
}

/** 值的顯示文字：數字用數值本身；`(28 * Math.PI) / 180` 這種角度算式顯示成 28°；其他算式用原文。 */
function displayValue(source: string, node: ValueNode): string {
  if (node.kind === 'number' && node.value !== undefined) return formatNumber(node.value);
  const text = source.slice(node.start, node.end);
  const angle = /^\(\s*(-?[\d.]+)\s*\*\s*Math\.PI\s*\)\s*\/\s*180$/.exec(text);
  if (angle) return `${formatNumber(Number(angle[1]))}°`;
  return text;
}

interface Snapshot {
  config: string;
  layout: string;
  fingerprint: string;
}

type LeafMap = Map<string, { kind: ValueNode['kind']; display: string; value?: number }>;

function leafMap(source: string, root: string): LeafMap {
  const map: LeafMap = new Map();
  for (const leaf of listLeaves(source, root)) {
    if (leaf.node.kind !== 'number' && leaf.node.kind !== 'expr') continue;
    map.set(leaf.path.join('.'), { kind: leaf.node.kind, display: displayValue(source, leaf.node), value: leaf.node.value });
  }
  return map;
}

/** 比對兩份設定檔原始文字：依新檔案的順序列出有差異的數值欄位，被移除的欄位接在後面。 */
export function diffValues(head: string, work: string, docs: Readonly<Record<string, { name: string }>>): ValueChange[] {
  const out: ValueChange[] = [];
  for (const root of VALUE_ROOTS) {
    // 檔案裡沒有這個常數（例如很早以前的版本）就當成空的
    const before = hasRoot(head, root) ? leafMap(head, root) : new Map();
    const after = hasRoot(work, root) ? leafMap(work, root) : new Map();
    const add = (path: string, from: string, to: string) => {
      const name = docs[path]?.name ?? path;
      out.push({ path, name, from, to, summary: `${name}：${from} → ${to}` });
    };
    for (const [path, now] of after) {
      const old = before.get(path);
      if (!old) add(path, NONE, now.display);
      else if (old.kind === 'number' && now.kind === 'number' ? old.value !== now.value : old.display !== now.display) add(path, old.display, now.display);
    }
    for (const [path, old] of before) if (!after.has(path)) add(path, old.display, NONE);
  }
  return out;
}

function hasRoot(source: string, root: string): boolean {
  return findNode(source, [root]) !== undefined;
}

function parseLayout(text: string, which: string): LayoutFile {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('內容不是物件');
    return parsed as LayoutFile;
  } catch (e) {
    throw new Error(`${which}的版面檔無法解析：${e instanceof Error ? e.message : e}`);
  }
}

const BLOCK_FIELDS: { key: keyof BlockConfig; name: string }[] = [
  { key: 'anchor', name: '錨點' },
  { key: 'x', name: 'x' },
  { key: 'y', name: 'y' },
  { key: 'scale', name: '縮放' },
];

/** 比對兩份版面檔：每個畫面的每個區塊，用「補上預設值之後的實際設定」比較。 */
export function diffLayout(head: string, work: string): LayoutChange[] {
  const before = parseLayout(head, '上次提交');
  const after = parseLayout(work, '目前');
  const out: LayoutChange[] = [];
  for (const screen of Object.keys(SCREEN_BLOCKS) as LayoutScreen[]) {
    for (const def of SCREEN_BLOCKS[screen]) {
      const a = getBlockConfig(before, screen, def.id);
      const b = getBlockConfig(after, screen, def.id);
      const fields = BLOCK_FIELDS.filter((f) => a[f.key] !== b[f.key]).map((f) => ({
        name: f.name,
        from: String(a[f.key]),
        to: String(b[f.key]),
      }));
      if (fields.length === 0) continue;
      const label = `${SCREEN_LABELS[screen]}「${def.label}」`;
      out.push({ screen, block: def.id, label, fields, summary: `${label}：${fields.map((f) => `${f.name} ${f.from} → ${f.to}`).join('、')}` });
    }
  }
  return out;
}

/** `git status --porcelain` 的輸出 → 有狀態的路徑與是否未追蹤（已忽略的 `!!` 略過）。 */
export function statusEntries(porcelain: string): { path: string; untracked: boolean }[] {
  const out: { path: string; untracked: boolean }[] = [];
  for (const line of porcelain.split(/\r?\n/)) {
    if (line.length < 4 || line.startsWith('!!')) continue;
    const untracked = line.startsWith('??');
    const rest = line.slice(3);
    const names = rest.includes(' -> ') ? rest.split(' -> ') : [rest]; // 更名：兩邊都算
    for (const n of names) out.push({ path: n.replace(/^"(.*)"$/, '$1'), untracked });
  }
  return out;
}

/** 簡單的字串雜湊（FNV-1a 32 位元）加上長度，只用來偵測「內容有沒有變」。 */
export function fingerprintOf(...texts: string[]): string {
  let h = 0x811c9dc5;
  let length = 0;
  for (const text of texts) {
    for (let i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    h = Math.imul(h ^ 0x1f, 0x01000193) >>> 0; // 檔案之間的分隔
    length += text.length;
  }
  return `${length.toString(16)}-${h.toString(16)}`;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** 0.1.0 → 0.1.1；格式不對回傳 null。 */
export function nextPatch(version: string): string | null {
  const m = SEMVER.exec(version);
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : null;
}

function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 更新紀錄的一筆（結尾含一個空行）。 */
export function changelogEntry(version: string, date: string, values: ValueChange[], layout: LayoutChange[]): string {
  const lines = [`## v${version} — ${date}`, ''];
  if (values.length > 0) lines.push('### 數值', '', ...values.map((v) => `- ${v.summary}`), '');
  if (layout.length > 0) lines.push('### UI', '', ...layout.map((l) => `- ${l.summary}`), '');
  return lines.join('\n') + '\n';
}

/** 把新的一筆放在標題下方、其他紀錄之上；沒有更新紀錄（或是空檔）時建立標題。 */
export function prependChangelog(existing: string | null, entry: string): string {
  if (existing === null || existing.trim() === '') return `${CHANGELOG_TITLE}\n\n${entry}`;
  const crlf = existing.includes('\r\n');
  const text = existing.replace(/\r\n/g, '\n');
  const firstEntry = text.startsWith('## ') ? 0 : text.indexOf('\n## ') + 1; // 沒有任何一筆時是 0
  const out = firstEntry > 0 || text.startsWith('## ')
    ? text.slice(0, firstEntry) + entry + text.slice(firstEntry)
    : `${text.replace(/\n*$/, '')}\n\n${entry}`; // 只有標題、還沒有任何一筆
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

/** 把 package.json 與鎖定檔裡的版本欄位換成新版本，其餘文字（格式、縮排）一字不動。 */
export function bumpVersionText(pkg: string, lock: string, next: string): { pkg: string; lock: string } {
  const pkgRe = /^(\s*"version"\s*:\s*")[^"]*(")/m;
  if (!pkgRe.test(pkg)) throw new Error('package.json 找不到 version 欄位');
  const topRe = /^(  "version"\s*:\s*")[^"]*(")/m;
  const rootRe = /("packages"\s*:\s*\{\s*""\s*:\s*\{[^{}]*?"version"\s*:\s*")[^"]*(")/;
  if (!topRe.test(lock) || !rootRe.test(lock)) throw new Error('package-lock.json 找不到頂層的 version 欄位');
  return {
    pkg: pkg.replace(pkgRe, `$1${next}$2`),
    lock: lock.replace(topRe, `$1${next}$2`).replace(rootRe, `$1${next}$2`),
  };
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

/** 從 vitest 的輸出擷取失敗的項目（含 FAIL 的行）；找不到就附上輸出的最後幾行。 */
export function extractFailures(output: string): string[] {
  const lines = stripAnsi(output).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const fails = [...new Set(lines.filter((l) => /\bFAIL\b/.test(l)))].slice(0, 20);
  return fails.length > 0 ? fails : lines.slice(-15);
}

function pushHint(output: string): string {
  const text = output.toLowerCase();
  if (/non-fast-forward|fetch first|\[rejected\]|updates were rejected/.test(text)) return '遠端比本機新，請先 git pull（或 git pull --rebase）把遠端的修改合進來，再重新發布。';
  if (/no upstream|has no upstream/.test(text)) return '目前的分支沒有上游，請先執行 git push -u origin main 設定好，再重新發布。';
  if (/could not resolve host|unable to access|network|timed out|connection/.test(text)) return '連不上遠端，請確認網路連線後重新發布。';
  if (/authentication|permission denied|denied|403|401/.test(text)) return '沒有推送的權限，請確認 git 的登入或存取權杖後重新發布。';
  return '請確認網路與 git 登入狀態；問題排除後可以重新發布（版本號與更新紀錄已還原，設定檔與版面檔的修改還在）。';
}

// ── 發布器 ──

export function createPublisher(io: PublishIO, docs: Readonly<Record<string, { name: string }>>) {
  const git = (...args: string[]) => io.run('git', args, { timeoutMs: args[0] === 'push' ? PUSH_TIMEOUT_MS : GIT_TIMEOUT_MS });

  /** 檔案不存在（ENOENT）回傳 null；其他讀檔錯誤（被鎖住、沒權限…）要往外丟，不能當成「不存在」。 */
  async function readOptional(path: string): Promise<string | null> {
    try {
      return await io.readFile(path);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === 'ENOENT') return null;
      throw e;
    }
  }

  /** 指令失敗時的說明：逾時要講清楚是逾時。 */
  function failureText(res: RunResult, what: string, limit: string): string {
    return res.timedOut ? `${what} 逾時（超過 ${limit}沒有結束），已終止` : res.output.trim();
  }

  async function currentVersion(): Promise<string> {
    const pkg = JSON.parse(await io.readFile(PACKAGE_FILE)) as { version?: unknown };
    if (typeof pkg.version !== 'string' || !SEMVER.test(pkg.version)) throw new Error(`package.json 的版本號格式不對（應為 x.y.z）：${String(pkg.version)}`);
    return pkg.version;
  }

  async function gitShow(path: string): Promise<string> {
    const res = await git('show', `HEAD:${path}`);
    if (res.code !== 0) throw new Error(`讀不到上次提交的 ${path}：${failureText(res, `git show ${path}`, '30 秒')}`);
    return res.output;
  }

  async function checkBalance(): Promise<PublishCheck> {
    const m = await io.measureBalance();
    const label = `每把武器的淨化吞吐量都在噴壺的 ±${Math.round(m.tolerance * 100)}% 內`;
    const lo = m.base * (1 - m.tolerance);
    const hi = m.base * (1 + m.tolerance);
    const bad = m.weapons.filter((w) => w.value < lo || w.value > hi);
    if (bad.length === 0) return { id: 'throughput', label: label, ok: true, detail: '' };
    const names = bad.map((w) => `${w.name}（${formatNumber(w.value)}）`).join('、');
    return {
      id: 'throughput',
      label: label,
      ok: false,
      detail: `這幾把武器的淨化吞吐量超出範圍：${names}；噴壺是 ${formatNumber(m.base)}，允許 ${formatNumber(Math.ceil(lo))}～${formatNumber(Math.floor(hi))}`,
    };
  }

  /** 目前磁碟上的設定檔與版面檔：預覽與發布都以這一份快照為準。 */
  async function snapshot(): Promise<Snapshot> {
    const config = await io.readFile(CONFIG_FILE);
    const layout = await io.readFile(LAYOUT_FILE);
    return { config, layout, fingerprint: fingerprintOf(config, layout) };
  }

  async function collect(snap: Snapshot): Promise<PublishPreview> {
    const version = await currentVersion();
    const nextVersion = nextPatch(version) as string;

    const branchRes = await git('rev-parse', '--abbrev-ref', 'HEAD');
    const branch = branchRes.output.trim();
    const branchCheck: PublishCheck = {
      id: 'branch',
      label: '目前在 main 分支',
      ok: branchRes.code === 0 && branch === 'main',
      detail: branchRes.code !== 0 ? `讀不到目前的分支：${failureText(branchRes, 'git rev-parse', '30 秒')}` : branch === 'main' ? '' : `目前在「${branch}」分支，只能在 main 分支發布`,
    };

    const statusRes = await git('status', '--porcelain');
    const entries = statusRes.code === 0 ? statusEntries(statusRes.output) : [];
    const dirty = entries.filter((e) => !e.untracked).map((e) => e.path);
    // 沒追蹤的檔案通常不會被 commit 帶進去，所以忽略；但更新紀錄與套件檔是這次 commit 一定會 add 的，不能有任何狀態
    const others = [...new Set(entries
      .filter((e) => (e.untracked ? PROTECTED_FILES.includes(e.path) : !ALLOWED_DIRTY.includes(e.path)))
      .map((e) => (e.untracked ? `${e.path}（未追蹤）` : e.path)))];
    const filesCheck: PublishCheck = {
      id: 'files',
      label: '未提交的修改只限設定檔與版面檔',
      ok: statusRes.code === 0 && others.length === 0,
      detail: statusRes.code !== 0 ? `讀不到 git 狀態：${failureText(statusRes, 'git status', '30 秒')}` : others.length === 0 ? '' : `還有其他未提交的修改：${others.join('、')}。請先 commit 或還原它們`,
    };

    const values = diffValues(await gitShow(CONFIG_FILE), snap.config, docs);
    const layout = diffLayout(await gitShow(LAYOUT_FILE), snap.layout);
    const hasDirty = dirty.some((p) => ALLOWED_DIRTY.includes(p));
    const changesOk = hasDirty && values.length + layout.length > 0;
    const changesCheck: PublishCheck = {
      id: 'changes',
      label: '至少有一項數值或版面修改',
      ok: changesOk,
      detail: changesOk ? '' : !hasDirty ? '設定檔與版面檔都沒有未提交的修改，沒有東西可以發布' : '設定檔與版面檔沒有數值或版面區塊的差異，沒有東西可以發布',
    };

    const checks = [branchCheck, filesCheck, changesCheck, await checkBalance()];
    return { ok: true, version, nextVersion, fingerprint: snap.fingerprint, values, layout, checks, canPublish: checks.every((c) => c.ok) };
  }

  async function preview(): Promise<PublishPreviewResult> {
    try {
      return await collect(await snapshot());
    } catch (e) {
      return { ok: false, error: describe(e) };
    }
  }

  function describe(e: unknown): string {
    if (e instanceof ConfigSyntaxError) return `設定檔無法解析：${e.message}`;
    return e instanceof Error ? e.message : String(e);
  }

  /** @param fingerprint 設計者確認的那一份預覽的 fingerprint；目前內容與它不同就拒絕。 */
  async function publish(fingerprint: string): Promise<PublishResult> {
    // ── 1. 前置檢查（以同一份快照為準；也先把會改動的檔案原本的內容讀好，讀不到就在改任何東西之前失敗） ──
    let snap: Snapshot;
    let pre: PublishPreview;
    let original: { pkg: string; lock: string; changelog: string | null };
    try {
      snap = await snapshot();
      if (snap.fingerprint !== fingerprint) return { ok: false, stage: 'precheck', conflict: true, error: '預覽之後內容又被修改，請重新預覽' };
      pre = await collect(snap);
      original = {
        pkg: await io.readFile(PACKAGE_FILE),
        lock: await io.readFile(LOCK_FILE),
        changelog: await readOptional(CHANGELOG_FILE),
      };
    } catch (e) {
      return { ok: false, stage: 'precheck', error: describe(e) };
    }
    if (!pre.canPublish) {
      const failed = pre.checks.filter((c) => !c.ok);
      return { ok: false, stage: 'precheck', error: `前置檢查沒有通過，沒有發布：${failed.map((c) => c.detail || c.label).join('；')}` };
    }

    // ── 2. 跑測試（這時還沒有改任何檔案） ──
    const test = await io.run(io.nodePath, [VITEST_ENTRY, 'run'], { timeoutMs: TEST_TIMEOUT_MS });
    if (test.timedOut) {
      return {
        ok: false,
        stage: 'test',
        error: `${failureText(test, '跑測試', '5 分鐘')}，沒有發布（沒有 commit、沒有 push）。`,
        hint: '測試可能卡住了（例如有測試在等待永遠不會來的事件），請先在終端機執行 npx vitest run 看看卡在哪裡。',
      };
    }
    if (test.code !== 0) {
      const failedTests = extractFailures(test.output);
      return {
        ok: false,
        stage: 'test',
        error: `測試沒有通過，沒有發布（沒有 commit、沒有 push）。失敗的項目：\n${failedTests.join('\n')}`,
        hint: '請先修正失敗的測試（常見原因：武器吞吐量或數值調整後某項測試的預期不成立），再重新發布。',
        failedTests,
      };
    }

    // ── 跑測試期間，設定檔或版面檔如果被改過，測試驗證的就不是要 commit 的內容：中止（還沒改任何檔案） ──
    try {
      const again = await snapshot();
      if (again.config !== snap.config || again.layout !== snap.layout) {
        return { ok: false, stage: 'precheck', conflict: true, error: '設定檔或版面檔在發布期間被修改，已中止，沒有發布。請重新預覽後再發布。' };
      }
    } catch (e) {
      return { ok: false, stage: 'precheck', error: describe(e) };
    }

    // ── 3~5. 版本號、更新紀錄 ──
    async function restore(): Promise<string> {
      const problems: string[] = [];
      const attempt = async (path: string, task: () => Promise<void>) => {
        try {
          await task();
        } catch (e) {
          problems.push(`${path}（${describe(e)}）`);
        }
      };
      await attempt(PACKAGE_FILE, () => io.writeFile(PACKAGE_FILE, original.pkg));
      await attempt(LOCK_FILE, () => io.writeFile(LOCK_FILE, original.lock));
      await attempt(CHANGELOG_FILE, () => (original.changelog === null ? io.removeFile(CHANGELOG_FILE) : io.writeFile(CHANGELOG_FILE, original.changelog)));
      return problems.length === 0 ? '' : `\n還原這些檔案時也失敗了，請手動檢查：${problems.join('、')}`;
    }

    const next = pre.nextVersion;
    const entry = changelogEntry(next, localDate(io.now()), pre.values, pre.layout);
    try {
      const bumped = bumpVersionText(original.pkg, original.lock, next);
      await io.writeFile(PACKAGE_FILE, bumped.pkg);
      await io.writeFile(LOCK_FILE, bumped.lock);
      await io.writeFile(CHANGELOG_FILE, prependChangelog(original.changelog, entry));
    } catch (e) {
      const extra = await restore();
      return { ok: false, stage: 'write', error: `寫入版本號與更新紀錄失敗，沒有發布：${describe(e)}${extra}` };
    }

    // ── 6. commit ──
    const message = `chore: 發布 v${next}\n\n${CO_AUTHOR}`;
    const add = await git('add', '--', ...PUBLISH_FILES);
    const commit = add.code === 0 ? await git('commit', '-m', message, '--', ...PUBLISH_FILES) : add;
    if (commit.code !== 0) {
      const what = add.code !== 0 ? 'git add' : 'git commit';
      await git('reset', '-q', '--', ...PUBLISH_FILES); // 取消暫存，設定檔與版面檔的內容不動
      const extra = await restore();
      return {
        ok: false,
        stage: 'commit',
        error: `${commit.timedOut ? failureText(commit, what, '30 秒') : `${what} 失敗`}，沒有發布，版本號與更新紀錄已還原：\n${commit.output.trim()}${extra}`,
        hint: '請確認 git 是否正常（例如 user.name、user.email 是否設定、有沒有鎖定檔），再重新發布。',
      };
    }

    // ── 7. push ──
    const push = await git('push');
    if (push.code !== 0) {
      const undo = await git('reset', '--mixed', 'HEAD~1'); // 撤銷這次 commit，設定檔與版面檔的修改留在工作區
      const extra = await restore();
      const undoNote = undo.code === 0 ? '' : `\n撤銷這次 commit 也失敗了（${undo.output.trim()}），請手動執行 git reset --mixed HEAD~1。`;
      return {
        ok: false,
        stage: 'push',
        error: `${push.timedOut ? failureText(push, 'push', '2 分鐘') : 'push 失敗'}，已撤銷這次的 commit，版本號與更新紀錄已還原（設定檔與版面檔的修改還在）：\n${push.output.trim()}${undoNote}${extra}`,
        hint: push.timedOut
          ? '很可能卡在登入（Git Credential Manager 的視窗被擋住或沒人按），請檢查 GitHub 登入，並用 git log origin/main 確認這次的 commit 有沒有已經推上去，再重新發布。'
          : pushHint(push.output),
      };
    }

    return { ok: true, version: next, entry, message: `已發布 v${next}；正式版一兩分鐘後會更新。` };
  }

  return { preview, publish };
}

export type Publisher = ReturnType<typeof createPublisher>;

/**
 * 發布的 HTTP 路由。來源檢查在 backend 的 handleRequest 最前面已經做過；
 * 這裡的 serialize 是 backend 的儲存排隊，發布與儲存、發布與發布都不會同時進行。
 * 不是發布的路徑回傳 null，由 backend 繼續處理。
 */
export async function handlePublishRequest(
  publisher: Publisher | undefined,
  serialize: <T>(task: () => Promise<T>) => Promise<T>,
  req: { method: string; path: string; body?: unknown },
): Promise<{ status: number; body: unknown } | null> {
  const isPreview = req.method === 'GET' && req.path === PUBLISH_PREVIEW_PATH;
  const isPublish = req.method === 'POST' && req.path === PUBLISH_PATH;
  if (!isPreview && !isPublish) return null;
  if (!publisher) return { status: 501, body: { ok: false, error: '這個後端沒有設定發布所需的依賴' } };
  if (isPreview) {
    const result = await serialize(() => publisher.preview());
    return { status: result.ok ? 200 : 500, body: result };
  }
  // 發布必須明確帶 confirm: true（設計者在確認清單上按了確認）
  if ((req.body as { confirm?: unknown } | null | undefined)?.confirm !== true) {
    return { status: 400, body: { ok: false, stage: 'precheck', error: '發布前必須先確認清單（請求內容應為 { confirm: true, fingerprint }）' } };
  }
  const fingerprint = (req.body as { fingerprint?: unknown }).fingerprint;
  if (typeof fingerprint !== 'string') {
    return { status: 400, body: { ok: false, stage: 'precheck', error: '發布時必須帶上預覽拿到的 fingerprint' } };
  }
  const result = await serialize(() => publisher.publish(fingerprint));
  return { status: result.ok ? 200 : result.conflict ? 409 : result.stage === 'precheck' ? 400 : 500, body: result };
}
