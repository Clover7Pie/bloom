import { describe, expect, it } from 'vitest';
import { createEditorBackend, type EditorDeps } from './backend';
import { PUBLISH_PATH, PUBLISH_PREVIEW_PATH } from './publish';

// 發布流程的測試：從「調整頁後端處理程序」進入，注入假檔案系統、假指令執行器、假時鐘與假的吞吐量量測。
// 預期值全部是手寫的字面值。

const LOCAL = { host: 'localhost:5173', origin: 'http://localhost:5173' };
const NODE = 'node-fake';
const VITEST = ['node_modules/vitest/vitest.mjs', 'run'];
const PUBLISH_FILES = ['src/config.ts', 'src/ui/layout.json', 'package.json', 'package-lock.json', 'CHANGELOG.md'];
const COMMIT_MESSAGE = 'chore: 發布 v0.1.1\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

/** 上次提交（HEAD）的設定檔。 */
const HEAD_CONFIG = `export const CONFIG = {
  bugSpeed: 125, // 枯萎蟲的速度
  tickRate: 20,
  name: '綻放',
};

export const WEAPONS = {
  dew: {
    name: '露珠瓶',
    fire: { heal: 15, arc: (28 * Math.PI) / 180 },
  },
};
`;

/** 目前磁碟上的設定檔：3 個數值改過（算式欄位的度數也改了）。 */
const WORK_CONFIG = `export const CONFIG = {
  bugSpeed: 150, // 枯萎蟲的速度
  tickRate: 20,
  name: '綻放',
};

export const WEAPONS = {
  dew: {
    name: '露珠瓶',
    fire: { heal: 20, arc: (40 * Math.PI) / 180 },
  },
};
`;

const HEAD_LAYOUT = `{
  "title": {
    "logo": { "anchor": "t", "x": 0, "y": 150, "scale": 1 }
  },
  "lobby": {
    "panel": { "anchor": "t", "x": 558, "y": 50, "scale": 1 }
  }
}
`;

const WORK_LAYOUT = `{
  "title": {
    "logo": { "anchor": "t", "x": 0, "y": 160, "scale": 1 }
  },
  "lobby": {
    "panel": { "anchor": "t", "x": 540, "y": 50, "scale": 1.1 }
  }
}
`;

const PACKAGE_JSON = `{
  "name": "bloom",
  "private": true,
  "version": "0.1.0",
  "type": "module"
}
`;

const PACKAGE_LOCK = `{
  "name": "bloom",
  "version": "0.1.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "bloom",
      "version": "0.1.0",
      "dependencies": {
        "peerjs": "^1.5.5"
      }
    },
    "node_modules/peerjs": {
      "version": "1.5.5"
    }
  }
}
`;

const OLD_CHANGELOG = `# 更新紀錄

## v0.1.0 — 2026-12-01

- 第一版。
`;

const DOCS = {
  'CONFIG.bugSpeed': { name: '枯萎蟲速度' },
  'WEAPONS.dew.fire.heal': { name: '露珠瓶 治療量' },
};

const GOOD_BALANCE = {
  base: 100,
  tolerance: 0.25,
  weapons: [
    { id: 'can', name: '噴壺', value: 100 },
    { id: 'dew', name: '露珠瓶', value: 90 },
  ],
};

interface Setup {
  branch?: string;
  status?: string;
  headConfig?: string;
  headLayout?: string;
  balance?: typeof GOOD_BALANCE;
  /** 指令（用空白串起來）→ 失敗時的結果 */
  failures?: Record<string, { code: number; output: string }>;
  changelog?: string;
  withPublish?: boolean;
}

function harness(setup: Setup = {}) {
  const files: Record<string, string> = {
    'src/config.ts': WORK_CONFIG,
    'src/ui/layout.json': WORK_LAYOUT,
    'package.json': PACKAGE_JSON,
    'package-lock.json': PACKAGE_LOCK,
  };
  if (setup.changelog !== undefined) files['CHANGELOG.md'] = setup.changelog;
  const calls: string[][] = [];
  const removed: string[] = [];
  const outputs: Record<string, string> = {
    'git rev-parse --abbrev-ref HEAD': `${setup.branch ?? 'main'}\n`,
    'git status --porcelain': setup.status ?? ' M src/config.ts\n M src/ui/layout.json\n',
    'git show HEAD:src/config.ts': setup.headConfig ?? HEAD_CONFIG,
    'git show HEAD:src/ui/layout.json': setup.headLayout ?? HEAD_LAYOUT,
  };
  const deps: EditorDeps = {
    async readFile(path) {
      const text = files[path];
      if (text === undefined) throw new Error(`找不到檔案：${path}`);
      return text;
    },
    async writeFile(path, content) {
      files[path] = content;
    },
    async run(command, args) {
      calls.push([command, ...args]);
      const key = [command, ...args].join(' ');
      const failure = setup.failures?.[key] ?? Object.entries(setup.failures ?? {}).find(([k]) => key.startsWith(k))?.[1];
      if (failure) return failure;
      return { code: 0, output: outputs[key] ?? '' };
    },
    publish: setup.withPublish === false ? undefined : {
      async measureBalance() {
        return setup.balance ?? GOOD_BALANCE;
      },
      async removeFile(path) {
        removed.push(path);
        delete files[path];
      },
      nodePath: NODE,
      now: () => new Date(2026, 11, 20, 9, 30),
    },
  };
  const backend = createEditorBackend(deps, DOCS as never);
  /** 只看會改動東西的指令（排除讀取狀態的 git 指令）。 */
  const mutating = () => calls.filter((c) => !(c[0] === 'git' && ['show', 'rev-parse', 'status'].includes(c[1])));
  return { backend, files, calls, removed, mutating };
}

const post = (backend: ReturnType<typeof harness>['backend'], body: unknown = { confirm: true }) =>
  backend.handleRequest({ headers: LOCAL, method: 'POST', path: PUBLISH_PATH, body });
const preview = (backend: ReturnType<typeof harness>['backend']) =>
  backend.handleRequest({ headers: LOCAL, method: 'GET', path: PUBLISH_PREVIEW_PATH });

describe('調整頁後端：發布預覽', () => {
  it('列出改過的數值（中文名稱、舊值 → 新值）與版面區塊，並附上前置檢查結果', async () => {
    const { backend } = harness();

    const res = await preview(backend);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      version: '0.1.0',
      nextVersion: '0.1.1',
      values: [
        { path: 'CONFIG.bugSpeed', name: '枯萎蟲速度', from: '125', to: '150', summary: '枯萎蟲速度：125 → 150' },
        { path: 'WEAPONS.dew.fire.heal', name: '露珠瓶 治療量', from: '15', to: '20', summary: '露珠瓶 治療量：15 → 20' },
        { path: 'WEAPONS.dew.fire.arc', name: 'WEAPONS.dew.fire.arc', from: '28°', to: '40°', summary: 'WEAPONS.dew.fire.arc：28° → 40°' },
      ],
      layout: [
        {
          screen: 'title',
          block: 'logo',
          label: '標題畫面「遊戲名稱與標語」',
          fields: [{ name: 'y', from: '150', to: '160' }],
          summary: '標題畫面「遊戲名稱與標語」：y 150 → 160',
        },
        {
          screen: 'lobby',
          block: 'panel',
          label: '大廳「武器資訊面板」',
          fields: [
            { name: 'x', from: '558', to: '540' },
            { name: '縮放', from: '1', to: '1.1' },
          ],
          summary: '大廳「武器資訊面板」：x 558 → 540、縮放 1 → 1.1',
        },
      ],
      checks: [
        { id: 'branch', label: '目前在 main 分支', ok: true, detail: '' },
        { id: 'files', label: '未提交的修改只限設定檔與版面檔', ok: true, detail: '' },
        { id: 'changes', label: '至少有一項數值或版面修改', ok: true, detail: '' },
        { id: 'throughput', label: '每把武器的淨化吞吐量都在噴壺的 ±25% 內', ok: true, detail: '' },
      ],
      canPublish: true,
    });
  });

  it('設定檔新增的欄位，舊值顯示「（無）」；移除的欄位，新值顯示「（無）」', async () => {
    const { backend } = harness({ headConfig: HEAD_CONFIG.replace('  tickRate: 20,\n', '  extra: 7,\n') });

    const res = await preview(backend);

    expect((res.body as { values: { summary: string }[] }).values.map((v) => v.summary)).toEqual([
      '枯萎蟲速度：125 → 150',
      'CONFIG.tickRate：（無） → 20',
      'CONFIG.extra：7 → （無）',
      '露珠瓶 治療量：15 → 20',
      'WEAPONS.dew.fire.arc：28° → 40°',
    ]);
  });

  it('不可信來源的請求被拒絕，不會執行任何指令', async () => {
    const { backend, calls } = harness();

    const res = await backend.handleRequest({ headers: { host: 'localhost:5173', origin: 'http://evil.example' }, method: 'GET', path: PUBLISH_PREVIEW_PATH });
    const res2 = await backend.handleRequest({ headers: { host: '192.168.1.5:5173' }, method: 'POST', path: PUBLISH_PATH, body: { confirm: true } });

    expect(res.status).toBe(403);
    expect(res2.status).toBe(403);
    expect(calls).toEqual([]);
  });
});

const EXPECTED_ENTRY = `## v0.1.1 — 2026-12-20

### 數值

- 枯萎蟲速度：125 → 150
- 露珠瓶 治療量：15 → 20
- WEAPONS.dew.fire.arc：28° → 40°

### UI

- 標題畫面「遊戲名稱與標語」：y 150 → 160
- 大廳「武器資訊面板」：x 558 → 540、縮放 1 → 1.1

`;

describe('調整頁後端：發布成功', () => {
  it('指令依序是「跑測試 → git add → git commit → git push」', async () => {
    const { backend, mutating } = harness({ changelog: OLD_CHANGELOG });

    const res = await post(backend);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, version: '0.1.1', entry: EXPECTED_ENTRY, message: '已發布 v0.1.1；正式版一兩分鐘後會更新。' });
    expect(mutating()).toEqual([
      [NODE, ...VITEST],
      ['git', 'add', '--', ...PUBLISH_FILES],
      ['git', 'commit', '-m', COMMIT_MESSAGE, '--', ...PUBLISH_FILES],
      ['git', 'push'],
    ]);
  });

  it('版本號 0.1.0 → 0.1.1：package.json 與鎖定檔的兩處都改，其餘文字一字不動', async () => {
    const { backend, files } = harness({ changelog: OLD_CHANGELOG });

    await post(backend);

    expect(files['package.json']).toBe(PACKAGE_JSON.replace('"version": "0.1.0"', '"version": "0.1.1"'));
    expect(files['package-lock.json']).toBe(
      PACKAGE_LOCK.replace('  "version": "0.1.0",\n  "lockfileVersion"', '  "version": "0.1.1",\n  "lockfileVersion"').replace('      "version": "0.1.0",\n      "dependencies"', '      "version": "0.1.1",\n      "dependencies"'),
    );
    // 依賴套件自己的版本（1.5.5）不能被動到
    expect(files['package-lock.json']).toContain('"node_modules/peerjs": {\n      "version": "1.5.5"');
  });

  it('更新紀錄：新的一筆放在標題下方、舊紀錄之上，含舊值與新值、版面修改與日期', async () => {
    const { backend, files } = harness({ changelog: OLD_CHANGELOG });

    await post(backend);

    expect(files['CHANGELOG.md']).toBe(`# 更新紀錄

${EXPECTED_ENTRY}## v0.1.0 — 2026-12-01

- 第一版。
`);
  });

  it('沒有更新紀錄檔時建立一份，開頭有標題', async () => {
    const { backend, files } = harness();

    await post(backend);

    expect(files['CHANGELOG.md']).toBe(`# 更新紀錄\n\n${EXPECTED_ENTRY}`);
  });

  it('版本號只改 patch：0.1.9 → 0.1.10', async () => {
    const { backend, files } = harness({ changelog: OLD_CHANGELOG });
    files['package.json'] = PACKAGE_JSON.replace('0.1.0', '0.1.9');
    files['package-lock.json'] = PACKAGE_LOCK.replaceAll('"version": "0.1.0"', '"version": "0.1.9"');

    const res = await post(backend);

    expect((res.body as { version: string }).version).toBe('0.1.10');
    expect(files['package.json']).toContain('"version": "0.1.10"');
  });
});

describe('調整頁後端：發布失敗', () => {
  const failingTest = {
    [`${NODE} ${VITEST.join(' ')}`]: {
      code: 1,
      output: ' ✓ src/a.test.ts\n FAIL  src/sim/weapons.test.ts > 淨化吞吐量 > dew 的淨化量在噴壺的允許範圍內（±25%）\nAssertionError: expected 70 to be >= 75\n FAIL  src/sim/weapons.test.ts > 淨化吞吐量 > dew 的淨化量在噴壺的允許範圍內（±25%）\n Test Files  1 failed\n',
    },
  };

  it('測試失敗：沒有 commit、沒有 push，3 個檔案維持原樣，錯誤包含失敗的項目', async () => {
    const { backend, files, mutating } = harness({ changelog: OLD_CHANGELOG, failures: failingTest });

    const res = await post(backend);

    expect(res.status).toBe(500);
    const body = res.body as { ok: boolean; stage: string; error: string; failedTests: string[] };
    expect(body.ok).toBe(false);
    expect(body.stage).toBe('test');
    expect(body.failedTests).toEqual(['FAIL  src/sim/weapons.test.ts > 淨化吞吐量 > dew 的淨化量在噴壺的允許範圍內（±25%）']);
    expect(body.error).toContain('FAIL  src/sim/weapons.test.ts > 淨化吞吐量 > dew 的淨化量在噴壺的允許範圍內（±25%）');
    expect(mutating()).toEqual([[NODE, ...VITEST]]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['package-lock.json']).toBe(PACKAGE_LOCK);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });

  it('push 失敗（遠端比本機新）：先撤銷這次 commit，3 個檔案還原，錯誤附上下一步建議', async () => {
    const { backend, files, mutating } = harness({
      changelog: OLD_CHANGELOG,
      failures: { 'git push': { code: 1, output: ' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\n' } },
    });

    const res = await post(backend);

    expect(res.status).toBe(500);
    const body = res.body as { ok: boolean; stage: string; error: string; hint: string };
    expect(body.stage).toBe('push');
    expect(body.error).toContain('push 失敗');
    expect(body.error).toContain('fetch first');
    expect(body.hint).toBe('遠端比本機新，請先 git pull（或 git pull --rebase）把遠端的修改合進來，再重新發布。');
    expect(mutating().slice(-2)).toEqual([['git', 'push'], ['git', 'reset', '--mixed', 'HEAD~1']]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['package-lock.json']).toBe(PACKAGE_LOCK);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
    // 設定檔與版面檔的修改留在工作區
    expect(files['src/config.ts']).toBe(WORK_CONFIG);
    expect(files['src/ui/layout.json']).toBe(WORK_LAYOUT);
  });

  it('push 失敗而且原本沒有更新紀錄檔：剛建立的更新紀錄被刪掉', async () => {
    const { backend, files, removed } = harness({ failures: { 'git push': { code: 1, output: 'fatal: unable to access' } } });

    await post(backend);

    expect(removed).toEqual(['CHANGELOG.md']);
    expect('CHANGELOG.md' in files).toBe(false);
    expect(files['package.json']).toBe(PACKAGE_JSON);
  });

  it('commit 失敗：不會 push，取消暫存，3 個檔案還原', async () => {
    const { backend, files, mutating } = harness({
      changelog: OLD_CHANGELOG,
      failures: { 'git commit': { code: 1, output: 'Author identity unknown' } },
    });

    const res = await post(backend);

    expect((res.body as { stage: string }).stage).toBe('commit');
    expect(mutating().map((c) => c.slice(0, 2).join(' '))).toEqual([`${NODE} ${VITEST[0]}`, 'git add', 'git commit', 'git reset']);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['package-lock.json']).toBe(PACKAGE_LOCK);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });
});

describe('調整頁後端：發布前置檢查', () => {
  /** 被拒絕時：沒有跑測試、沒有改任何檔案。 */
  async function expectRejected(setup: Setup, reason: string) {
    const h = harness({ changelog: OLD_CHANGELOG, ...setup });
    const res = await post(h.backend);
    expect(res.status).toBe(400);
    const body = res.body as { ok: boolean; stage: string; error: string };
    expect(body.ok).toBe(false);
    expect(body.stage).toBe('precheck');
    expect(body.error).toContain(reason);
    expect(h.mutating()).toEqual([]);
    expect(h.files['package.json']).toBe(PACKAGE_JSON);
    expect(h.files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  }

  it('不在 main 分支：拒絕，說明目前的分支', async () => {
    await expectRejected({ branch: 'feat/weapons' }, '目前在「feat/weapons」分支，只能在 main 分支發布');
  });

  it('有設定檔與版面檔以外的未提交修改：拒絕，列出是哪些檔案', async () => {
    await expectRejected({ status: ' M src/config.ts\n M src/sim/sim.ts\nM  README.md\n' }, '還有其他未提交的修改：src/sim/sim.ts、README.md');
  });

  it('沒有任何修改：拒絕', async () => {
    await expectRejected({ status: '' }, '沒有東西可以發布');
  });

  it('沒追蹤的檔案不算其他修改（它們不會被這次 commit 帶進去）', async () => {
    const { backend } = harness({ status: ' M src/config.ts\n?? notes.txt\n' });
    const res = await post(backend);
    expect(res.status).toBe(200);
  });

  it('吞吐量超出範圍：拒絕並列出是哪幾把武器', async () => {
    await expectRejected(
      {
        balance: {
          base: 100,
          tolerance: 0.25,
          weapons: [
            { id: 'can', name: '噴壺', value: 100 },
            { id: 'hose', name: '澆花水管', value: 130 },
            { id: 'dew', name: '露珠瓶', value: 70 },
            { id: 'jet', name: '氣泡槍', value: 75 },
          ],
        },
      },
      '這幾把武器的淨化吞吐量超出範圍：澆花水管（130）、露珠瓶（70）；噴壺是 100，允許 75～125',
    );
  });

  it('吞吐量剛好在邊界上：通過', async () => {
    const { backend } = harness({
      balance: { base: 100, tolerance: 0.25, weapons: [{ id: 'a', name: '甲', value: 75 }, { id: 'b', name: '乙', value: 125 }] },
    });
    const res = await post(backend);
    expect(res.status).toBe(200);
  });

  it('預覽的前置檢查也會列出沒通過的原因，canPublish 為 false', async () => {
    const { backend } = harness({ branch: 'dev' });

    const res = await preview(backend);

    const body = res.body as { canPublish: boolean; checks: { id: string; ok: boolean; detail: string }[] };
    expect(body.canPublish).toBe(false);
    expect(body.checks.find((c) => c.id === 'branch')).toEqual({ id: 'branch', label: '目前在 main 分支', ok: false, detail: '目前在「dev」分支，只能在 main 分支發布' });
  });

  it('沒有帶 confirm: true 的發布請求被拒絕，不會執行任何指令', async () => {
    const { backend, calls } = harness();
    const res = await post(backend, {});
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('沒有設定發布依賴時回傳 501', async () => {
    const { backend } = harness({ withPublish: false });
    expect((await preview(backend)).status).toBe(501);
  });
});

describe('調整頁後端：發布與儲存排隊', () => {
  it('發布進行中收到的儲存請求，要等發布做完才處理', async () => {
    const { backend, files } = harness({ changelog: OLD_CHANGELOG });
    files['src/config.ts'] = 'export const CONFIG = {\n  bugSpeed: 150,\n};\n';
    const order: string[] = [];
    const published = post(backend).then(() => order.push('發布'));
    const saved = backend.saveValues({ 'CONFIG.bugSpeed': 160 }).then(() => order.push('儲存'));

    await Promise.all([published, saved]);

    expect(order).toEqual(['發布', '儲存']);
  });
});
