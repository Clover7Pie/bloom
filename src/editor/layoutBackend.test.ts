import { describe, expect, it } from 'vitest';
import { API_BASE, createEditorBackend, type EditorDeps } from './backend';
import { LAYOUT_FILE } from './layoutBackend';

/** 假的檔案系統：檔案存在記憶體，並記錄所有寫入的路徑。 */
function fakeDeps(files: Record<string, string>) {
  const writes: string[] = [];
  const deps: EditorDeps = {
    async readFile(path) {
      const text = files[path];
      if (text === undefined) throw new Error(`找不到檔案：${path}`);
      return text;
    },
    async writeFile(path, content) {
      writes.push(path);
      files[path] = content;
    },
    async run() {
      return { code: 0, output: '' };
    },
  };
  return { deps, files, writes };
}

const LOCAL = { host: 'localhost:5173', origin: 'http://localhost:5173' };
const OLD_LAYOUT = '{ "hud": {} }\n';

/** 只改了小地圖（拖到左下角並放大）的版面；其他區塊缺漏，由內建預設補齊。 */
const MINIMAP_ONLY = { hud: { minimap: { anchor: 'bl', x: 12.5, y: 20, scale: 1.5 } } };

/** 手寫的預期內容：畫面與區塊依區塊表的順序，每個區塊一行，縮排 2 格，結尾換行。 */
const EXPECTED_MINIMAP_ONLY = `{
  "hud": {
    "timer": { "anchor": "t", "x": 0, "y": 12, "scale": 1 },
    "coverage": { "anchor": "t", "x": 0, "y": 58, "scale": 1 },
    "self": { "anchor": "bl", "x": 20, "y": 20, "scale": 1 },
    "team": { "anchor": "tl", "x": 14, "y": 16, "scale": 1 },
    "minimap": { "anchor": "bl", "x": 12.5, "y": 20, "scale": 1.5 },
    "banner": { "anchor": "t", "x": 0, "y": 280, "scale": 1 }
  },
  "title": {
    "logo": { "anchor": "t", "x": 0, "y": 150, "scale": 1 },
    "entry": { "anchor": "t", "x": 0, "y": 348, "scale": 1 },
    "howto": { "anchor": "t", "x": 0, "y": 711, "scale": 1 }
  },
  "lobby": {
    "room": { "anchor": "t", "x": -488, "y": 50, "scale": 1 },
    "players": { "anchor": "t", "x": 70, "y": 50, "scale": 1 },
    "weapons": { "anchor": "t", "x": -178, "y": 265, "scale": 1 },
    "panel": { "anchor": "t", "x": 558, "y": 50, "scale": 1 },
    "actions": { "anchor": "t", "x": -178, "y": 715, "scale": 1 },
    "howto": { "anchor": "t", "x": -178, "y": 824, "scale": 1 }
  },
  "results": {
    "summary": { "anchor": "t", "x": 0, "y": 200, "scale": 1 },
    "table": { "anchor": "t", "x": 0, "y": 438, "scale": 1 },
    "actions": { "anchor": "t", "x": 0, "y": 715, "scale": 1 }
  }
}
`;

function post(layout: unknown, headers: { host?: string; origin?: string } = LOCAL) {
  return { headers, method: 'POST', path: `${API_BASE}/layout`, body: { layout } };
}

describe('調整頁後端：儲存版面', () => {
  it('儲存後 layout.json 的內容正確：缺的區塊用預設補齊，排序依區塊表，每個區塊一行', async () => {
    const { deps, files } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);

    const res = await backend.handleRequest(post(MINIMAP_ONLY));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(files[LAYOUT_FILE]).toBe(EXPECTED_MINIMAP_ONLY);
  });

  it('鍵的順序不同、同樣的內容存兩次，檔案一字不差', async () => {
    const { deps, files } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);
    const reordered = {
      results: {},
      hud: { banner: { scale: 1, y: 280, x: 0, anchor: 't' }, minimap: { scale: 1.5, y: 20, x: 12.5, anchor: 'bl' } },
    };

    await backend.handleRequest(post(MINIMAP_ONLY));
    const first = files[LAYOUT_FILE];
    await backend.handleRequest(post(reordered));
    expect(files[LAYOUT_FILE]).toBe(first);
    await backend.handleRequest(post(JSON.parse(first)));
    expect(files[LAYOUT_FILE]).toBe(first);
  });

  it('只會寫入 layout.json，不碰其他檔案', async () => {
    const { deps, writes } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT, 'src/config.ts': 'export const CONFIG = {};' });
    const backend = createEditorBackend(deps);

    await backend.handleRequest(post(MINIMAP_ONLY));

    expect(writes).toEqual(['src/ui/layout.json']);
  });

  it('偏移取到小數 1 位、縮放倍率取到小數 3 位', async () => {
    const { deps, files } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);

    await backend.handleRequest(post({ hud: { minimap: { anchor: 'tr', x: 12.3456, y: -0.04, scale: 1.23456 } } }));

    expect(files[LAYOUT_FILE]).toContain('"minimap": { "anchor": "tr", "x": 12.3, "y": 0, "scale": 1.235 }');
  });

  it('GET 回傳目前 layout.json 的內容', async () => {
    const { deps } = fakeDeps({ [LAYOUT_FILE]: '{ "hud": { "timer": { "anchor": "tl", "x": 1, "y": 2, "scale": 3 } } }\n' });
    const backend = createEditorBackend(deps);

    const res = await backend.handleRequest({ headers: LOCAL, method: 'GET', path: `${API_BASE}/layout` });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ layout: { hud: { timer: { anchor: 'tl', x: 1, y: 2, scale: 3 } } } });
  });

  const block = { anchor: 't', x: 0, y: 0, scale: 1 };
  const bad: [string, unknown][] = [
    ['未知的畫面', { settings: { timer: block } }],
    ['未知的區塊', { hud: { radar: block } }],
    ['錨點不在九個之內', { hud: { timer: { ...block, anchor: 'top' } } }],
    ['偏移不是數字', { hud: { timer: { ...block, x: '12' } } }],
    ['偏移不是有限數字（無限大）', { hud: { timer: { ...block, y: Infinity } } }],
    ['縮放不是有限數字（NaN）', { hud: { timer: { ...block, scale: NaN } } }],
    ['縮放是 0', { hud: { timer: { ...block, scale: 0 } } }],
    ['縮放是負數', { hud: { timer: { ...block, scale: -1 } } }],
    ['區塊缺了欄位', { hud: { timer: { anchor: 't', x: 0, y: 0 } } }],
    ['版面不是物件', [1, 2]],
    ['畫面不是物件', { hud: 5 }],
  ];
  it.each(bad)('不合法的版面（%s）被拒絕，而且不寫檔', async (_name, layout) => {
    const { deps, files, writes } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);

    const res = await backend.handleRequest(post(layout));

    expect(res.status).toBe(400);
    expect((res.body as { ok: boolean }).ok).toBe(false);
    expect(writes).toEqual([]);
    expect(files[LAYOUT_FILE]).toBe(OLD_LAYOUT);
  });

  it('請求沒有 layout 欄位時被拒絕', async () => {
    const { deps, writes } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);

    const res = await backend.handleRequest({ headers: LOCAL, method: 'POST', path: `${API_BASE}/layout`, body: {} });

    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('來源不可信的請求被拒絕，不寫檔', async () => {
    const { deps, writes } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);
    const untrusted = [
      { host: 'localhost:5173', origin: 'http://evil.example' },
      { host: 'evil.example', origin: 'http://evil.example' },
      { host: '192.168.1.5:5173' },
      {},
    ];

    for (const headers of untrusted) {
      expect((await backend.handleRequest(post(MINIMAP_ONLY, headers))).status, JSON.stringify(headers)).toBe(403);
      expect((await backend.handleRequest({ headers, method: 'GET', path: `${API_BASE}/layout` })).status, JSON.stringify(headers)).toBe(403);
    }
    expect(writes).toEqual([]);
  });

  it('同時送出的兩次儲存排隊執行：最後一個請求的內容才是最後的檔案', async () => {
    const { deps, files } = fakeDeps({ [LAYOUT_FILE]: OLD_LAYOUT });
    const backend = createEditorBackend(deps);
    const other = { hud: { minimap: { anchor: 'tl', x: 1, y: 2, scale: 1 } } };

    await Promise.all([backend.handleRequest(post(MINIMAP_ONLY)), backend.handleRequest(post(other))]);

    expect(files[LAYOUT_FILE]).toContain('"minimap": { "anchor": "tl", "x": 1, "y": 2, "scale": 1 }');
  });
});
