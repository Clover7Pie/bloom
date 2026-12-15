import { describe, expect, it } from 'vitest';
import { Ground, PURIFIED, WITHERED, BLOCKED } from './ground';
import { makeMap } from './map';

describe('Ground（地面格子）', () => {
  const map = makeMap({ width: 160, height: 160, obstacles: [{ x: 0, y: 0, w: 32, h: 32, kind: 'rock' }] });

  it('一開始除了障礙物以外全是枯土，障礙物下的格子不計入面積', () => {
    const g = new Ground(map, 16);
    expect(g.cols).toBe(10);
    expect(g.rows).toBe(10);
    expect(g.at(8, 8)).toBe(BLOCKED);
    expect(g.at(100, 100)).toBe(WITHERED);
    expect(g.openCount).toBe(100 - 4);
    expect(g.coverage()).toBe(0);
  });

  it('淨化一個圓會把圓心落在範圍內的格子變成淨化地，回傳新淨化的格數', () => {
    const g = new Ground(map, 16);
    const changed = g.paint(88, 88, 16, PURIFIED);
    // 圓心 (88,88) 半徑 16：中心落在圓內的格子中心有 (88,88)(72,88)(104,88)(88,72)(88,104)
    expect(changed).toBe(5);
    expect(g.at(88, 88)).toBe(PURIFIED);
    expect(g.purifiedCount).toBe(5);
    expect(g.coverage()).toBeCloseTo(5 / 96);
    // 再塗一次同一處不會重複計算
    expect(g.paint(88, 88, 16, PURIFIED)).toBe(0);
  });

  it('不會把障礙物格子塗掉', () => {
    const g = new Ground(map, 16);
    g.paint(16, 16, 40, PURIFIED);
    expect(g.at(8, 8)).toBe(BLOCKED);
  });

  it('記錄有變化的格子，取出後清空', () => {
    const g = new Ground(map, 16);
    g.paint(88, 88, 1, PURIFIED); // 只有 (5,5)
    g.paint(88, 88, 1, WITHERED); // 變回來仍算有變化
    g.paint(136, 136, 1, PURIFIED);
    const changes = g.drainChanges();
    expect(changes.sort((a, b) => a - b)).toEqual([55, 88]);
    expect(g.drainChanges()).toEqual([]);
  });

  it('地圖外的座標視為障礙物', () => {
    const g = new Ground(map, 16);
    expect(g.at(-5, 10)).toBe(BLOCKED);
    expect(g.at(10, 999)).toBe(BLOCKED);
  });
});
