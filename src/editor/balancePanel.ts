// 調整頁的「淨化吞吐量」表格：10 把武器各自 6 秒淨化的格數、相對噴壺的比例，超出允許範圍的列標紅。
// 計算交給 throughputRunner（防抖、分批、可取消）；表格資料交給 balanceTable。這裡只負責畫。
import { CONFIG, WEAPON_IDS } from '../config';
import { THROUGHPUT_SECONDS, throughput } from '../sim/balance';
import { buildBalanceTable } from './balanceTable';
import { createThroughputRunner, type RunnerState } from './throughputRunner';
import { WEAPON_NAMES } from './weaponFieldDocs';

/** 最後一次修改之後等多久才開始算。 */
const DEBOUNCE_MS = 150;
const NAMES: Readonly<Record<string, string>> = Object.fromEntries(WEAPON_NAMES);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface BalancePanel {
  el: HTMLElement;
  /** 數值改了（含放棄修改）：稍後重新計算。 */
  request(): void;
}

export function createBalancePanel(): BalancePanel {
  const root = el('section', 'bal');
  const status = el('div', 'bal-status');
  const body = el('div', 'bal-body');
  root.append(el('h2', 'bal-title', `淨化吞吐量（${THROUGHPUT_SECONDS} 秒淨化的格數）`), status, body);

  const render = (state: RunnerState) => {
    root.classList.toggle('computing', state.computing);
    const tolerance = CONFIG.throughputTolerance;
    const pct = Math.round(tolerance * 100);
    if (!state.counts) {
      status.className = 'bal-status';
      status.textContent = state.computing ? '計算中…' : '';
      body.replaceChildren();
      return;
    }
    const table = buildBalanceTable(state.counts, tolerance, WEAPON_IDS);
    const bad = table.rows.filter((r) => r.outOfRange).length;
    status.className = `bal-status ${state.computing ? 'busy' : bad === 0 ? 'ok' : 'bad'}`;
    status.textContent = state.computing ? '計算中…（下表是上一次的結果）' : bad === 0 ? `全部在允許範圍內` : `${bad} 把武器超出允許範圍`;

    const grid = el('table', 'bal-table');
    const head = el('tr');
    for (const h of ['武器', '格數', '相對噴壺']) head.append(el('th', undefined, h));
    grid.append(head);
    for (const row of table.rows) {
      const tr = el('tr', row.outOfRange ? 'out' : '');
      tr.dataset.weapon = row.id;
      tr.append(
        el('td', undefined, NAMES[row.id] ?? row.id),
        el('td', 'num', String(row.count)),
        el('td', 'num', row.percent === null ? '—' : `${row.percent.toFixed(1)}%`),
      );
      grid.append(tr);
    }
    const range = el('div', 'bal-range', `允許範圍：噴壺的 ±${pct}%（${Math.ceil(table.min)}～${Math.floor(table.max)} 格）`);
    body.replaceChildren(grid, range);
  };

  const runner = createThroughputRunner({
    ids: WEAPON_IDS,
    measure: throughput,
    timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (h) => window.clearTimeout(h as number) },
    debounceMs: DEBOUNCE_MS,
    onChange: render,
  });

  runner.request();
  return { el: root, request: () => runner.request() };
}
