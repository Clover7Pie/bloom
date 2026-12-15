// 地圖定義：大小、障礙物（矩形）、出生點、巢穴位置。

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'wall' | 'rock';
}

export interface MapDef {
  width: number;
  height: number;
  spawn: { x: number; y: number; radius: number };
  nests: { x: number; y: number }[];
  obstacles: Rect[];
}

const wall = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h, kind: 'wall' });
const rock = (x: number, y: number, s: number): Rect => ({ x, y, w: s, h: s, kind: 'rock' });

/** 原型地圖：出生點在下方中央，3 個巢穴在左上、正上、右上。 */
export const MAIN_MAP: MapDef = {
  width: 2048,
  height: 1344,
  spawn: { x: 1024, y: 1215, radius: 150 },
  nests: [
    { x: 320, y: 260 },
    { x: 1024, y: 200 },
    { x: 1728, y: 260 },
  ],
  obstacles: [
    wall(560, 560, 208, 32),
    wall(1280, 560, 208, 32),
    wall(944, 768, 160, 32),
    wall(704, 880, 32, 176),
    wall(1312, 880, 32, 176),
    rock(240, 704, 64),
    rock(1744, 704, 64),
    rock(1000, 416, 48),
    rock(816, 304, 56),
    rock(1168, 304, 56),
    rock(480, 1040, 56),
    rock(1504, 1040, 56),
    rock(144, 1120, 48),
    rock(1856, 1120, 48),
  ],
};

/** 測試或小型關卡用：建立一張自訂地圖。 */
export function makeMap(partial: Partial<MapDef> & Pick<MapDef, 'width' | 'height'>): MapDef {
  return {
    spawn: { x: partial.width / 2, y: partial.height / 2, radius: 0 },
    nests: [],
    obstacles: [],
    ...partial,
  };
}
