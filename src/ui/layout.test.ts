import { describe, expect, it } from 'vitest';
import { afterEach } from 'vitest';
import { blockCss, currentLayout, getBlockConfig, HUD_BLOCKS, resolveBlock, scaleFromRect, SCREEN_BLOCKS, resizeFromCorner, setLayoutOverride, snapToAnchor, type BlockConfig, type LayoutFile, type LayoutScreen, type Rect } from './layout';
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
    // 4:3 畫面依寬度縮放：倍率 400/1920 = 0.20833，大小 208.3333×125，比 400×300 小——改用大縮放倍率撐大
    const left = resolveBlock({ anchor: 'tl', x: 10, y: 10, scale: 10 }, big, screen);
    expect(left.w).toBeCloseTo(2083.3333, 3);
    expect(left.x).toBe(0);
    expect(left.y).toBe(0);
    const right = resolveBlock({ anchor: 'br', x: 10, y: 10, scale: 10 }, big, screen);
    expect(right.x).toBeCloseTo(400 - 2083.3333, 3); // 貼右邊，左側被裁掉
    expect(right.y).toBeCloseTo(300 - 1250, 3);
    const mid = resolveBlock({ anchor: 'c', x: 0, y: 0, scale: 10 }, big, screen);
    expect(mid.x).toBeCloseTo((400 - 2083.3333) / 2, 3);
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

  it('HUD 有計時器、淨化率、自己的狀態、隊友列表、小地圖、提示橫幅、操作說明七個區塊', () => {
    expect(HUD_BLOCKS.map((b) => b.id)).toEqual(['timer', 'coverage', 'self', 'team', 'minimap', 'banner', 'help']);
  });

  it('操作說明預設在畫面下方正中央，位置與改成區塊之前的膠囊一致（距底邊 108、水平置中）', () => {
    const help = HUD_BLOCKS.find((b) => b.id === 'help')!;
    const r = resolveBlock(getBlockConfig(layoutFile as never, 'hud', 'help'), help, { width: 1920, height: 1080 });
    expect(r.x + r.w / 2).toBeCloseTo(960);
    expect(r.y + r.h).toBeCloseTo(1080 - 108);
  });

  it('隨附的預設版面檔涵蓋每一個 HUD 區塊，且每筆都合法', () => {
    const entries = layoutFile.hud as Record<string, BlockConfig>;
    expect(Object.keys(entries).sort()).toEqual(HUD_BLOCKS.map((b) => b.id).sort());
    for (const b of HUD_BLOCKS) {
      expect(getBlockConfig(layoutFile as never, 'hud', b.id)).toEqual(entries[b.id]);
    }
  });
});

const SCREENS = Object.keys(SCREEN_BLOCKS) as LayoutScreen[];
const DOM_SCREENS: LayoutScreen[] = ['title', 'lobby', 'results'];

describe('區塊代號表', () => {
  it('涵蓋 HUD、標題、大廳、結算四個畫面', () => {
    expect(SCREENS.sort()).toEqual(['hud', 'lobby', 'results', 'title']);
    expect(SCREEN_BLOCKS.hud).toBe(HUD_BLOCKS);
  });

  it('大廳有房號區、玩家列表、武器卡片區、武器資訊面板、按鈕列、玩法說明六個區塊', () => {
    expect(SCREEN_BLOCKS.lobby.map((b) => b.id)).toEqual(['room', 'players', 'weapons', 'panel', 'actions', 'howto']);
  });

  it('每個畫面裡區塊代號不重複，每個區塊都有中文名稱、正的大小與合法的預設設定', () => {
    for (const screen of SCREENS) {
      const defs = SCREEN_BLOCKS[screen];
      expect(new Set(defs.map((b) => b.id)).size).toBe(defs.length);
      for (const b of defs) {
        expect(b.label).toMatch(/[\u4e00-\u9fff]/);
        expect(b.width).toBeGreaterThan(0);
        expect(b.height).toBeGreaterThan(0);
        expect(b.fallback.scale).toBeGreaterThan(0);
        expect(getBlockConfig({}, screen, b.id)).toEqual(b.fallback);
      }
    }
  });
});

describe('隨附的預設版面檔（每個畫面）', () => {
  it('涵蓋標題、大廳、結算的每一個區塊，且每筆都合法、和內建預設一致', () => {
    for (const screen of SCREENS) {
      const entries = (layoutFile as Record<string, Record<string, BlockConfig>>)[screen];
      expect(entries, `版面檔缺少 ${screen}`).toBeDefined();
      expect(Object.keys(entries).sort()).toEqual(SCREEN_BLOCKS[screen].map((b) => b.id).sort());
      for (const b of SCREEN_BLOCKS[screen]) {
        expect(getBlockConfig(layoutFile as never, screen, b.id)).toEqual(entries[b.id]);
        expect(entries[b.id]).toEqual(b.fallback);
      }
    }
  });

  it('版面檔缺了標題、大廳、結算的區塊時，各用內建預設值', () => {
    for (const screen of DOM_SCREENS) {
      for (const b of SCREEN_BLOCKS[screen]) {
        expect(getBlockConfig({ [screen]: {} }, screen, b.id)).toEqual(b.fallback);
      }
    }
  });

  it('未知的區塊代號會丟錯，不會悄悄回傳壞掉的設定', () => {
    expect(() => getBlockConfig({}, 'lobby', 'nope')).toThrow();
  });

  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

  it.each([
    [1920, 1080],
    [1366, 768],
    [1024, 768], // 4:3，比 16:9 窄
    [1280, 1024], // 5:4
    [2560, 1080], // 21:9 寬螢幕
  ])('%i×%i 下標題、大廳、結算的每個區塊都在畫面內，彼此不重疊', (width, height) => {
    for (const screen of DOM_SCREENS) {
      const rects = SCREEN_BLOCKS[screen].map((b) => ({
        id: b.id,
        rect: resolveBlock(getBlockConfig(layoutFile as never, screen, b.id), b, { width, height }),
      }));
      for (const { id, rect } of rects) {
        expect(rect.x, `${screen}/${id}`).toBeGreaterThanOrEqual(0);
        expect(rect.y, `${screen}/${id}`).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w, `${screen}/${id}`).toBeLessThanOrEqual(width + 0.5);
        expect(rect.y + rect.h, `${screen}/${id}`).toBeLessThanOrEqual(height + 0.5);
      }
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          expect(overlaps(rects[i].rect, rects[j].rect), `${screen}/${rects[i].id} 與 ${rects[j].id} 重疊`).toBe(false);
        }
      }
    }
  });
});

describe('不同長寬比的畫面', () => {
  it('比 16:9 窄的畫面改依寬度縮放：4:3 下黏右下角的區塊貼齊右下角，大小與邊距依寬度 ÷ 1920 縮放', () => {
    const config: BlockConfig = { anchor: 'br', x: 20, y: 10, scale: 1 };
    // 1024×768：高度倍率 0.71111、寬度倍率 0.53333，取較小的 0.53333
    const r = resolveBlock(config, BASE, { width: 1024, height: 768 });
    expect(r.w).toBeCloseTo(106.6667, 3);
    expect(r.h).toBeCloseTo(53.3333, 3);
    expect(r.x).toBeCloseTo(906.6667, 3); // 1024 - 106.6667 - 10.6667
    expect(r.y).toBeCloseTo(709.3333, 3); // 768 - 53.3333 - 5.3333
  });

  it('4:3 下黏附的結果換算回去，和放開時的矩形一致', () => {
    const screen = { width: 1024, height: 768 };
    const rect: Rect = { x: 700, y: 40, w: 106.6667, h: 53.3333 };
    const back = resolveBlock(snapToAnchor(rect, screen, 1), BASE, screen);
    expect(back.x).toBeCloseTo(700, 3);
    expect(back.y).toBeCloseTo(40, 3);
  });

  it('21:9 寬螢幕上，大廳整組仍然水平置中', () => {
    const screen = { width: 2560, height: 1080 };
    const rects = SCREEN_BLOCKS.lobby.map((b) => resolveBlock(getBlockConfig(layoutFile as never, 'lobby', b.id), b, screen));
    const left = Math.min(...rects.map((r) => r.x));
    const right = Math.max(...rects.map((r) => r.x + r.w));
    expect((left + right) / 2).toBeCloseTo(1280, 0);
  });
});

describe('區塊的 CSS 定位', () => {
  it('位置換成左上角座標，縮放是「換算後寬度 ÷ 原始寬度」', () => {
    const css = blockCss({ x: 100, y: 50, w: 284.4444, h: 100 }, 400);
    expect(css.left).toBeCloseTo(100, 6);
    expect(css.top).toBeCloseTo(50, 6);
    expect(css.scale).toBeCloseTo(0.711111, 5);
  });

  it('原始寬度是 0 時縮放用 1，不會產生 NaN 或無限大', () => {
    expect(blockCss({ x: 0, y: 0, w: 0, h: 0 }, 0).scale).toBe(1);
  });
});

describe('執行期版面覆寫', () => {
  afterEach(() => setLayoutOverride(null));
  const base: LayoutFile = { hud: { minimap: { anchor: 'tr', x: 10, y: 10, scale: 1 } } };

  it('沒有覆寫時用預設版面檔', () => {
    expect(currentLayout(base)).toBe(base);
  });

  it('設定覆寫後，取用的版面換成覆寫的內容；傳 null 就回到預設', () => {
    const override: LayoutFile = { hud: { minimap: { anchor: 'bl', x: 30, y: 40, scale: 2 } } };
    setLayoutOverride(override);
    expect(getBlockConfig(currentLayout(base), 'hud', 'minimap')).toEqual({ anchor: 'bl', x: 30, y: 40, scale: 2 });
    setLayoutOverride(null);
    expect(getBlockConfig(currentLayout(base), 'hud', 'minimap')).toEqual({ anchor: 'tr', x: 10, y: 10, scale: 1 });
  });
});

describe('拉邊角縮放', () => {
  const screen = { width: 1920, height: 1080 };
  const rect: Rect = { x: 100, y: 100, w: 200, h: 100 };

  it('拉右下角：左上角不動，等比例放大成寬 400、高 200', () => {
    const r = resizeFromCorner(rect, 'br', { x: 500, y: 300 }, screen, 20);
    expect(r).toEqual({ x: 100, y: 100, w: 400, h: 200 });
  });

  it('拉左上角：右下角不動；以放得比較大的那一軸為準', () => {
    // 右下角固定在 (300, 200)；指標到 (50, 50)：水平 250、垂直 150，垂直換成寬度 = 150 / 0.5 = 300
    const r = resizeFromCorner(rect, 'tl', { x: 50, y: 50 }, screen, 20);
    expect(r).toEqual({ x: 0, y: 50, w: 300, h: 150 });
  });

  it('縮到比下限還小時停在下限寬度', () => {
    const r = resizeFromCorner(rect, 'br', { x: 101, y: 101 }, screen, 40);
    expect(r.w).toBe(40);
    expect(r.h).toBe(20);
  });

  it('放大到超出畫面時，停在畫面放得下的最大尺寸，並留在畫面內', () => {
    const r = resizeFromCorner(rect, 'br', { x: 9000, y: 9000 }, screen, 20);
    // 長寬比 2:1：寬度最多 1920（高 960）；放大後左邊界會超出，往左推回畫面內
    expect(r).toEqual({ x: 0, y: 100, w: 1920, h: 960 });
  });

  it('有指定寬度上限時，放大最多到上限（縮放倍率才不會超出版面檔允許的範圍）', () => {
    const r = resizeFromCorner(rect, 'br', { x: 1500, y: 900 }, screen, 20, 600);
    expect(r).toEqual({ x: 100, y: 100, w: 600, h: 300 });
  });

  it('縮放倍率由矩形寬度推回：寬 400、原始寬 200、倍率 1 的畫面 → 2；1366×768 下同一個設定的寬度 284.4444 也是 2', () => {
    expect(scaleFromRect({ x: 0, y: 0, w: 400, h: 200 }, 200, screen)).toBeCloseTo(2, 6);
    expect(scaleFromRect({ x: 0, y: 0, w: 284.4444, h: 142.2222 }, 200, { width: 1366, height: 768 })).toBeCloseTo(2, 4);
  });
});
