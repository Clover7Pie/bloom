// 調整頁的前端（只在開發伺服器上存在，editor.html 是它的入口）。
// 表單由後端回傳的「設定檔實際內容 + 說明表」產生；修改立即套用到瀏覽器記憶體裡的 CONFIG，
// 按「儲存」才送回開發伺服器改寫 src/config.ts。

import { CONFIG, WEAPONS } from '../config';
import { API_BASE } from './api';
import type { FieldInfo, FieldListing, SaveResult } from './backend';
import { FIELD_SUBGROUPS } from './fieldDocs';
import { checkDisplayValue } from './formats';
import { createLayoutEditor, LAYOUT_TAB } from './layoutTab';
import { createLiveAside } from './liveAside';
import { createPublishControl } from './publishPanel';
import './publishPanel.css';
import { applyRuntimeEdit } from './runtimeConfig';
import { describeSave } from './saveStatus';
import { WEAPON_GROUP_NOTES } from './weaponFieldDocs';

const SESSION_KEY = 'bloom-editor-session';
const FALLBACK_GROUP = '未分類';

interface SessionState {
  tab: string;
  scroll: number;
  focus: string | null; // 目前選取的欄位路徑
}

function loadSession(): Partial<SessionState> {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '{}') as Partial<SessionState>;
  } catch {
    return {};
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function groupOf(field: FieldInfo): string {
  return field.doc?.group ?? FALLBACK_GROUP;
}

/** 欄位的修改記在哪個鍵底下：參照欄位改的是被參照的那個欄位，所以用被參照欄位的路徑。 */
function keyOf(field: FieldInfo): string {
  return field.refPath ?? field.path;
}

/** 輸入的數字是否合法：有限、符合說明表的範圍限制（能力評分 1～5 的整數）、頻率大於 0。 */
function inputProblem(field: FieldInfo, n: number): string | null {
  const limits = field.doc?.limits;
  if (limits && (n < limits.min || n > limits.max || (limits.integer && !Number.isInteger(n)))) {
    return `必須是 ${limits.min}～${limits.max} 的${limits.integer ? '整數' : '數字'}`;
  }
  return checkDisplayValue(field.kind === 'ref' || field.kind === 'expr' ? 'number' : field.kind, n);
}

const RUNTIME_ROOTS = { CONFIG, WEAPONS };

async function start(root: HTMLElement) {
  let listing: FieldListing;
  try {
    const res = await fetch(`${API_BASE}/fields`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    listing = (await res.json()) as FieldListing;
  } catch (e) {
    root.append(el('p', 'ed-empty', `讀不到欄位清單（調整頁只能在 npm run dev 的開發伺服器上使用）：${e instanceof Error ? e.message : e}`));
    return;
  }

  const fields = listing.fields;
  const layoutEditor = await createLayoutEditor(() => refreshChrome()); // 「UI 版面」分頁（layoutTab.ts）
  const groups = [...listing.groups, ...(fields.some((f) => groupOf(f) === FALLBACK_GROUP) ? [FALLBACK_GROUP] : [])];
  /** 上次儲存的值（= 設定檔裡的值）；角度是度、頻率是每秒幾次，鍵見 keyOf */
  const baseline = new Map<string, number>();
  for (const f of fields) if (f.kind !== 'expr' && f.kind !== 'ref' && f.value !== null) baseline.set(f.path, f.value);
  /** 有改過、還沒儲存的欄位 → 工作中的值 */
  const edits = new Map<string, number>();
  /** 輸入內容不是合法數字的欄位 */
  const invalid = new Set<string>();

  const session = loadSession();
  const tabNames = [...groups, LAYOUT_TAB];
  let tab = session.tab && tabNames.includes(session.tab) ? session.tab : groups[0];
  let status: { text: string; kind: '' | 'dirty' | 'error' } = { text: '', kind: '' };
  let saving = false;

  // ── 外殼 ──
  const saveBtn = el('button', 'primary', '儲存');
  const discardBtn = el('button', undefined, '放棄修改');
  const statusEl = el('span', 'ed-status');
  // 發布：有未儲存的修改（或儲存中）時不能按
  const publish = createPublishControl(() => (saving ? '儲存中' : edits.size > 0 || invalid.size > 0 ? '有未儲存的修改，請先儲存或放棄' : null));
  const bar = el('div', 'ed-bar');
  bar.append(el('h1', undefined, '綻放 Bloom：數值調整'), el('span', 'ed-status', '（開發用，正式版沒有這一頁）'), el('span', 'grow'), statusEl, discardBtn, saveBtn, publish.button);
  const tabsEl = el('div', 'ed-tabs');
  tabsEl.setAttribute('role', 'tablist');
  const bodyEl = el('div', 'ed-body');
  // 右側固定面板：吞吐量表格與示範預覽（liveAside.ts）；表單在左欄
  const live = createLiveAside();
  const column = el('div', 'ed-col');
  column.append(tabsEl, bodyEl);
  const main = el('div', 'ed-main');
  main.append(column, live.el);
  root.replaceChildren(bar, main);

  const dirty = () => edits.size > 0 || layoutEditor.dirtyCount() > 0;

  function persist() {
    const active = document.activeElement;
    const focus = active instanceof HTMLInputElement ? (active.dataset.path ?? null) : null;
    const state: SessionState = { tab, scroll: window.scrollY, focus };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(state));
  }

  function refreshChrome() {
    saveBtn.disabled = saving || !dirty() || invalid.size > 0;
    discardBtn.disabled = saving || (!dirty() && invalid.size === 0);
    publish.refresh();
    if (invalid.size > 0) status = { text: '有欄位不是合法的數字，請先修正', kind: 'error' };
    else if (dirty()) {
      const parts = [edits.size > 0 ? `${edits.size} 個欄位` : '', layoutEditor.dirtyCount() > 0 ? `${layoutEditor.dirtyCount()} 個版面區塊` : ''].filter(Boolean);
      status = { text: `有 ${parts.join('、')}改過、還沒儲存`, kind: 'dirty' };
    }
    else if (status.kind !== '') status = { text: '', kind: '' };
    statusEl.textContent = status.text;
    statusEl.className = `ed-status ${status.kind}`;
    for (const btn of tabsEl.querySelectorAll<HTMLButtonElement>('.ed-tab')) {
      const group = btn.dataset.group as string;
      const n = group === LAYOUT_TAB ? layoutEditor.dirtyCount() : fields.filter((f) => groupOf(f) === group && edits.has(keyOf(f))).length;
      btn.querySelector('.count')?.remove();
      if (n > 0) btn.append(el('span', 'count', String(n)));
    }
  }

  function renderTabs() {
    tabsEl.replaceChildren(
      ...tabNames.map((group) => {
        const btn = el('button', 'ed-tab', group);
        btn.dataset.group = group;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(group === tab));
        btn.addEventListener('click', () => {
          tab = group;
          persist();
          renderTabs();
          renderBody();
          window.scrollTo(0, 0);
        });
        return btn;
      }),
    );
    refreshChrome();
  }

  function applyRowState(row: HTMLElement, field: FieldInfo) {
    const changed = edits.has(keyOf(field));
    row.classList.toggle('changed', changed);
    row.classList.toggle('invalid', invalid.has(keyOf(field)));
    const orig = row.querySelector<HTMLElement>('.ed-orig');
    if (orig) orig.hidden = !changed;
  }

  function buildRow(field: FieldInfo): HTMLElement {
    const doc = field.doc;
    const row = el('div', 'ed-row');
    row.dataset.path = field.path;

    const name = el('div', 'ed-name', doc?.name ?? field.path);
    name.append(el('span', 'ed-path', field.path));
    if (doc?.technical) name.append(el('span', 'ed-path', '技術欄位：改動可能讓遊戲壞掉'));

    const inputWrap = el('div', 'ed-input');
    const input = el('input');
    input.dataset.path = field.path;
    input.setAttribute('aria-label', doc?.name ?? field.path);
    const key = keyOf(field);
    input.dataset.key = key;
    if (field.kind !== 'expr') {
      input.type = 'number';
      input.step = field.doc?.limits?.integer ? '1' : 'any';
      if (field.doc?.limits) {
        input.min = String(field.doc.limits.min);
        input.max = String(field.doc.limits.max);
      }
      input.value = String(edits.get(key) ?? baseline.get(key));
      input.addEventListener('input', () => onInput(field, input, row));
    } else {
      input.type = 'text';
      input.readOnly = true;
      input.value = field.text;
    }
    inputWrap.append(input, el('span', 'ed-unit', doc?.unit ?? ''));
    if (field.kind !== 'expr') {
      const orig = el('span', 'ed-orig', `原值：${baseline.get(key)}`);
      inputWrap.append(orig);
      if (field.kind === 'ref') {
        const target = fields.find((f) => f.path === field.refPath);
        inputWrap.append(el('span', 'ed-readonly', `同「${target?.doc?.name ?? field.refPath}」（${field.refPath}）；改這裡就是改那個欄位。`));
      }
    } else {
      inputWrap.append(el('span', 'ed-readonly', '值是設定檔裡看不懂的算式，唯讀；要改請直接改 src/config.ts。'));
    }

    row.append(name, inputWrap, el('div', 'ed-desc', doc?.desc ?? '（說明表沒有這個欄位）'));
    applyRowState(row, field);
    return row;
  }

  function onInput(field: FieldInfo, input: HTMLInputElement, row: HTMLElement) {
    const n = input.valueAsNumber;
    const key = keyOf(field);
    if (input.value.trim() === '' || !Number.isFinite(n) || inputProblem(field, n)) {
      invalid.add(key);
    } else {
      invalid.delete(key);
      const original = baseline.get(key) as number;
      if (n === original) edits.delete(key);
      else edits.set(key, n);
      applyRuntimeEdit(RUNTIME_ROOTS, fields, field.path, n); // 立即套用到記憶體裡的 CONFIG 與 WEAPONS（角度、頻率會換算）
      live.valuesChanged(); // 重新計算吞吐量、重新開始示範
    }
    status = { text: '', kind: '' };
    syncSameKey(key, input);
    applyRowState(row, field);
    refreshChrome();
  }

  /** 同一個被參照欄位在畫面上可能有好幾列（全域欄位本身、噴壺的參照欄位）：保持它們的輸入與標示一致。 */
  function syncSameKey(key: string, source: HTMLInputElement) {
    for (const other of bodyEl.querySelectorAll<HTMLInputElement>('input[data-key]')) {
      if (other === source || other.dataset.key !== key) continue;
      other.value = source.value;
      const otherRow = other.closest<HTMLElement>('.ed-row');
      const otherField = fields.find((f) => f.path === otherRow?.dataset.path);
      if (otherRow && otherField) applyRowState(otherRow, otherField);
    }
  }

  function renderBody() {
    live.setTab(tab, tab === LAYOUT_TAB);
    if (tab === LAYOUT_TAB) {
      if (!layoutEditor.isMounted()) layoutEditor.mount(bodyEl);
      return;
    }
    layoutEditor.unmount();
    const subOrder = (f: FieldInfo) => (f.doc?.subgroup ? FIELD_SUBGROUPS.indexOf(f.doc.subgroup) : -1);
    // 武器組裡依 共通、主武器、大絕、能力評分 排列（原始碼裡能力評分在主武器之前）
    const inGroup = fields.filter((f) => groupOf(f) === tab).sort((a, b) => subOrder(a) - subOrder(b));
    const children: HTMLElement[] = [];
    if (WEAPON_GROUP_NOTES[tab]) children.push(el('div', 'ed-note', WEAPON_GROUP_NOTES[tab]));
    if (tab === '技術') {
      children.push(el('div', 'ed-warn', '這一組的數值改動可能讓遊戲壞掉（網路同步、地面格子、人數上限）。除非很確定，不要動。'));
    }
    if (inGroup.length === 0) children.push(el('div', 'ed-empty', '這一組沒有欄位'));
    let lastSub: string | undefined;
    for (const f of inGroup) {
      if (f.doc?.subgroup && f.doc.subgroup !== lastSub) children.push(el('h2', 'ed-sub', f.doc.subgroup));
      lastSub = f.doc?.subgroup;
      children.push(buildRow(f));
    }
    bodyEl.replaceChildren(...children);
  }

  // ── 放棄修改：把記憶體裡的 CONFIG 還原成上次儲存的值 ──
  discardBtn.addEventListener('click', () => {
    for (const key of new Set([...edits.keys(), ...invalid])) applyRuntimeEdit(RUNTIME_ROOTS, fields, key, baseline.get(key) as number);
    edits.clear();
    invalid.clear();
    layoutEditor.discard();
    live.valuesChanged();
    status = { text: '已放棄修改', kind: '' };
    renderBody();
    refreshChrome();
    statusEl.textContent = status.text;
  });

  // ── 儲存：送到開發伺服器改寫 src/config.ts ──
  saveBtn.addEventListener('click', async () => {
    saving = true;
    refreshChrome();
    persist();
    // 以送出當下的修改為準：等回應期間又改的欄位，維持「未儲存」
    const sent = new Map(edits);
    // 版面和數值同時送出：任何一個檔案寫入都會讓開發伺服器通知調整頁重新載入，不能等一個存完才送另一個。
    // 兩邊各自成敗：只有真的存成功的那一邊才更新基準與「已修改」標示，訊息兩邊都如實顯示。
    const layoutSaving = layoutEditor.save(); // 不會丟例外，失敗時回傳 { ok: false }
    let valuesResult: SaveResult;
    try {
      const res = await fetch(`${API_BASE}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: Object.fromEntries(sent) }),
      });
      valuesResult = (await res.json()) as SaveResult;
    } catch (e) {
      valuesResult = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const layoutResult = await layoutSaving;
    saving = false;
    if (valuesResult.ok) {
      for (const [path, value] of sent) {
        baseline.set(path, value);
        if (edits.get(path) === value) edits.delete(path);
      }
      renderBody();
    }
    refreshChrome();
    status = describeSave(valuesResult.ok ? { ok: true, count: valuesResult.changed.length } : valuesResult, layoutResult);
    statusEl.textContent = status.text;
    statusEl.className = `ed-status ${status.kind}`;
  });

  // ── 離開頁面前的提醒；調整頁自己被重新載入時，保留分頁與捲動／選取位置 ──
  window.addEventListener('beforeunload', (ev) => {
    persist();
    if (dirty() && !saving) ev.preventDefault(); // 儲存中伺服器會觸發重新載入，不要攔
  });
  let scrollTimer = 0;
  window.addEventListener('scroll', () => {
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(persist, 150);
  });
  document.addEventListener('focusin', persist);
  // 表單裡有焦點的欄位屬於某把武器時，預覽那把武器（在非武器分頁裡也適用）
  bodyEl.addEventListener('focusin', (ev) => {
    if (ev.target instanceof HTMLInputElement && ev.target.dataset.path) live.setFocus(ev.target.dataset.path);
  });

  renderTabs();
  renderBody();
  window.scrollTo(0, session.scroll ?? 0);
  if (session.focus) {
    const target = [...bodyEl.querySelectorAll<HTMLInputElement>('input[data-path]')].find((i) => i.dataset.path === session.focus);
    target?.focus({ preventScroll: true });
  }
}

const rootEl = document.getElementById('editor');
if (rootEl) void start(rootEl);
