import { describe, expect, it } from 'vitest';
import { applyRuntimeEdit, getRuntimeValue, setRuntimeValue, type RuntimeField } from './runtimeConfig';

function sample() {
  return { bugSpeed: 125, starThresholds: [0.7, 0.8, 0.9], difficulty: [{ nestHp: 0.55 }, { nestHp: 1.2 }], roomPrefix: 'bloom-' };
}

describe('套用到執行期設定物件', () => {
  it('改一般欄位、陣列元素、陣列裡物件的欄位', () => {
    const cfg = sample();

    setRuntimeValue(cfg, 'CONFIG.bugSpeed', 200);
    setRuntimeValue(cfg, 'CONFIG.starThresholds.2', 0.95);
    setRuntimeValue(cfg, 'CONFIG.difficulty.1.nestHp', 1.5);

    expect(cfg).toEqual({ bugSpeed: 200, starThresholds: [0.7, 0.8, 0.95], difficulty: [{ nestHp: 0.55 }, { nestHp: 1.5 }], roomPrefix: 'bloom-' });
    expect(getRuntimeValue(cfg, 'CONFIG.difficulty.1.nestHp')).toBe(1.5);
  });

  it('欄位不存在或不是數字時丟錯，物件不變', () => {
    const cfg = sample();

    expect(() => setRuntimeValue(cfg, 'CONFIG.nope', 1)).toThrow('CONFIG.nope');
    expect(() => setRuntimeValue(cfg, 'CONFIG.difficulty.5.nestHp', 1)).toThrow();
    expect(() => setRuntimeValue(cfg, 'CONFIG.roomPrefix', 1)).toThrow('不是數字');
    expect(() => setRuntimeValue(cfg, 'CONFIG', 1)).toThrow();
    expect(cfg).toEqual(sample());
  });
});

/** 跟真的設定檔同樣形狀的小樣本：全域設定 + 武器表（噴壺的集氣量、水量參照全域欄位）。 */
function sampleRoots() {
  return {
    CONFIG: { ultCellsToCharge: 900, waterMax: 100, sprayInterval: 1 / 12, bugSpeed: 125 },
    WEAPONS: {
      can: { ultCells: 900, waterMax: 100, ratings: { siege: 3 } },
      hose: { fire: { range: 220, halfAngle: (28 * Math.PI) / 180, interval: 1 / 20 }, ratings: { siege: 2 } },
    },
  };
}

const SAMPLE_FIELDS: RuntimeField[] = [
  { path: 'CONFIG.ultCellsToCharge', kind: 'number' },
  { path: 'CONFIG.waterMax', kind: 'number' },
  { path: 'CONFIG.sprayInterval', kind: 'frequency' },
  { path: 'CONFIG.bugSpeed', kind: 'number' },
  { path: 'WEAPONS.can.ultCells', kind: 'ref', refPath: 'CONFIG.ultCellsToCharge' },
  { path: 'WEAPONS.can.waterMax', kind: 'ref', refPath: 'CONFIG.waterMax' },
  { path: 'WEAPONS.can.ratings.siege', kind: 'number' },
  { path: 'WEAPONS.hose.fire.range', kind: 'number' },
  { path: 'WEAPONS.hose.fire.halfAngle', kind: 'angle' },
  { path: 'WEAPONS.hose.fire.interval', kind: 'frequency' },
  { path: 'WEAPONS.hose.ratings.siege', kind: 'number' },
  { path: 'CONFIG.weird', kind: 'expr' },
];

describe('套用表單上的修改到執行期物件（CONFIG 與 WEAPONS）', () => {
  it('改武器的巢狀欄位：直接改到武器表', () => {
    const roots = sampleRoots();

    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.hose.fire.range', 240);

    expect(roots.WEAPONS.hose.fire.range).toBe(240);
    expect(roots.CONFIG).toEqual(sampleRoots().CONFIG);
  });

  it('角度欄位：表單的度數存成弧度', () => {
    const roots = sampleRoots();

    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.hose.fire.halfAngle', 35);

    expect(roots.WEAPONS.hose.fire.halfAngle).toBe((35 * Math.PI) / 180);
    expect(roots.WEAPONS.hose.fire.halfAngle).toBeCloseTo(0.6108652, 6);
  });

  it('頻率欄位：表單的每秒次數存成間隔秒數（全域設定與武器都一樣）', () => {
    const roots = sampleRoots();

    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.hose.fire.interval', 25);
    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'CONFIG.sprayInterval', 10);

    expect(roots.WEAPONS.hose.fire.interval).toBe(0.04);
    expect(roots.CONFIG.sprayInterval).toBe(0.1);
  });

  it('改參照欄位：被參照的全域欄位與武器表裡參照它的欄位一起更新', () => {
    const roots = sampleRoots();

    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.can.ultCells', 1000);

    expect(roots.CONFIG.ultCellsToCharge).toBe(1000);
    expect(roots.WEAPONS.can.ultCells).toBe(1000);
    expect(roots.CONFIG.waterMax).toBe(100);
    expect(roots.WEAPONS.can.waterMax).toBe(100);
  });

  it('改被參照的全域欄位：武器表裡參照它的欄位也一起更新', () => {
    const roots = sampleRoots();

    applyRuntimeEdit(roots, SAMPLE_FIELDS, 'CONFIG.waterMax', 120);

    expect(roots.CONFIG.waterMax).toBe(120);
    expect(roots.WEAPONS.can.waterMax).toBe(120);
  });

  it('不認得的欄位、唯讀的算式、不合法的頻率都丟錯，物件不變', () => {
    const roots = sampleRoots();

    expect(() => applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.nope.fire.range', 1)).toThrow('WEAPONS.nope.fire.range');
    expect(() => applyRuntimeEdit(roots, SAMPLE_FIELDS, 'CONFIG.weird', 1)).toThrow('唯讀');
    expect(() => applyRuntimeEdit(roots, SAMPLE_FIELDS, 'WEAPONS.hose.fire.interval', 0)).toThrow('大於 0');
    expect(roots).toEqual(sampleRoots());
  });
});
