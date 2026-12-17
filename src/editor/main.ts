// 調整頁的前端（只在開發伺服器上存在，editor.html 是它的入口）。
// 表單由後端回傳的「設定檔實際內容 + 說明表」產生；修改立即套用到瀏覽器記憶體裡的 CONFIG，
// 按「儲存」才送回開發伺服器改寫 src/config.ts。

import { CONFIG } from '../config';
import { API_BASE } from './api';
import type { FieldInfo, FieldListing, SaveResult } from './backend';
import { createLayoutEditor, LAYOUT_TAB } from './layoutTab';
import { setRuntimeValue } from './runtimeConfig';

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
  /** 上次儲存的值（= 設定檔裡的值） */
  const baseline = new Map<string, number>();
  for (const f of fields) if (f.kind === 'number' && f.value !== null) baseline.set(f.path, f.value);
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
  const bar = el('div', 'ed-bar');
  bar.append(el('h1', undefined, '綻放 Bloom：數值調整'), el('span', 'ed-status', '（開發用，正式版沒有這一頁）'), el('span', 'grow'), statusEl, discardBtn, saveBtn);
  const tabsEl = el('div', 'ed-tabs');
  tabsEl.setAttribute('role', 'tablist');
  const bodyEl = el('div', 'ed-body');
  root.replaceChildren(bar, tabsEl, bodyEl);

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
      const n = group === LAYOUT_TAB ? layoutEditor.dirtyCount() : fields.filter((f) => groupOf(f) === group && edits.has(f.path)).length;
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
    const changed = edits.has(field.path);
    row.classList.toggle('changed', changed);
    row.classList.toggle('invalid', invalid.has(field.path));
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
    if (field.kind === 'number') {
      input.type = 'number';
      input.step = 'any';
      input.value = String(edits.get(field.path) ?? baseline.get(field.path));
      input.addEventListener('input', () => onInput(field, input, row));
    } else {
      input.type = 'text';
      input.readOnly = true;
      input.value = field.text;
    }
    inputWrap.append(input, el('span', 'ed-unit', doc?.unit ?? ''));
    if (field.kind === 'number') {
      const orig = el('span', 'ed-orig', `原值：${baseline.get(field.path)}`);
      inputWrap.append(orig);
    } else {
      inputWrap.append(el('span', 'ed-readonly', '值是算式，目前唯讀；之後的票券會支援。'));
    }

    row.append(name, inputWrap, el('div', 'ed-desc', doc?.desc ?? '（說明表沒有這個欄位）'));
    applyRowState(row, field);
    return row;
  }

  function onInput(field: FieldInfo, input: HTMLInputElement, row: HTMLElement) {
    const n = input.valueAsNumber;
    if (input.value.trim() === '' || !Number.isFinite(n)) {
      invalid.add(field.path);
    } else {
      invalid.delete(field.path);
      const original = baseline.get(field.path) as number;
      if (n === original) edits.delete(field.path);
      else edits.set(field.path, n);
      setRuntimeValue(CONFIG, field.path, n); // 立即套用到記憶體裡的 CONFIG
    }
    status = { text: '', kind: '' };
    applyRowState(row, field);
    refreshChrome();
  }

  function renderBody() {
    if (tab === LAYOUT_TAB) {
      if (!layoutEditor.isMounted()) layoutEditor.mount(bodyEl);
      return;
    }
    layoutEditor.unmount();
    const inGroup = fields.filter((f) => groupOf(f) === tab);
    const children: HTMLElement[] = [];
    if (tab === '技術') {
      children.push(el('div', 'ed-warn', '這一組的數值改動可能讓遊戲壞掉（網路同步、地面格子、人數上限）。除非很確定，不要動。'));
    }
    if (inGroup.length === 0) children.push(el('div', 'ed-empty', '這一組沒有欄位'));
    for (const f of inGroup) children.push(buildRow(f));
    bodyEl.replaceChildren(...children);
  }

  // ── 放棄修改：把記憶體裡的 CONFIG 還原成上次儲存的值 ──
  discardBtn.addEventListener('click', () => {
    for (const path of new Set([...edits.keys(), ...invalid])) setRuntimeValue(CONFIG, path, baseline.get(path) as number);
    edits.clear();
    invalid.clear();
    layoutEditor.discard();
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
    try {
      // 版面和數值同時送出：任何一個檔案寫入都會讓開發伺服器通知調整頁重新載入，不能等一個存完才送另一個
      const layoutSaving = layoutEditor.save();
      const res = await fetch(`${API_BASE}/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: Object.fromEntries(sent) }),
      });
      const result = (await res.json()) as SaveResult;
      const layoutResult = await layoutSaving;
      saving = false;
      if (result.ok) {
        for (const [path, value] of sent) {
          baseline.set(path, value);
          if (edits.get(path) === value) edits.delete(path);
        }
        const count = result.changed.length;
        renderBody();
        refreshChrome();
        if (layoutResult.ok) {
          const layoutNote = layoutResult.count > 0 ? `、${layoutResult.count} 個版面區塊` : '';
          status = { text: `已儲存 ${count} 個欄位${layoutNote}；開著的遊戲分頁會自動重新載入`, kind: '' };
        } else {
          status = { text: `數值已儲存，但版面檔儲存失敗：${layoutResult.error}`, kind: 'error' };
        }
        statusEl.textContent = status.text;
        statusEl.className = `ed-status ${status.kind}`;
      } else {
        status = { text: `儲存失敗：${result.error}${layoutResult.ok ? '' : `（版面檔也失敗：${layoutResult.error}）`}`, kind: 'error' };
        refreshChrome();
        statusEl.textContent = status.text;
        statusEl.className = 'ed-status error';
      }
    } catch (e) {
      saving = false;
      refreshChrome();
      statusEl.textContent = `儲存失敗：${e instanceof Error ? e.message : e}`;
      statusEl.className = 'ed-status error';
    }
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
