import { describe, expect, it } from 'vitest';
import { CONFIG, WEAPONS } from '../config';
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

describe('調整頁後端：儲存武器欄位', () => {
  it('改澆花水管的主武器射程：改到武器表裡那一行，其他文字不動', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'WEAPONS.hose.fire.range': 240 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'WEAPONS.hose.fire.range', from: '220', to: '240' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 170, before: '      range: 220, // 起始 260，依吞吐量測試調短', after: '      range: 240, // 起始 260，依吞吐量測試調短' },
    ]);
  });
});

describe('調整頁後端：角度欄位（表單用度、原始碼寫度數乘以 π 除以 180）', () => {
  it('吹葉機的錐形半角從 28 度改成 35 度：寫成 (35 * Math.PI) / 180，行尾註解還在', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'WEAPONS.blower.fire.halfAngle': 35 });

    expect(result).toEqual({
      ok: true,
      changed: [{ path: 'WEAPONS.blower.fire.halfAngle', from: '(28 * Math.PI) / 180', to: '(35 * Math.PI) / 180' }],
    });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 404, before: '      halfAngle: (28 * Math.PI) / 180, // 錐形左右各約 28°', after: '      halfAngle: (35 * Math.PI) / 180, // 錐形左右各約 28°' },
    ]);
  });

  it('角度可以有小數；改成跟原本一樣的度數就不動檔案', async () => {
    const { deps, files, writes } = fakeDeps();
    const backend = createEditorBackend(deps);

    await backend.saveValues({ 'WEAPONS.mister.fire.halfAngle': 42.5 });
    expect(files[CONFIG_FILE]).toContain('halfAngle: (42.5 * Math.PI) / 180, // 約 70°');

    const same = fakeDeps();
    expect(await createEditorBackend(same.deps).saveValues({ 'WEAPONS.mister.fire.halfAngle': 35 })).toEqual({ ok: true, changed: [] });
    expect(same.writes).toEqual([]);
    expect(writes).toEqual([CONFIG_FILE]);
  });
});

describe('調整頁後端：頻率欄位（表單用每秒幾次、原始碼寫 1 除以次數）', () => {
  it('連發噴瓶的射速從每秒 20 發改成 25 發：寫成 1 / 25', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'WEAPONS.spritzer.fire.interval': 25 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'WEAPONS.spritzer.fire.interval', from: '1 / 20', to: '1 / 25' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 279, before: '      interval: 1 / 20, // 每秒 20 發', after: '      interval: 1 / 25, // 每秒 20 發' },
    ]);
  });

  it('噴壺的噴水間隔（全域設定）也是頻率欄位：每秒 12 滴改成 15 滴', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    await backend.saveValues({ 'CONFIG.sprayInterval': 15 });

    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 39, before: '  sprayInterval: 1 / 12, // 每秒 12 滴', after: '  sprayInterval: 1 / 15, // 每秒 12 滴' },
    ]);
  });

  it('頻率可以有小數（每秒 1.5 發）；改成跟原本一樣就不動檔案', async () => {
    const { deps, files } = fakeDeps();
    await createEditorBackend(deps).saveValues({ 'WEAPONS.balloon.fire.interval': 2.5 });
    expect(files[CONFIG_FILE]).toContain('interval: 1 / 2.5, // 每秒 1.5 發');

    const same = fakeDeps();
    expect(await createEditorBackend(same.deps).saveValues({ 'WEAPONS.balloon.fire.interval': 1.5, 'CONFIG.sprayInterval': 12 })).toEqual({ ok: true, changed: [] });
    expect(same.writes).toEqual([]);
  });

  it('頻率必須大於 0：0 或負數被拒絕，檔案不變', async () => {
    for (const bad of [0, -3]) {
      const { deps, files, writes } = fakeDeps();
      const result = await createEditorBackend(deps).saveValues({ 'WEAPONS.spritzer.fire.interval': bad });
      expect(result.ok).toBe(false);
      expect(result.ok ? '' : result.error).toContain('大於 0');
      expect(writes).toEqual([]);
      expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
    }
  });

  it('原本就寫成一般數字的間隔（高壓水槍 0.25）維持一般數字，不會自動改成頻率', async () => {
    const { deps, files } = fakeDeps();

    await createEditorBackend(deps).saveValues({ 'WEAPONS.jet.fire.interval': 0.2 });

    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 251, before: '      interval: 0.25, // 每秒 4 發', after: '      interval: 0.2, // 每秒 4 發' },
    ]);
  });
});

describe('調整頁後端：角度與頻率的合理範圍，以及寫出的文字必須讀得回來', () => {
  async function rejected(changes: Record<string, number>) {
    const { deps, files, writes } = fakeDeps();
    const result = await createEditorBackend(deps).saveValues(changes);
    expect(result.ok, JSON.stringify(changes)).toBe(false);
    expect(writes).toEqual([]);
    expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
    return result.ok ? '' : result.error;
  }

  it('角度必須大於 0 且不超過 180：-5、0、181 被拒絕，檔案不變', async () => {
    for (const bad of [-5, 0, 181, 360]) {
      expect(await rejected({ 'WEAPONS.mister.fire.halfAngle': bad }), String(bad)).toContain('WEAPONS.mister.fire.halfAngle');
    }
  });

  it('頻率必須在 0.01～1000 次/秒：0.0000001、0、負數、1001 被拒絕，檔案不變', async () => {
    for (const bad of [0.0000001, 0.009, 0, -3, 1001, 1e21]) {
      expect(await rejected({ 'WEAPONS.spritzer.fire.interval': bad }), String(bad)).toContain('WEAPONS.spritzer.fire.interval');
      await rejected({ 'CONFIG.sprayInterval': bad });
    }
  });

  it('範圍邊界內的值寫出後讀得回來：欄位清單的格式與值都正確，欄位仍可編輯', async () => {
    const cases: [string, number, string][] = [
      ['WEAPONS.mister.fire.halfAngle', 0.5, '(0.5 * Math.PI) / 180'],
      ['WEAPONS.blower.fire.halfAngle', 180, '(180 * Math.PI) / 180'],
      ['WEAPONS.spritzer.fire.interval', 0.01, '1 / 0.01'],
      ['WEAPONS.balloon.fire.interval', 1000, '1 / 1000'],
    ];
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    for (const [path, value, text] of cases) {
      expect(await backend.saveValues({ [path]: value }), path).toMatchObject({ ok: true, changed: [{ path, to: text }] });
    }

    const { fields } = await backend.listFields();
    for (const [path, value, text] of cases) {
      const field = fields.find((f) => f.path === path);
      expect(field, path).toMatchObject({ kind: path.includes('Angle') ? 'angle' : 'frequency', value, text });
      expect(field?.doc?.format, path).toBe(field?.kind);
      expect(await backend.saveValues({ [path]: value === 1000 ? 999 : 2 }), `${path} 再改一次`).toMatchObject({ ok: true });
    }
    expect(files[CONFIG_FILE]).toContain('(2 * Math.PI) / 180');
  });

  it('一般數字寫出後掃描器必須讀得回同一個數字：極大的 1e21 也能讀回，就照常儲存', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    expect(await backend.saveValues({ 'CONFIG.bugHp': 1e21 })).toMatchObject({ ok: true });
    const { fields } = await backend.listFields();

    expect(fields.find((f) => f.path === 'CONFIG.bugHp')).toMatchObject({ kind: 'number', value: 1e21 });
    expect(files[CONFIG_FILE]).toContain('bugHp: 1e+21,');
  });
});

describe('調整頁後端：參照欄位（噴壺的集氣量與水量上限同全域設定）', () => {
  it('改噴壺的集氣量：只有被參照的全域「大絕集氣量」改變，武器表裡的參照文字不變', async () => {
    const { deps, files } = fakeDeps();
    const backend = createEditorBackend(deps);

    const result = await backend.saveValues({ 'WEAPONS.can.ultCells': 1000 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'CONFIG.ultCellsToCharge', from: '900', to: '1000' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      { line: 50, before: '  ultCellsToCharge: 900, // 淨化多少格集滿', after: '  ultCellsToCharge: 1000, // 淨化多少格集滿' },
    ]);
    expect(files[CONFIG_FILE]).toContain('ultCells: CONFIG.ultCellsToCharge,');
  });

  it('改噴壺的水量上限：改到全域「噴壺水量上限」', async () => {
    const { deps, files } = fakeDeps();

    const result = await createEditorBackend(deps).saveValues({ 'WEAPONS.can.waterMax': 120 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'CONFIG.waterMax', from: '100', to: '120' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE]).map((c) => c.line)).toEqual([33]);
    expect(files[CONFIG_FILE]).toContain('waterMax: CONFIG.waterMax,');
  });

  it('同一批同時改參照欄位和被參照的欄位：值一樣就合併成一次，值不一樣就整批拒絕', async () => {
    const same = fakeDeps();
    const merged = await createEditorBackend(same.deps).saveValues({ 'CONFIG.waterMax': 120, 'WEAPONS.can.waterMax': 120 });
    expect(merged).toEqual({ ok: true, changed: [{ path: 'CONFIG.waterMax', from: '100', to: '120' }] });

    const conflict = fakeDeps();
    const result = await createEditorBackend(conflict.deps).saveValues({ 'CONFIG.waterMax': 120, 'WEAPONS.can.waterMax': 130 });
    expect(result.ok).toBe(false);
    expect(conflict.writes).toEqual([]);
  });

  it('參照欄位的值等於目前被參照欄位的值：不動檔案', async () => {
    const { deps, writes } = fakeDeps();

    expect(await createEditorBackend(deps).saveValues({ 'WEAPONS.can.ultCells': 900 })).toEqual({ ok: true, changed: [] });
    expect(writes).toEqual([]);
  });
});

describe('調整頁後端：能力評分只能是 1～5 的整數', () => {
  it('改吹葉機的輔助評分 4 → 5：改到那一格，其他評分不動', async () => {
    const { deps, files } = fakeDeps();

    const result = await createEditorBackend(deps).saveValues({ 'WEAPONS.blower.ratings.support': 5 });

    expect(result).toEqual({ ok: true, changed: [{ path: 'WEAPONS.blower.ratings.support', from: '4', to: '5' }] });
    expect(changedLines(REAL_CONFIG, files[CONFIG_FILE])).toEqual([
      {
        line: 401,
        before: '    ratings: { purify: 1, damage: 1, range: 2, siege: 1, mobility: 3, support: 4 },',
        after: '    ratings: { purify: 1, damage: 1, range: 2, siege: 1, mobility: 3, support: 5 },',
      },
    ]);
  });

  it('1 和 5 這兩端都可以', async () => {
    const { deps, files } = fakeDeps();

    const result = await createEditorBackend(deps).saveValues({ 'WEAPONS.can.ratings.purify': 1, 'WEAPONS.can.ratings.damage': 5 });

    expect(result.ok).toBe(true);
    expect(files[CONFIG_FILE]).toContain('ratings: { purify: 1, damage: 5, range: 3, siege: 3, mobility: 3, support: 2 },');
  });

  it('超出 1～5（0、6、負數）或不是整數（2.5）都拒絕，整批都不寫', async () => {
    for (const bad of [0, 6, -1, 2.5, 100]) {
      const { deps, files, writes } = fakeDeps();

      const result = await createEditorBackend(deps).saveValues({ 'CONFIG.bugSpeed': 130, 'WEAPONS.hose.ratings.siege': bad });

      expect(result.ok, String(bad)).toBe(false);
      expect(result.ok ? '' : result.error, String(bad)).toContain('WEAPONS.hose.ratings.siege');
      expect(result.ok ? '' : result.error, String(bad)).toContain('1～5');
      expect(writes).toEqual([]);
      expect(files[CONFIG_FILE]).toBe(REAL_CONFIG);
    }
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

  it('認不得的算式（例如 100 + 25）維持唯讀：拒絕修改，檔案不變', async () => {
    const odd = REAL_CONFIG.replace('bugSpeed: 125,', 'bugSpeed: 100 + 25,');
    expect(odd).not.toBe(REAL_CONFIG);
    const { deps, files, writes } = fakeDeps({ [CONFIG_FILE]: odd });

    const result = await createEditorBackend(deps).saveValues({ 'CONFIG.bugSpeed': 150 });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toContain('CONFIG.bugSpeed');
    expect(writes).toEqual([]);
    expect(files[CONFIG_FILE]).toBe(odd);
  });

  it('頻率的分子不是 1（2 / 5）或參照到不存在的欄位，也算認不得，維持唯讀', async () => {
    const odd = REAL_CONFIG.replace('interval: 1 / 20,', 'interval: 2 / 5,').replace('ultCells: CONFIG.ultCellsToCharge,', 'ultCells: CONFIG.noSuchField,');
    const { deps, writes } = fakeDeps({ [CONFIG_FILE]: odd });
    const backend = createEditorBackend(deps);

    expect((await backend.saveValues({ 'WEAPONS.spritzer.fire.interval': 3 })).ok).toBe(false);
    expect((await backend.saveValues({ 'WEAPONS.can.ultCells': 3 })).ok).toBe(false);
    expect(writes).toEqual([]);
  });

  it('武器的文字欄位（名稱、定位、說明）不能改', async () => {
    await rejects({ 'WEAPONS.can.name': 5 });
    await rejects({ 'WEAPONS.hose.role': 5 });
    await rejects({ 'WEAPONS.mister.fireDesc': 5 });
    await rejects({ 'WEAPONS.hose.fire': 5 });
  });

  it('武器表裡不存在的武器或欄位拒絕', async () => {
    expect(await rejects({ 'WEAPONS.nope.fire.range': 1 })).toContain('WEAPONS.nope.fire.range');
    expect(await rejects({ 'WEAPONS.hose.fire.noSuchField': 1 })).toContain('WEAPONS.hose.fire.noSuchField');
    expect(await rejects({ 'WEAPONS.can.fire.range': 1 })).toContain('WEAPONS.can.fire.range');
  });

  it('不是 CONFIG 或 WEAPONS 底下的路徑（其他常數、路徑跳脫）都拒絕', async () => {
    await rejects({ 'WEAPON_IDS.0': 1 });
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
  it('清單包含 CONFIG 與 WEAPONS 所有數字欄位與它們目前的值，字串和字串陣列不在裡面', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const byPath = new Map(fields.map((f) => [f.path, f]));

    expect(byPath.get('CONFIG.bugSpeed')).toMatchObject({ kind: 'number', value: 125, text: '125' });
    expect(byPath.get('CONFIG.starThresholds.2')).toMatchObject({ kind: 'number', value: 0.9 });
    expect(byPath.get('CONFIG.difficulty.3.spawnCap')).toMatchObject({ kind: 'number', value: 4 });
    expect(byPath.get('WEAPONS.hose.fire.range')).toMatchObject({ kind: 'number', value: 220, text: '220' });
    expect(byPath.get('WEAPONS.can.ratings.siege')).toMatchObject({ kind: 'number', value: 3 });
    expect(byPath.get('WEAPONS.blower.ult.vulnMul')).toMatchObject({ kind: 'number', value: 1.5 });
    expect([...byPath.keys()].filter((p) => /roomPrefix|nestSpawnPattern|\.(name|role|fireDesc|ultName|ultDesc)$/.test(p))).toEqual([]);
    expect(fields.filter((f) => f.path.startsWith('CONFIG.'))).toHaveLength(76);
    expect(fields.filter((f) => f.path.startsWith('WEAPONS.'))).toHaveLength(215);
    expect(fields).toHaveLength(291);
  });

  it('角度欄位的值是度數、頻率欄位的值是每秒次數、參照欄位附上被參照欄位與它目前的值，並保留原始文字', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const byPath = new Map(fields.map((f) => [f.path, f]));

    expect(byPath.get('WEAPONS.blower.fire.halfAngle')).toMatchObject({ kind: 'angle', value: 28, text: '(28 * Math.PI) / 180' });
    expect(byPath.get('WEAPONS.mister.fire.halfAngle')).toMatchObject({ kind: 'angle', value: 35 });
    expect(byPath.get('WEAPONS.spritzer.fire.interval')).toMatchObject({ kind: 'frequency', value: 20, text: '1 / 20' });
    expect(byPath.get('WEAPONS.balloon.fire.interval')).toMatchObject({ kind: 'frequency', value: 1.5 });
    expect(byPath.get('CONFIG.sprayInterval')).toMatchObject({ kind: 'frequency', value: 12, text: '1 / 12' });
    expect(byPath.get('WEAPONS.can.ultCells')).toMatchObject({ kind: 'ref', value: 900, text: 'CONFIG.ultCellsToCharge', refPath: 'CONFIG.ultCellsToCharge' });
    expect(byPath.get('WEAPONS.can.waterMax')).toMatchObject({ kind: 'ref', value: 100, refPath: 'CONFIG.waterMax' });
    // 高壓水槍的間隔原本就寫成一般數字，維持一般數字
    expect(byPath.get('WEAPONS.jet.fire.interval')).toMatchObject({ kind: 'number', value: 0.25, text: '0.25' });
    expect(byPath.get('CONFIG.bugSpeed')).not.toHaveProperty('refPath');
  });

  it('參照欄位顯示被參照欄位的最新值：全域的大絕集氣量改了，噴壺的集氣量跟著變', async () => {
    const { deps } = fakeDeps();
    const backend = createEditorBackend(deps);
    await backend.saveValues({ 'CONFIG.ultCellsToCharge': 1234 });

    const { fields } = await backend.listFields();

    expect(fields.find((f) => f.path === 'WEAPONS.can.ultCells')).toMatchObject({ kind: 'ref', value: 1234, text: 'CONFIG.ultCellsToCharge' });
  });

  it('認不得的算式標成 expr（唯讀），並附上原始文字', async () => {
    const odd = REAL_CONFIG.replace('bugSpeed: 125,', 'bugSpeed: 100 + 25,').replace('range: 220,', 'range: Math.round(219.6),');
    const { deps } = fakeDeps({ [CONFIG_FILE]: odd });
    const { fields } = await createEditorBackend(deps).listFields();

    expect(fields.filter((f) => f.kind === 'expr').map((f) => [f.path, f.text, f.value])).toEqual([
      ['CONFIG.bugSpeed', '100 + 25', null],
      ['WEAPONS.hose.fire.range', 'Math.round(219.6)', null],
    ]);
  });

  it('目前的設定檔裡所有欄位都認得格式：沒有任何唯讀的算式', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();

    expect(fields.filter((f) => f.kind === 'expr').map((f) => f.path)).toEqual([]);
    expect(fields.filter((f) => f.kind === 'angle').map((f) => f.path)).toEqual(['WEAPONS.mister.fire.halfAngle', 'WEAPONS.blower.fire.halfAngle']);
    expect(fields.filter((f) => f.kind === 'frequency').map((f) => f.path)).toEqual([
      'CONFIG.sprayInterval',
      'WEAPONS.spritzer.fire.interval',
      'WEAPONS.spritzer.ult.interval',
      'WEAPONS.balloon.fire.interval',
      'WEAPONS.dew.fire.interval',
    ]);
    expect(fields.filter((f) => f.kind === 'ref').map((f) => f.path)).toEqual(['WEAPONS.can.ultCells', 'WEAPONS.can.waterMax']);
  });

  it('清單依分組定義的順序提供分組名稱：全域各組、10 把武器各一組、技術放最後；技術欄位另成一組並標明', async () => {
    const { deps } = fakeDeps();
    const listing = await createEditorBackend(deps).listFields();
    const technical = listing.fields.filter((f) => f.doc?.technical).map((f) => f.path);

    expect(listing.groups).toEqual([
      '對局', '玩家', '生命水', '噴壺', '大絕：生命綻放', '巢穴', '枯萎蟲', '孢子噴吐者', '難度表',
      '武器：噴壺', '武器：澆花水管', '武器：播種推車', '武器：霧化噴頭', '武器：高壓水槍',
      '武器：連發噴瓶', '武器：水球投擲器', '武器：鑽根機', '武器：露珠瓶', '武器：吹葉機',
      '技術',
    ]);
    expect(technical).toEqual(['CONFIG.tickRate', 'CONFIG.snapshotRate', 'CONFIG.interpDelayMs', 'CONFIG.maxPlayers', 'CONFIG.cellSize']);
    expect(listing.fields.filter((f) => f.doc?.group === '技術').map((f) => f.path)).toEqual(technical);
  });

  it('每把武器各自一組，組內分成共通、主武器、大絕、能力評分', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const of = (group: string, subgroup: string) => fields.filter((f) => f.doc?.group === group && f.doc?.subgroup === subgroup).map((f) => f.path);

    expect(of('武器：露珠瓶', '共通')).toEqual(['WEAPONS.dew.ultCells', 'WEAPONS.dew.waterMax', 'WEAPONS.dew.speedMul', 'WEAPONS.dew.castRange', 'WEAPONS.dew.ultArea']);
    expect(of('武器：露珠瓶', '大絕')).toEqual(['WEAPONS.dew.ult.reviveInvuln']);
    expect(of('武器：露珠瓶', '主武器')).toHaveLength(11);
    expect(of('武器：露珠瓶', '能力評分')).toEqual([
      'WEAPONS.dew.ratings.purify', 'WEAPONS.dew.ratings.damage', 'WEAPONS.dew.ratings.range',
      'WEAPONS.dew.ratings.siege', 'WEAPONS.dew.ratings.mobility', 'WEAPONS.dew.ratings.support',
    ]);
    // 噴壺的主武器與大絕參數在全域設定裡，武器組只有共通與能力評分
    expect(of('武器：噴壺', '主武器')).toEqual([]);
    expect(of('武器：噴壺', '大絕')).toEqual([]);
    expect(of('武器：噴壺', '共通')).toHaveLength(5);
  });

  it('清單裡的每個可編輯欄位都找得到：照著儲存同樣的值不會報錯', async () => {
    const { deps, writes } = fakeDeps();
    const backend = createEditorBackend(deps);
    const { fields } = await backend.listFields();
    const same = Object.fromEntries(fields.filter((f) => f.kind !== 'expr').map((f) => [f.path, f.value as number]));

    expect(await backend.saveValues(same)).toEqual({ ok: true, changed: [] });
    expect(writes).toEqual([]);
  });
});

describe('調整頁後端：說明表完整', () => {
  it('處理程序列出的每一個 CONFIG 與 WEAPONS 數值欄位都有說明（名稱、單位、說明、分組、格式齊全）', async () => {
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

  it('說明表標示的格式與原始碼實際的寫法一致（角度、頻率、參照、一般數字）', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();

    expect(fields.filter((f) => f.doc && f.doc.format !== f.kind).map((f) => `${f.path}：說明表寫 ${f.doc?.format}，原始碼是 ${f.kind}`)).toEqual([]);
  });

  it('原始碼把欄位改成別種寫法、說明表沒跟著改：格式一致性檢查會抓到', async () => {
    const changed = REAL_CONFIG.replace('interval: 0.25,', 'interval: 1 / 4,').replace('halfAngle: (28 * Math.PI) / 180,', 'halfAngle: 0.49,');
    const { deps } = fakeDeps({ [CONFIG_FILE]: changed });
    const { fields } = await createEditorBackend(deps).listFields();

    expect(fields.filter((f) => f.doc && f.doc.format !== f.kind).map((f) => f.path)).toEqual(['WEAPONS.jet.fire.interval', 'WEAPONS.blower.fire.halfAngle']);
  });

  it('每把武器的 6 項能力評分都有說明，而且限制為 1～5 的整數', async () => {
    const { deps } = fakeDeps();
    const { fields } = await createEditorBackend(deps).listFields();
    const ratings = fields.filter((f) => f.path.includes('.ratings.'));

    expect(ratings).toHaveLength(60);
    for (const f of ratings) expect(f.doc?.limits, f.path).toEqual({ min: 1, max: 5, integer: true });
  });

  it('說明表沒有多餘的條目：每一筆說明都對得到設定檔裡實際存在的欄位', async () => {
    const { deps } = fakeDeps();
    const paths = new Set((await createEditorBackend(deps).listFields()).fields.map((f) => f.path));

    expect(Object.keys(FIELD_DOCS).filter((key) => !paths.has(key))).toEqual([]);
  });

  it('故意少一筆說明：完整性檢查會抓到那個欄位（全域欄位和武器欄位都一樣）', async () => {
    const { deps } = fakeDeps();
    const { 'CONFIG.bugSpeed': _a, 'WEAPONS.hose.fire.range': _b, 'WEAPONS.can.ratings.siege': _c, ...incomplete } = FIELD_DOCS;

    const listing = await createEditorBackend(deps, incomplete).listFields();

    expect(undocumentedPaths(listing)).toEqual(['CONFIG.bugSpeed', 'WEAPONS.can.ratings.siege', 'WEAPONS.hose.fire.range']);
  });

  it('設定檔新增一個數字欄位卻沒補說明：完整性檢查會抓到它', async () => {
    const withNewField = REAL_CONFIG.replace('  cellSize: 16,', '  cellSize: 16,\r\n  brandNewField: 3,');
    expect(withNewField).not.toBe(REAL_CONFIG);
    const { deps } = fakeDeps({ [CONFIG_FILE]: withNewField });

    const listing = await createEditorBackend(deps).listFields();

    expect(undocumentedPaths(listing)).toEqual(['CONFIG.brandNewField']);
  });

  it('武器新增一個數字欄位卻沒補說明：完整性檢查也會抓到它', async () => {
    const withNewField = REAL_CONFIG.replace('      range: 220, //', '      brandNewParam: 3,\r\n      range: 220, //');
    expect(withNewField).not.toBe(REAL_CONFIG);
    const { deps } = fakeDeps({ [CONFIG_FILE]: withNewField });

    const listing = await createEditorBackend(deps).listFields();

    expect(undocumentedPaths(listing)).toEqual(['WEAPONS.hose.fire.brandNewParam']);
  });

  it('欄位清單與瀏覽器裡實際的 CONFIG、WEAPONS 物件一致（掃描器沒有漏欄位或多欄位）', async () => {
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
    walk(WEAPONS, 'WEAPONS');

    expect(fields.map((f) => f.path)).toEqual(runtime.map(([p]) => p));
    // 一般數字與參照：表單上的值 = 記憶體裡的值；角度：度 × π ÷ 180 = 弧度；頻率：1 ÷ 每秒次數 = 間隔秒數
    const expected = (f: (typeof fields)[number]) => {
      const v = f.value as number;
      return f.kind === 'angle' ? (v * Math.PI) / 180 : f.kind === 'frequency' ? 1 / v : v;
    };
    expect(fields.map(expected)).toEqual(runtime.map(([, v]) => v));
  });
});

describe('調整頁後端：HTTP 介面', () => {
  it('GET 欄位清單：回 200 與清單', async () => {
    const { deps } = fakeDeps();
    const res = await createEditorBackend(deps).handleRequest({ headers: LOCAL, method: 'GET', path: '/__editor/api/fields' });

    expect(res.status).toBe(200);
    expect((res.body as { fields: unknown[] }).fields).toHaveLength(291);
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
