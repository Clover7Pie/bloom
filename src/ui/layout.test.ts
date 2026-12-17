import { describe, expect, it } from 'vitest';
import { getBlockConfig, HUD_BLOCKS, resolveBlock, snapToAnchor, type BlockConfig } from './layout';
import layoutFile from './layout.json';

const BASE = { width: 200, height: 100 };

describe('版面換算', () => {
  it('黏在右下角的區塊在各解析度都貼齊右下角，邊距與大小依畫面高度等比例縮放', () => {
    const config: BlockConfig = { anchor: 'br', x: 20, y: 10, scale: 1 };

    // 1920×1080：倍率 1
    const a = resolveBlock(config, BASE, { width: 1920, height: 1080 });
    expect(a.w).toBeCloseTo(200, 3);
    expect(a.h).toBeCloseTo(100, 3);
    expect(a.x).toBeCloseTo(1700, 3); // 1920 - 200 - 20
    expect(a.y).toBeCloseTo(970, 3); // 1080 - 100 - 10

    // 1366×768：倍率 768/1080 = 0.71111
    const b = resolveBlock(config, BASE, { width: 1366, height: 768 });
    expect(b.w).toBeCloseTo(142.2222, 3);
    expect(b.h).toBeCloseTo(71.1111, 3);
    expect(b.x).toBeCloseTo(1209.5556, 3); // 1366 - 142.2222 - 14.2222
    expect(b.y).toBeCloseTo(689.7778, 3); // 768 - 71.1111 - 7.1111

    // 2560×1440：倍率 4/3
    const c = resolveBlock(config, BASE, { width: 2560, height: 1440 });
    expect(c.w).toBeCloseTo(266.6667, 3);
    expect(c.h).toBeCloseTo(133.3333, 3);
    expect(c.x).toBeCloseTo(2266.6667, 3); // 2560 - 266.6667 - 26.6667
    expect(c.y).toBeCloseTo(1293.3333, 3); // 1440 - 133.3333 - 13.3333
  });

  it('中央錨點的區塊在各解析度都置中，縮放倍率放大後仍置中', () => {
    const config: BlockConfig = { anchor: 'c', x: 0, y: 0, scale: 1.5 };

    // 1366×768：倍率 0.71111，大小 200×100 × 0.71111 × 1.5 = 213.3333×106.6667
    const a = resolveBlock(config, BASE, { width: 1366, height: 768 });
    expect(a.w).toBeCloseTo(213.3333, 3);
    expect(a.h).toBeCloseTo(106.6667, 3);
    expect(a.x).toBeCloseTo(576.3333, 3); // (1366 - 213.3333) / 2
    expect(a.y).toBeCloseTo(330.6667, 3); // (768 - 106.6667) / 2

    // 1920×1080：大小 300×150
    const b = resolveBlock(config, BASE, { width: 1920, height: 1080 });
    expect(b.x).toBeCloseTo(810, 3); // (1920 - 300) / 2
    expect(b.y).toBeCloseTo(465, 3); // (1080 - 150) / 2

    // 2560×1440：大小 400×200
    const c = resolveBlock(config, BASE, { width: 2560, height: 1440 });
    expect(c.x).toBeCloseTo(1080, 3); // (2560 - 400) / 2
    expect(c.y).toBeCloseTo(620, 3); // (1440 - 200) / 2
  });

  it('偏移過大的區塊被限制在畫面範圍內', () => {
    const screen = { width: 1920, height: 1080 };
    // 右下角往內推 5000：x 會變成很大的負數，應停在左邊／上邊（0）
    const inward = resolveBlock({ anchor: 'br', x: 5000, y: 5000, scale: 1 }, BASE, screen);
    expect(inward.x).toBe(0);
    expect(inward.y).toBe(0);
    // 左上角往負方向推出去：應停在 0
    const outward = resolveBlock({ anchor: 'tl', x: -300, y: -50, scale: 1 }, BASE, screen);
    expect(outward.x).toBe(0);
    expect(outward.y).toBe(0);
    // 左上角往內推 5000：應停在右下邊界
    const far = resolveBlock({ anchor: 'tl', x: 5000, y: 5000, scale: 1 }, BASE, screen);
    expect(far.x).toBe(1720); // 1920 - 200
    expect(far.y).toBe(980); // 1080 - 100
  });

  it('區塊比畫面還大時，貼著錨點那一側對齊而不會跑到反方向', () => {
    const screen = { width: 400, height: 300 };
    const big = { width: 1000, height: 600 };
    // 倍率 300/1080 = 0.27778，大小 277.7778×166.6667，比 400×300 小——改用大縮放倍率撐大
    const left = resolveBlock({ anchor: 'tl', x: 10, y: 10, scale: 10 }, big, screen);
    expect(left.w).toBeCloseTo(2777.7778, 3);
    expect(left.x).toBe(0);
    expect(left.y).toBe(0);
    const right = resolveBlock({ anchor: 'br', x: 10, y: 10, scale: 10 }, big, screen);
    expect(right.x).toBeCloseTo(400 - 2777.7778, 3); // 貼右邊，左側被裁掉
    expect(right.y).toBeCloseTo(300 - 1666.6667, 3);
    const mid = resolveBlock({ anchor: 'c', x: 0, y: 0, scale: 10 }, big, screen);
    expect(mid.x).toBeCloseTo((400 - 2777.7778) / 2, 3);
  });
});

describe('版面黏附', () => {
  const FULL = { width: 1920, height: 1080 };

  it('放開在左上附近的區塊黏到左上角，偏移是和畫面左上的距離', () => {
    const snapped = snapToAnchor({ x: 30, y: 25, w: 200, h: 100 }, FULL, 1);
    expect(snapped.anchor).toBe('tl');
    expect(snapped.x).toBeCloseTo(30, 6);
    expect(snapped.y).toBeCloseTo(25, 6);
    expect(snapped.scale).toBe(1);
  });

  it('放開在正中央附近的區塊黏到中央，偏移是中心點和畫面中心的差', () => {
    // 中心點 (1000, 550)，畫面中心 (960, 540)
    const snapped = snapToAnchor({ x: 900, y: 500, w: 200, h: 100 }, FULL, 1);
    expect(snapped.anchor).toBe('c');
    expect(snapped.x).toBeCloseTo(40, 6);
    expect(snapped.y).toBeCloseTo(10, 6);
  });

  it('放開在上緣中央的區塊黏到上邊中點，放開在右下附近的黏到右下角', () => {
    const top = snapToAnchor({ x: 860, y: 12, w: 200, h: 100 }, FULL, 1);
    expect(top.anchor).toBe('t');
    expect(top.x).toBeCloseTo(0, 6);
    expect(top.y).toBeCloseTo(12, 6);

    const corner = snapToAnchor({ x: 1690, y: 960, w: 200, h: 100 }, FULL, 1);
    expect(corner.anchor).toBe('br');
    expect(corner.x).toBeCloseTo(30, 6); // 1920 - 1690 - 200
    expect(corner.y).toBeCloseTo(20, 6); // 1080 - 960 - 100
  });

  it('偏移以 1080 高的參考畫面為單位，換算回去之後和放開時的矩形一致', () => {
    // 1366×768（倍率 0.71111），縮放 1：大小 142.2222×71.1111
    const screen = { width: 1366, height: 768 };
    const rect = { x: 1200, y: 680, w: 142.2222, h: 71.1111 };
    const snapped = snapToAnchor(rect, screen, 1);
    expect(snapped.anchor).toBe('br');
    expect(snapped.x).toBeCloseTo(33.4375, 3); // (1366 - 1200 - 142.2222) / 0.71111
    expect(snapped.y).toBeCloseTo(23.75, 3); // (768 - 680 - 71.1111) / 0.71111

    const back = resolveBlock(snapped, BASE, screen);
    expect(back.x).toBeCloseTo(rect.x, 3);
    expect(back.y).toBeCloseTo(rect.y, 3);
    expect(back.w).toBeCloseTo(rect.w, 3);
    expect(back.h).toBeCloseTo(rect.h, 3);
  });

  it('各個錨點的黏附結果丟回換算函式，矩形都和放開時一致', () => {
    const screen = { width: 1920, height: 1080 };
    const rects = [
      { x: 10, y: 10, w: 200, h: 100 },
      { x: 860, y: 40, w: 200, h: 100 },
      { x: 1700, y: 20, w: 200, h: 100 },
      { x: 5, y: 500, w: 200, h: 100 },
      { x: 880, y: 470, w: 200, h: 100 },
      { x: 1715, y: 530, w: 200, h: 100 },
      { x: 20, y: 950, w: 200, h: 100 },
      { x: 850, y: 960, w: 200, h: 100 },
      { x: 1690, y: 940, w: 200, h: 100 },
    ];
    const expected = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];
    rects.forEach((rect, i) => {
      const snapped = snapToAnchor(rect, screen, 1);
      expect(snapped.anchor).toBe(expected[i]);
      const back = resolveBlock(snapped, BASE, screen);
      expect(back.x).toBeCloseTo(rect.x, 6);
      expect(back.y).toBeCloseTo(rect.y, 6);
    });
  });
});

describe('版面檔讀取', () => {
  it('版面檔有寫的區塊用檔案裡的設定', () => {
    const file = { hud: { minimap: { anchor: 'bl', x: 30, y: 40, scale: 2 } } } as const;
    expect(getBlockConfig(file, 'hud', 'minimap')).toEqual({ anchor: 'bl', x: 30, y: 40, scale: 2 });
  });

  it('版面檔缺了某個區塊（或整個畫面）時，用內建預設值', () => {
    // 預設的小地圖：右上角，距上緣與右緣各 10
    const expected = { anchor: 'tr', x: 10, y: 10, scale: 1 };
    expect(getBlockConfig({}, 'hud', 'minimap')).toEqual(expected);
    expect(getBlockConfig({ hud: {} }, 'hud', 'minimap')).toEqual(expected);
    expect(getBlockConfig({ hud: { timer: { anchor: 'b', x: 0, y: 0, scale: 1 } } }, 'hud', 'minimap')).toEqual(expected);
  });

  it('區塊只寫了一部分欄位或欄位不合法時，缺的欄位補預設值，不會產生壞掉的數字', () => {
    const file = { hud: { minimap: { anchor: 'zz', x: Number.NaN, scale: 0 } } } as never;
    // 錨點不合法 → 預設 tr；x 是 NaN → 預設 10；y 沒寫 → 預設 10；縮放 0 不合法 → 預設 1
    expect(getBlockConfig(file, 'hud', 'minimap')).toEqual({ anchor: 'tr', x: 10, y: 10, scale: 1 });
    expect(getBlockConfig({ hud: { minimap: { scale: 2.5 } } }, 'hud', 'minimap')).toEqual({ anchor: 'tr', x: 10, y: 10, scale: 2.5 });
  });

  it('隨附的預設版面檔涵蓋每一個 HUD 區塊，且每筆都合法', () => {
    const entries = layoutFile.hud as Record<string, BlockConfig>;
    expect(Object.keys(entries).sort()).toEqual(HUD_BLOCKS.map((b) => b.id).sort());
    for (const b of HUD_BLOCKS) {
      expect(getBlockConfig(layoutFile as never, 'hud', b.id)).toEqual(entries[b.id]);
    }
  });
});
