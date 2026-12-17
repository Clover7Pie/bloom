import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import REAL_CONFIG from '../config.ts?raw';
import { createEditorBackend, CONFIG_FILE, undocumentedPaths, type EditorDeps } from './backend';
import { FIELD_DOCS } from './fieldDocs';

// REAL_CONFIG：真的 src/config.ts 文字（原樣讀入，含換行符號），當成假檔案系統的起始內容。

/** 假的檔案系統與指令執行器：檔案存在記憶體，並記錄所有寫入與指令。 */
function fakeDeps(files: Record<string, string> = { [CONFIG_FILE]: REAL_CONFIG }) {
  const writes: string[] = [];
  const commands: string[] = [];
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
    async run(command, args) {
      commands.push([command, ...args].join(' '));
      return { code: 0, output: '' };
    },
  };
  return { deps, files, writes, commands };
}

/** 從本機開發伺服器自己的頁面送出的請求標頭。 */
const LOCAL = { host: 'localhost:5173', origin: 'http://localhost:5173' };

/** 逐行比對兩份文字，回傳不同的那幾行（行號從 1 起）。 */
function changedLines(before: string, after: string): { line: number; before: string; after: string }[] {
  const a = before.split('\n');
  const b = after.split('\n');
  expect(b.length).toBe(a.length);
  const out: { line: number; before: string; after: string }[] = [];
  a.forEach((text, i) => {
    // 檔案可能是 CRLF 換行；比較時用原文，顯示時去掉行尾的 \r
    if (text !== b[i]) out.push({ line: i + 1, before: text.replace(/\r$/, ''), after: b[i].replace(/\r$/, '') });
  });
  return out;
}

describe('調整頁後端：儲存全域數值', () => {
  it('改枯萎蟲速度：只有那一行的那個數字改變，註解與排版不動', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'CONFIG.bugSpeed': 150 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'CONFIG.bugSpeed', from: '125', to: '150' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 70, before: '  bugSpeed: 125,', after: '  bugSpeed: 150,' },
    ]);
  });
});

describe('調整頁後端：儲存陣列元素', () => {
  it('改難度表第 2 列的巢穴血量倍率：改到那一列，其他列不動', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'CONFIG.difficulty.1.nestHp': 1.5 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'CONFIG.difficulty.1.nestHp', from: '1.2', to: '1.5' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 92, before: '    { nestHp: 1.2, spread: 1.0, spawnCap: 2 }, // 2 人', after: '    { nestHp: 1.5, spread: 1.0, spawnCap: 2 }, // 2 人' },
    ]);
  });

  it('改難度表第 4 列的怪物上限：只動那一列最後一個欄位，行尾註解還在', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    await backend.saveValues({ 'CONFIG.difficulty.3.spawnCap': 5 });

    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 94, before: '    { nestHp: 2.2, spread: 1.6, spawnCap: 4 }, // 4 人', after: '    { nestHp: 2.2, spread: 1.6, spawnCap: 5 }, // 4 人' },
    ]);
  });

  it('改星等門檻的第 3 項：只有 3 星門檻改變，1、2 星不動', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    await backend.saveValues({ 'CONFIG.starThresholds.2': 0.95 });

    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      {
        line: 15,
        before: '  starThresholds: [0.7, 0.8, 0.9], // 1、2、3 星',
        after: '  starThresholds: [0.7, 0.8, 0.95], // 1、2、3 星',
      },
    ]);
  });

  it('一次改多個欄位：每個都改到正確位置，且只寫檔一次', async () => {
    const { deps, files, writes } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'CONFIG.matchDuration': 240, 'CONFIG.starThresholds.0': 0.6, 'CONFIG.difficulty.0.spawnCap': 2 });

    expect(result.ok).toBe(true);
    expect(writes).toEqual([CONFIG_FILE]);
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE]).map((c) => [c.line, c.after])).toEqual([
      [13, '  matchDuration: 240, // 3 分鐘'],
      [15, '  starThresholds: [0.6, 0.8, 0.9], // 1、2、3 星'],
      [91, '    { nestHp: 0.55, spread: 0.45, spawnCap: 2 }, // 1 人（spawnCap = 每個巢穴的怪物上限）'],
    ]);
  });

  it('改成跟原值一樣：不寫檔，也不算有改動', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'CONFIG.bugSpeed': 125 });

    expect(result).toEqual({ ok: true, changed: [] });
    expect(writes).toEqual([]);
  });
});

describe('調整頁後端：拒絕不合法的儲存', () => {
  async function rejects(changes: Record<string, unknown>) {
    const { deps, files, writes } = fakeDeps();
    const backend = createEditorBackend(deps);
    const result = await backend.saveValues(changes as Record<string, number>);
    expect(result.ok).toBe(false);
    expect(writes).toEqual([]); // 一個字都沒寫
    expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
    return result.ok ? '' : result.error;
  }

  it('欄位路徑不存在', async () => {
    expect(await rejects({ 'CONFIG.noSuchField': 1 })).toContain('CONFIG.noSuchField');
  });

  it('陣列索引超出範圍', async () => {
    expect(await rejects({ 'CONFIG.difficulty.4.nestHp': 1 })).toContain('CONFIG.difficulty.4.nestHp');
    expect(await rejects({ 'CONFIG.starThresholds.3': 1 })).toContain('CONFIG.starThresholds.3');
  });

  it('新值不是數字（字串、NaN、無限大、null）', async () => {
    expect(await rejects({ 'CONFIG.bugSpeed': '999' })).toContain('數字');
    expect(await rejects({ 'CONFIG.bugSpeed': Number.NaN })).toContain('數字');
    expect(await rejects({ 'CONFIG.bugSpeed': Infinity })).toContain('數字');
    expect(await rejects({ 'CONFIG.bugSpeed': null })).toContain('數字');
  });

  it('欄位本身不是數字：字串、字串陣列、整個物件都不能改', async () => {
    await rejects({ 'CONFIG.roomPrefix': 5 });
    await rejects({ 'CONFIG.nestSpawnPattern.0': 5 });
    await rejects({ 'CONFIG.difficulty.0': 5 });
    await rejects({ 'CONFIG.starThresholds': 5 });
  });

  it('值是算式的欄位（噴水間隔 1 / 12）目前不能改', async () => {
    expect(await rejects({ 'CONFIG.sprayInterval': 0.1 })).toContain('CONFIG.sprayInterval');
  });

  it('不是 CONFIG 底下的路徑（武器表、其他常數、路徑跳脫）都拒絕', async () => {
    await rejects({ 'WEAPONS.can.waterMax': 1 });
    await rejects({ 'DEFAULT_WEAPON': 1 });
    await rejects({ '../package.json.version': 1 });
    await rejects({ '': 1 });
  });

  it('同一批裡有一個不合法：整批都不寫，合法的那個也不會被存', async () => {
    const { deps, files, writes } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'CONFIG.bugSpeed': 150, 'CONFIG.noSuchField': 1 });

    expect(result.ok).toBe(false);
    expect(writes).toEqual([]);
    expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
  });

  it('不管怎麼存，寫入的檔案只會是 src/config.ts', async () => {
    const { deps, writes } = fakeDeps({ [CONFIG_FILE]: REAL_CONFIG, 'package.json': '{}' });
    const backend = createEditorBackend(deps);

    await backend.saveValues({ 'CONFIG.bugSpeed': 130, 'CONFIG.maxHp': 120 });
    await backend.saveValues({ 'package.json.version': 1 });

    expect(writes).toEqual([CONFIG_FILE]);
  });
});

describe('調整頁後端：欄位清單', () => {
  it('清單包含 CONFIG 所有數字欄位與它們目前的值，字串和字串陣列不在裡面', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const byPath = new Map(fields.map((f) => [f.path, f]));

    expect(byPath.get('CONFIG.bugSpeed')).toMatchObject({ kind: 'number', value: 125, text: '125' });
    expect(byPath.get('CONFIG.starThresholds.2')).toMatchObject({ kind: 'number', value: 0.9 });
    expect(byPath.get('CONFIG.difficulty.3.spawnCap')).toMatchObject({ kind: 'number', value: 4 });
    expect([...byPath.keys()].filter((p) => p.includes('roomPrefix') || p.includes('nestSpawnPattern'))).toEqual([]);
    expect(fields).toHaveLength(76);
  });

  it('值是算式的欄位標成 expr（唯讀），並附上原始文字', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();

    expect(fields.filter((f) => f.kind === 'expr').map((f) => [f.path, f.text, f.value])).toEqual([['CONFIG.sprayInterval', '1 / 12', null]]);
  });

  it('清單依分組定義的順序提供分組名稱，技術欄位另成一組並標明', async () => {
    const { deps } = fakeDeps();
    const listing = await createEditorBackend(deps).listFields();
    const technical = listing.fields.filter((f) => f.doc?.technical).map((f) => f.path);

    expect(listing.groups).toEqual(['對局', '玩家', '生命水', '噴壺', '大絕：生命綻放', '巢穴', '枯萎蟲', '孢子噴吐者', '難度表', '技術']);
    expect(technical).toEqual(['CONFIG.tickRate', 'CONFIG.snapshotRate', 'CONFIG.interpDelayMs', 'CONFIG.maxPlayers', 'CONFIG.cellSize']);
    expect(listing.fields.filter((f) => f.doc?.group === '技術').map((f) => f.path)).toEqual(technical);
  });

  it('清單裡的每個數字欄位都找得到：照著儲存同樣的值不會報錯', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);
    const { fields } = await backend.listFields();
    const same = Object.fromEntries(fields.filter((f) => f.kind === 'number').map((f) => [f.path, f.value as number]));

    expect(await backend.saveValues(same)).toEqual({ ok: true, changed: [] });
    expect(writes).toEqual([]);
  });
});

describe('調整頁後端：說明表完整', () => {
  it('處理程序列出的每一個 CONFIG 數值欄位都有說明（名稱、單位、說明、分組齊全）', async () => {
    const { deps } = fakeDeps();
    const listing = await createEditorBackend(deps).listFields();

    expect(undocumentedPaths(listing)).toEqual([]);
    for (const f of listing.fields) {
      expect(f.doc?.name, f.path).toBeTruthy();
      expect(f.doc?.unit, f.path).toBeTruthy();
      expect(f.doc?.desc, f.path).toBeTruthy();
      expect(listing.groups, f.path).toContain(f.doc?.group);
    }
  });

  it('說明表沒有多餘的條目：每一筆說明都對得到設定檔裡實際存在的欄位', async () => {
    const { deps } = fakeDeps();
    const paths = new Set((await createEditorBackend(deps).listFields()).fields.map((f) => f.path));

    expect(Object.keys(FIELD_DOCS).filter((key) => !paths.has(key))).toEqual([]);
  });

  it('故意少一筆說明：完整性檢查會抓到那個欄位', async () => {
    const { deps } = fakeDeps();
    const { 'CONFIG.bugSpeed': _removed, ...incomplete } = FIELD_DOCS;

    const listing = await createEditorBackend(deps, incomplete).listFields();

    expect(undocumentedPaths(listing)).toEqual(['CONFIG.bugSpeed']);
  });

  it('設定檔新增一個數字欄位卻沒補說明：完整性檢查會抓到它', async () => {
    const withNewField = REAL_CONFIG.replace('  cellSize: 16,', '  cellSize: 16,\r\n  brandNewField: 3,');
    expect(withNewField).not.toBe(REAL_CONFIG);
    const { deps } = fakeDeps({ [CONFIG_FILE]: withNewField });

    const listing = await createEditorBackend(deps).listFields();

    expect(undocumentedPaths(listing)).toEqual(['CONFIG.brandNewField']);
  });

  it('欄位清單與瀏覽器裡實際的 CONFIG 物件一致（掃描器沒有漏欄位或多欄位）', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const runtime: [string, number][] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value === 'number') runtime.push([path, value]);
      else if (typeof value === 'object' && value !== null) {
        for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
      }
    };
    walk(CONFIG, 'CONFIG');

    expect(fields.map((f) => f.path)).toEqual(runtime.map(([p]) => p));
    // 數字欄位的值與執行期物件相同；算式欄位（噴水間隔）用算出來的結果比
    expect(fields.map((f) => (f.kind === 'number' ? f.value : 1 / 12))).toEqual(runtime.map(([, v]) => v));
  });
});

describe('調整頁後端：HTTP 介面', () => {
  it('GET 欄位清單：回 200 與清單', async () => {
    const { deps } = fakeDeps();
    const res = await createEditorBackend(deps).handleRequest({ headers: LOCAL, method: 'GET', path: '/__editor/api/fields' });

    expect(res.status).toBe(200);
    expect((res.body as { fields: unknown[] }).fields).toHaveLength(76);
  });

  it('POST 儲存：回 200，檔案真的改了', async () => {
    const { deps, files } = fakeDeps();
    const res = await createEditorBackend(deps).handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/save', body: { changes: { 'CONFIG.bugSpeed': 140 } } });

    expect(res).toEqual({ status: 200, body: { ok: true, changed: [{ path: 'CONFIG.bugSpeed', from: '125', to: '140' }] } });
    expect(files[CONFIG_FILE]).toContain('bugSpeed: 140,');
  });

  it('POST 儲存不合法的欄位：回 400 與錯誤訊息，檔案不變', async () => {
    const { deps, files } = fakeDeps();
    const res = await createEditorBackend(deps).handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/save', body: { changes: { 'CONFIG.nope': 1 } } });

    expect(res.status).toBe(400);
    expect((res.body as { ok: boolean; error: string }).error).toContain('CONFIG.nope');
    expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
  });

  it('POST 內容格式錯誤：回 400', async () => {
    const { deps } = fakeDeps();
    const backend = createEditorBackend(deps);

    expect((await backend.handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/save', body: 'hello' })).status).toBe(400);
    expect((await backend.handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/save', body: { changes: [1, 2] } })).status).toBe(400);
    expect((await backend.handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/save' })).status).toBe(400);
  });

  it('不存在的路徑或方法：回 404；POST 其他路徑也不會碰檔案', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);

    expect((await backend.handleRequest({ headers: LOCAL, method: 'GET', path: '/__editor/api/nothing' })).status).toBe(404);
    expect((await backend.handleRequest({ headers: LOCAL, method: 'DELETE', path: '/__editor/api/fields' })).status).toBe(404);
    expect((await backend.handleRequest({ headers: LOCAL, method: 'POST', path: '/__editor/api/write', body: { file: 'package.json', content: 'x' } })).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it('讀檔失敗：回 500 與錯誤訊息，不會丟出例外', async () => {
    const { deps } = fakeDeps({});
    const res = await createEditorBackend(deps).handleRequest({ headers: LOCAL, method: 'GET', path: '/__editor/api/fields' });

    expect(res.status).toBe(500);
    expect((res.body as { error: string }).error).toContain('src/config.ts');
  });
});

describe('調整頁後端：只接受本機調整頁自己的請求', () => {
  const save = { 'CONFIG.bugSpeed': 140 };

  it('別的網站（Origin 與 Host 不同）送來的儲存請求被拒絕，檔案不會被改', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);
    for (const origin of ['https://evil.example', 'http://localhost:3000', 'http://127.0.0.1:5173', 'null']) {
      const res = await backend.handleRequest({ headers: { host: 'localhost:5173', origin }, method: 'POST', path: '/__editor/api/save', body: { changes: save } });
      expect(res.status, origin).toBe(403);
    }
    expect(writes).toEqual([]);
  });

  it('Host 不是本機（區網位址或任意網域）時拒絕，連讀取欄位清單也不行', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);
    for (const host of ['192.168.1.20:5173', 'evil.example', 'localhost.evil.example:5173', undefined]) {
      const headers = { host, origin: host ? `http://${host}` : undefined };
      expect((await backend.handleRequest({ headers, method: 'GET', path: '/__editor/api/fields' })).status, String(host)).toBe(403);
      expect((await backend.handleRequest({ headers, method: 'POST', path: '/__editor/api/save', body: { changes: save } })).status, String(host)).toBe(403);
    }
    expect(writes).toEqual([]);
  });

  it('本機的 localhost、127.0.0.1、[::1] 都可以；沒有 Origin 的同源請求也可以', async () => {
    const { deps } = fakeDeps();
    const backend = createEditorBackend(deps);
    for (const headers of [{ host: 'localhost:5173' }, { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }, { host: '[::1]:5173', origin: 'http://[::1]:5173' }]) {
      expect((await backend.handleRequest({ headers, method: 'GET', path: '/__editor/api/fields' })).status, headers.host).toBe(200);
    }
  });
});

describe('調整頁後端：同時儲存', () => {
  it('兩個儲存請求幾乎同時進來時，兩邊的修改都會保留', async () => {
    const { deps, files } = fakeDeps();
    // 讓讀檔變慢，製造兩個請求都先讀到舊檔案的時機
    const slowRead = deps.readFile;
    deps.readFile = async (path) => {
      const text = await slowRead(path);
      await new Promise((r) => setTimeout(r, 5));
      return text;
    };
    const backend = createEditorBackend(deps);
    await Promise.all([backend.saveValues({ 'CONFIG.bugSpeed': 140 }), backend.saveValues({ 'CONFIG.bugHp': 70 })]);
    expect(files[CONFIG_FILE]).toMatch(/bugSpeed: 140,/);
    expect(files[CONFIG_FILE]).toMatch(/bugHp: 70,/);
  });
});
