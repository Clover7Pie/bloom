import { describe, expect, it } from 'vitest';
import { verifyRoundTrip } from './fieldShape';

const wrap = (value: string) => `export const WEAPONS = { mister: { fire: { halfAngle: ${value} } } };`;
const PATH = ['WEAPONS', 'mister', 'fire', 'halfAngle'];

describe('寫出的文字讀回檢查', () => {
  it('讀得回同樣的格式與值：沒有問題', () => {
    expect(verifyRoundTrip(wrap('(35 * Math.PI) / 180'), PATH, 'angle', 35)).toBeNull();
    expect(verifyRoundTrip(wrap('1 / 25'), PATH, 'frequency', 25)).toBeNull();
    expect(verifyRoundTrip(wrap('0.25'), PATH, 'number', 0.25)).toBeNull();
    expect(verifyRoundTrip(wrap('1e+21'), PATH, 'number', 1e21)).toBeNull();
  });

  it('讀回來變成算式（負號、科學記號掃不出角度或頻率）：回報讀不回來', () => {
    expect(verifyRoundTrip(wrap('(-5 * Math.PI) / 180'), PATH, 'angle', -5)).toContain('讀不回');
    expect(verifyRoundTrip(wrap('1 / 1e-7'), PATH, 'frequency', 1e7)).toContain('讀不回');
  });

  it('讀回來的格式或值不同：回報讀不回來', () => {
    expect(verifyRoundTrip(wrap('1 / 25'), PATH, 'angle', 25)).toContain('讀不回');
    expect(verifyRoundTrip(wrap('(36 * Math.PI) / 180'), PATH, 'angle', 35)).toContain('讀不回');
    expect(verifyRoundTrip(wrap('0.25'), ['WEAPONS', 'nope'], 'number', 0.25)).toContain('讀不回');
  });
});
