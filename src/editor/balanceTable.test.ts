import { describe, expect, it } from 'vitest';
import { buildBalanceTable } from './balanceTable';

/** 三把武器就夠測表格邏輯：第一把是基準（噴壺）。 */
const IDS = ['can', 'hose', 'jet'] as const;

describe('buildBalanceTable：吞吐量表格資料', () => {
  it('每把武器算出相對於噴壺的比例（百分比）', () => {
    const table = buildBalanceTable({ can: 400, hose: 440, jet: 300 }, 0.25, IDS);
    expect(table.rows.map((r) => [r.id, r.count, r.percent])).toEqual([
      ['can', 400, 100],
      ['hose', 440, 110],
      ['jet', 300, 75],
    ]);
  });

  it('超出噴壺 ±允許比例的列標為超出範圍，且整體不通過；正好在邊界上算通過', () => {
    const table = buildBalanceTable({ can: 400, hose: 500, jet: 299 }, 0.25, IDS);
    expect(table.rows.map((r) => [r.id, r.outOfRange])).toEqual([
      ['can', false],
      ['hose', false],
      ['jet', true],
    ]);
    expect(table.min).toBe(300);
    expect(table.max).toBe(500);
    expect(table.allPass).toBe(false);
  });

  it('全部都在範圍內時整體通過', () => {
    const table = buildBalanceTable({ can: 400, hose: 450, jet: 350 }, 0.25, IDS);
    expect(table.allPass).toBe(true);
  });

  it('允許比例調小後，原本通過的列變成超出範圍', () => {
    const table = buildBalanceTable({ can: 400, hose: 450, jet: 350 }, 0.1, IDS);
    expect(table.rows.map((r) => r.outOfRange)).toEqual([false, true, true]);
    expect(table.allPass).toBe(false);
  });

  it('噴壺淨化 0 格時沒有比例，其他有淨化的武器都算超出範圍', () => {
    const table = buildBalanceTable({ can: 0, hose: 5, jet: 0 }, 0.25, IDS);
    expect(table.rows.map((r) => [r.percent, r.outOfRange])).toEqual([
      [null, false],
      [null, true],
      [null, false],
    ]);
  });
});
