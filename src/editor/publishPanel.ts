// 調整頁的「發布」按鈕與確認視窗（只在開發伺服器上存在）。
// 按下按鈕 → 向後端要發布預覽 → 顯示改了什麼與前置檢查 → 設計者確認後才真正發布。
// 邏輯都在後端（src/editor/publish.ts）；這裡只負責畫面。

import { API_BASE } from './api';
import type { PublishPreview, PublishPreviewResult, PublishResult } from './publish';

const PREVIEW_URL = `${API_BASE}/publish/preview`;
const PUBLISH_URL = `${API_BASE}/publish`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function list(items: string[], empty: string): HTMLElement {
  if (items.length === 0) return el('p', 'pub-sub', empty);
  const ul = el('ul');
  for (const text of items) ul.append(el('li', undefined, text));
  return ul;
}

export interface PublishControl {
  button: HTMLButtonElement;
  /** 未儲存的修改、儲存中等狀態改變時呼叫，更新按鈕是否可以按。 */
  refresh(): void;
}

/** 建立「發布」按鈕。blockedReason 回傳 null 表示可以按；否則回傳不能按的原因（顯示成按鈕的提示文字）。 */
export function createPublishControl(blockedReason: () => string | null): PublishControl {
  const button = el('button', undefined, '發布');
  let busy = false;

  function refresh() {
    const reason = busy ? '發布中' : blockedReason();
    button.disabled = reason !== null;
    button.title = reason ?? '列出這次的修改，確認後跑測試、加版本號並推上去';
  }

  async function openDialog() {
    busy = true;
    refresh();
    const overlay = el('div', 'pub-overlay');
    const dialog = el('div', 'pub-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    overlay.append(dialog);
    document.body.append(overlay);
    const close = () => {
      overlay.remove();
      busy = false;
      refresh();
    };
    const closeBtn = (label = '關閉') => {
      const b = el('button', undefined, label);
      b.addEventListener('click', close);
      return b;
    };

    dialog.replaceChildren(el('h2', undefined, '發布'), el('p', 'pub-sub', '正在比對上次提交的版本、檢查發布條件…（會重新量測每把武器的吞吐量，需要幾秒）'));
    let preview: PublishPreviewResult;
    try {
      preview = (await (await fetch(PREVIEW_URL)).json()) as PublishPreviewResult;
    } catch (e) {
      preview = { ok: false, error: `連不上開發伺服器：${e instanceof Error ? e.message : e}` };
    }
    if (!preview.ok) {
      const actions = el('div', 'pub-actions');
      actions.append(closeBtn());
      dialog.replaceChildren(el('h2', undefined, '發布'), el('div', 'pub-error', preview.error), actions);
      return;
    }
    showPreview(preview);

    function showPreview(p: PublishPreview) {
      const checks = el('ul', 'pub-checks');
      for (const c of p.checks) {
        const li = el('li', c.ok ? 'ok' : 'bad', c.label);
        if (!c.ok && c.detail) li.append(el('span', 'pub-detail', c.detail));
        checks.append(li);
      }
      const confirmBtn = el('button', 'primary', `確認發布 v${p.nextVersion}`);
      confirmBtn.disabled = !p.canPublish;
      confirmBtn.addEventListener('click', () => void doPublish(p));
      const actions = el('div', 'pub-actions');
      actions.append(closeBtn('取消'), confirmBtn);
      dialog.replaceChildren(
        el('h2', undefined, `發布 v${p.version} → v${p.nextVersion}`),
        el('p', 'pub-sub', '確認以下的修改沒有問題後，會依序跑測試、加版本號、寫更新紀錄、commit 並 push。'),
        el('h3', undefined, '前置檢查'),
        checks,
        el('h3', undefined, `數值修改（${p.values.length}）`),
        list(p.values.map((v) => v.summary), '沒有數值修改'),
        el('h3', undefined, `UI 區塊修改（${p.layout.length}）`),
        list(p.layout.map((l) => l.summary), '沒有 UI 區塊修改'),
        actions,
      );
    }

    async function doPublish(p: PublishPreview) {
      dialog.replaceChildren(
        el('h2', undefined, `發布 v${p.nextVersion} 中…`),
        el('p', 'pub-sub', '正在跑測試（可能要一兩分鐘），接著 commit 並 push。請不要關閉這個頁面。'),
      );
      let result: PublishResult;
      try {
        const res = await fetch(PUBLISH_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true, fingerprint: p.fingerprint }) });
        result = (await res.json()) as PublishResult;
      } catch (e) {
        result = { ok: false, stage: 'push', error: `連不上開發伺服器，不確定發布有沒有完成：${e instanceof Error ? e.message : e}`, hint: '請先用 git log 與 git status 確認目前的狀態。' };
      }
      const actions = el('div', 'pub-actions');
      actions.append(closeBtn());
      if (result.ok) {
        dialog.replaceChildren(el('h2', undefined, `已發布 v${result.version}`), el('div', 'pub-done', result.message), actions);
        return;
      }
      const children: HTMLElement[] = [el('h2', undefined, '發布失敗'), el('div', 'pub-error', result.error)];
      if (result.hint) children.push(el('p', 'pub-hint', `下一步：${result.hint}`));
      children.push(actions);
      dialog.replaceChildren(...children);
    }
  }

  button.addEventListener('click', () => void openDialog());
  refresh();
  return { button, refresh };
}
