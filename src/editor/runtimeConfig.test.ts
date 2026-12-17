import { describe, expect, it } from 'vitest';
import { getRuntimeValue, setRuntimeValue } from './runtimeConfig';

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
