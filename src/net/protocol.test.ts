import { describe, expect, it } from 'vitest';
import { Ground, PURIFIED, WITHERED } from '../sim/ground';
import { makeMap } from '../sim/map';
import { applyCellDiff, encodeCellDiff, makeRoomCode, parseRoomInput, roomPeerId } from './protocol';

describe('地面變化的編碼', () => {
  const map = makeMap({ width: 320, height: 320 });

  it('房主送出的變化套用到客戶端後，兩邊的地面完全一致', () => {
    const host = new Ground(map, 16);
    const client = new Ground(map, 16);
    host.paint(100, 100, 50, PURIFIED);
    host.paint(200, 250, 30, PURIFIED);
    host.paint(110, 110, 20, WITHERED);
    applyCellDiff(client, encodeCellDiff(host, host.drainChanges()));
    expect(Array.from(client.cells)).toEqual(Array.from(host.cells));
    expect(client.purifiedCount).toBe(host.purifiedCount);
  });

  it('沒有變化時編碼結果是空的', () => {
    const host = new Ground(map, 16);
    expect(encodeCellDiff(host, [])).toEqual({ p: [], w: [] });
  });

  it('索引用差值編碼，比原始索引短', () => {
    const host = new Ground(map, 16);
    host.paint(300, 300, 40, PURIFIED);
    const diff = encodeCellDiff(host, host.drainChanges());
    expect(diff.p[0]).toBeGreaterThan(300);
    expect(diff.p.slice(1).every((d) => d > 0 && d < 40)).toBe(true);
  });
});

describe('房號', () => {
  it('產生 6 碼、不含容易混淆的字元（0/O、1/I/L）', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = makeRoomCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(190);
  });

  it('PeerJS ID = 前綴 + 房號', () => {
    expect(roomPeerId('K7Q2XA')).toBe('bloom-K7Q2XA');
  });

  it('接受房號、完整 ID 或分享網址，大小寫和空白都不影響', () => {
    expect(parseRoomInput(' k7q2xa ')).toBe('K7Q2XA');
    expect(parseRoomInput('bloom-K7Q2XA')).toBe('K7Q2XA');
    expect(parseRoomInput('https://example.com/bloom/?room=K7Q2XA')).toBe('K7Q2XA');
    expect(parseRoomInput('ABC')).toBeNull();
    expect(parseRoomInput('https://example.com/?room=%E0%A4%A')).toBeNull();
    expect(parseRoomInput('')).toBeNull();
  });
});
