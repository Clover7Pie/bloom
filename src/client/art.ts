// 程式產生的美術：地面材質、配色。沒有外部圖檔。

export const PLAYER_COLORS = ['#ff7a59', '#43a8f5', '#f5b82e', '#a77bf3'];
export const PLAYER_COLORS_DARK = ['#b84a2e', '#1f6fae', '#b07d0d', '#6b45b5'];

export const PALETTE = {
  dirt: '#9a7b55',
  dirtDark: '#6e5436',
  grass: '#5cae45',
  grassDark: '#3d8a33',
  grassLight: '#86d062',
  blight: '#4a2350',
  blightDark: '#2a1230',
  blightGlow: '#d35fe0',
  water: '#bfe9ff',
  stone: '#8f8a80',
  stoneDark: '#5f5a52',
  stoneLight: '#b9b3a7',
  ink: '#2b2118',
};

/** 小型可重現亂數（材質用）。 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash01(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** 枯土材質：乾裂的土色，可無縫平鋪。 */
export function dirtTexture(): HTMLCanvasElement {
  const size = 128;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d')!;
  const r = rng(11);
  g.fillStyle = PALETTE.dirt;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const v = r();
    g.fillStyle = v < 0.5 ? 'rgba(70,50,30,0.16)' : 'rgba(210,180,130,0.14)';
    const s = 1 + r() * 3;
    const x = r() * size;
    const y = r() * size;
    for (const [ox, oy] of [[0, 0], [-size, 0], [0, -size], [-size, -size]]) g.fillRect(x + ox, y + oy, s, s);
  }
  g.strokeStyle = 'rgba(60,40,22,0.45)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 9; i++) {
    let x = r() * size;
    let y = r() * size;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (r() - 0.5) * 26;
      y += (r() - 0.5) * 26;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
}

/** 草地材質：深淺不一的草葉。 */
export function grassTexture(): HTMLCanvasElement {
  const size = 128;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d')!;
  const r = rng(23);
  g.fillStyle = PALETTE.grass;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 700; i++) {
    const x = r() * size;
    const y = r() * size;
    const len = 3 + r() * 5;
    const lean = (r() - 0.5) * 3;
    g.strokeStyle = r() < 0.5 ? 'rgba(40,110,35,0.55)' : 'rgba(150,220,110,0.45)';
    g.lineWidth = 1;
    for (const [ox, oy] of [[0, 0], [-size, 0], [0, -size], [-size, -size], [size, 0], [0, size]]) {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + lean, y + oy - len);
      g.stroke();
    }
  }
  return c;
}

/** 牆面石磚材質。 */
export function stoneTexture(): HTMLCanvasElement {
  const c = makeCanvas(64, 64);
  const g = c.getContext('2d')!;
  const r = rng(5);
  g.fillStyle = PALETTE.stone;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = PALETTE.stoneDark;
  g.lineWidth = 2;
  for (let row = 0; row < 4; row++) {
    const y = row * 16;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(64, y);
    g.stroke();
    const off = row % 2 ? 16 : 0;
    for (let x = off; x < 64; x += 32) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + 16);
      g.stroke();
    }
  }
  for (let i = 0; i < 200; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    g.fillRect(r() * 64, r() * 64, 2, 2);
  }
  return c;
}

export const FLOWER_COLORS = ['#ffffff', '#ffd6e8', '#ffe066', '#ff9ec7', '#bde0ff', '#ffb36b'];
