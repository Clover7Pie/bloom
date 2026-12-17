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
  failures?: Record<string, { code: number; output: string; timedOut?: boolean }>;
  /** 每次執行指令之前呼叫（用來模擬「測試進行中，檔案被改掉」之類的事） */
  onRun?: (key: string, files: Record<string, string>) => void;
  /** 執行到這個指令時停住（通知 reached），直到 release 完成才繼續：用來讓發布真的「進行到一半」 */
  hold?: { on: string; reached: () => void; release: Promise<void> };
  /** 讀這個檔案時丟出的錯誤（預設：不存在的檔案丟 ENOENT） */
  readErrors?: Record<string, Error>;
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
  /** 每個指令（用空白串起來）收到的逾時設定 */
  const timeouts: Record<string, number | undefined> = {};
  const writes: string[] = [];
  const removed: string[] = [];
  const outputs: Record<string, string> = {
    'git rev-parse --abbrev-ref HEAD': `${setup.branch ?? 'main'}\n`,
    'git status --porcelain': setup.status ?? ' M src/config.ts\n M src/ui/layout.json\n',
    'git show HEAD:src/config.ts': setup.headConfig ?? HEAD_CONFIG,
    'git show HEAD:src/ui/layout.json': setup.headLayout ?? HEAD_LAYOUT,
  };
  const deps: EditorDeps = {
    async readFile(path) {
      const failure = setup.readErrors?.[path];
      if (failure) throw failure;
      const text = files[path];
      if (text === undefined) throw Object.assign(new Error(`找不到檔案：${path}`), { code: 'ENOENT' });
      return text;
    },
    async writeFile(path, content) {
      writes.push(path);
      files[path] = content;
    },
    async run(command, args, options) {
      calls.push([command, ...args]);
      const key = [command, ...args].join(' ');
      timeouts[key] = options?.timeoutMs;
      setup.onRun?.(key, files);
      if (setup.hold && key === setup.hold.on) {
        setup.hold.reached();
        await setup.hold.release;
      }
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
  return { backend, files, calls, removed, writes, timeouts, mutating };
}

type Backend = ReturnType<typeof harness>['backend'];
const preview = (backend: Backend) => backend.handleRequest({ headers: LOCAL, method: 'GET', path: PUBLISH_PREVIEW_PATH });
/** 沒指定內容時，先取預覽、帶上預覽給的 fingerprint 再發布（就像調整頁一樣）。 */
async function post(backend: Backend, body?: unknown) {
  const sent = body ?? { confirm: true, fingerprint: ((await preview(backend)).body as { fingerprint: string }).fingerprint };
  return backend.handleRequest({ headers: LOCAL, method: 'POST', path: PUBLISH_PATH, body: sent });
}

describe('調整頁後端：發布預覽', () => {
  it('列出改過的數值（中文名稱、舊值 → 新值）與版面區塊，並附上前置檢查結果', async () => {
    const { backend } = harness();

    const res = await preview(backend);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      version: '0.1.0',
      nextVersion: '0.1.1',
      fingerprint: '166-49a9d96a',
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
    const res = await post(backend, { fingerprint: 'x' });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('沒有帶 fingerprint 的發布請求被拒絕，不會執行任何指令', async () => {
    const { backend, calls } = harness();
    const res = await post(backend, { confirm: true });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('沒有設定發布依賴時回傳 501', async () => {
    const { backend } = harness({ withPublish: false });
    expect((await preview(backend)).status).toBe(501);
  });
});

describe('調整頁後端：發布與儲存排隊', () => {
  it('發布進行到一半（正在跑測試）時才收到的儲存請求，要等發布做完才處理', async () => {
    let reached!: () => void;
    const inTests = new Promise<void>((r) => (reached = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { backend, files, writes } = harness({
      changelog: OLD_CHANGELOG,
      hold: { on: `${NODE} ${VITEST.join(' ')}`, reached, release: gate },
    });
    files['src/config.ts'] = 'export const CONFIG = {\n  bugSpeed: 150,\n};\n';
    const order: string[] = [];
    const fingerprint = ((await preview(backend)).body as { fingerprint: string }).fingerprint;

    const published = post(backend, { confirm: true, fingerprint }).then(() => order.push('發布'));
    await inTests; // 發布已經在跑測試，卡在那裡
    const saved = backend.saveValues({ 'CONFIG.bugSpeed': 160 }).then(() => order.push('儲存'));

    // 給儲存足夠的時間：如果它沒有排隊，早就寫完了
    await new Promise((r) => setTimeout(r, 30));
    expect(order).toEqual([]);
    expect(writes).not.toContain('src/config.ts');

    release();
    await Promise.all([published, saved]);

    expect(order).toEqual(['發布', '儲存']);
    expect(files['src/config.ts']).toContain('bugSpeed: 160');
  });
});

describe('調整頁後端：發布逾時', () => {
  const timedOut = { code: -1, output: '（逾時）', timedOut: true };

  it('每個步驟有自己的逾時：跑測試 5 分鐘、push 2 分鐘、其他 git 指令 30 秒', async () => {
    const { backend, timeouts } = harness({ changelog: OLD_CHANGELOG });

    await post(backend);

    expect(timeouts[`${NODE} ${VITEST.join(' ')}`]).toBe(300000);
    expect(timeouts['git push']).toBe(120000);
    expect(timeouts['git rev-parse --abbrev-ref HEAD']).toBe(30000);
    expect(timeouts['git status --porcelain']).toBe(30000);
    expect(timeouts[['git', 'add', '--', ...PUBLISH_FILES].join(' ')]).toBe(30000);
    expect(timeouts[['git', 'commit', '-m', COMMIT_MESSAGE, '--', ...PUBLISH_FILES].join(' ')]).toBe(30000);
  });

  it('push 逾時：撤銷 commit、3 個檔案還原，錯誤說明是逾時並建議檢查 GitHub 登入', async () => {
    const { backend, files, mutating } = harness({ changelog: OLD_CHANGELOG, failures: { 'git push': timedOut } });

    const res = await post(backend);

    const body = res.body as { stage: string; error: string; hint: string };
    expect(res.status).toBe(500);
    expect(body.stage).toBe('push');
    expect(body.error).toContain('push 逾時（超過 2 分鐘沒有結束），已終止');
    expect(body.hint).toContain('GitHub 登入');
    expect(mutating().slice(-2)).toEqual([['git', 'push'], ['git', 'reset', '--mixed', 'HEAD~1']]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['package-lock.json']).toBe(PACKAGE_LOCK);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });

  it('跑測試逾時：不 commit、不 push，檔案維持原樣，錯誤說明是逾時', async () => {
    const { backend, files, mutating } = harness({ changelog: OLD_CHANGELOG, failures: { [`${NODE} ${VITEST.join(' ')}`]: timedOut } });

    const res = await post(backend);

    const body = res.body as { stage: string; error: string };
    expect(body.stage).toBe('test');
    expect(body.error).toContain('跑測試 逾時（超過 5 分鐘沒有結束），已終止');
    expect(mutating()).toEqual([[NODE, ...VITEST]]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });

  it('git commit 逾時：不 push，取消暫存並還原，錯誤說明是逾時', async () => {
    const { backend, files, mutating } = harness({ changelog: OLD_CHANGELOG, failures: { 'git commit': timedOut } });

    const res = await post(backend);

    const body = res.body as { stage: string; error: string };
    expect(body.stage).toBe('commit');
    expect(body.error).toContain('git commit 逾時（超過 30 秒沒有結束），已終止');
    expect(mutating().map((c) => c.slice(0, 2).join(' '))).toEqual([`${NODE} ${VITEST[0]}`, 'git add', 'git commit', 'git reset']);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });

  it('預覽時 git 指令逾時：預覽的檢查顯示逾時，不能發布', async () => {
    const { backend } = harness({ failures: { 'git status': timedOut } });

    const res = await preview(backend);

    const body = res.body as { canPublish: boolean; checks: { id: string; ok: boolean; detail: string }[] };
    expect(body.canPublish).toBe(false);
    expect(body.checks.find((c) => c.id === 'files')?.detail).toContain('逾時');
  });
});

describe('調整頁後端：發布的內容與預覽、檢查時一致', () => {
  it('預覽附上設定檔與版面檔內容的 fingerprint，內容不同 fingerprint 就不同', async () => {
    const a = harness();
    const b = harness();
    b.files['src/ui/layout.json'] = WORK_LAYOUT.replace('1.1', '1.2');

    const fa = ((await preview(a.backend)).body as { fingerprint: string }).fingerprint;
    const fb = ((await preview(b.backend)).body as { fingerprint: string }).fingerprint;
    const fa2 = ((await preview(harness().backend)).body as { fingerprint: string }).fingerprint;

    expect(fa).toMatch(/^[0-9a-f]+-[0-9a-f]+$/);
    expect(fa2).toBe(fa);
    expect(fb).not.toBe(fa);
  });

  it('fingerprint 與目前內容不符：回 409，不執行任何指令、不改任何檔案', async () => {
    const { backend, files, calls, writes } = harness({ changelog: OLD_CHANGELOG });
    const fingerprint = ((await preview(backend)).body as { fingerprint: string }).fingerprint;
    files['src/config.ts'] = WORK_CONFIG.replace('heal: 20', 'heal: 99'); // 預覽之後又被改了
    calls.length = 0;

    const res = await post(backend, { confirm: true, fingerprint });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, stage: 'precheck', error: '預覽之後內容又被修改，請重新預覽' });
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('跑測試期間設定檔被改掉：中止，不 commit、不 push，3 個檔案維持原樣', async () => {
    const { backend, files, mutating, writes } = harness({
      changelog: OLD_CHANGELOG,
      onRun: (key, f) => {
        if (key === `${NODE} ${VITEST.join(' ')}`) f['src/config.ts'] = WORK_CONFIG.replace('heal: 20', 'heal: 99');
      },
    });

    const res = await post(backend);

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, stage: 'precheck' });
    expect((res.body as { error: string }).error).toContain('發布期間被修改');
    expect(mutating()).toEqual([[NODE, ...VITEST]]);
    expect(writes).toEqual([]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['package-lock.json']).toBe(PACKAGE_LOCK);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });

  it('跑測試期間版面檔被改掉：同樣中止', async () => {
    const { backend, mutating } = harness({
      onRun: (key, f) => {
        if (key === `${NODE} ${VITEST.join(' ')}`) f['src/ui/layout.json'] = WORK_LAYOUT.replace('160', '170');
      },
    });

    const res = await post(backend);

    expect(res.status).toBe(409);
    expect(mutating()).toEqual([[NODE, ...VITEST]]);
  });
});

describe('調整頁後端：讀檔錯誤與更新紀錄檔', () => {
  it('讀更新紀錄檔時發生 ENOENT 以外的錯誤（例如 EBUSY）：發布失敗，沒有任何檔案被覆寫或刪除', async () => {
    const { backend, files, writes, removed, mutating } = harness({
      changelog: OLD_CHANGELOG,
      readErrors: { 'CHANGELOG.md': Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' }) },
    });

    const res = await post(backend);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ ok: false, stage: 'precheck' });
    expect((res.body as { error: string }).error).toContain('resource busy or locked');
    expect(writes).toEqual([]);
    expect(removed).toEqual([]);
    expect(mutating()).toEqual([]);
    expect(files['package.json']).toBe(PACKAGE_JSON);
    expect(files['CHANGELOG.md']).toBe(OLD_CHANGELOG);
  });
});

describe('調整頁後端：更新紀錄、套件檔不能有未提交的狀態', () => {
  it('CHANGELOG.md 未追蹤：拒絕發布（否則會被這次 commit 一起帶進去）', async () => {
    const h = harness({ status: ' M src/config.ts\n?? CHANGELOG.md\n' });

    const res = await post(h.backend);

    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain('CHANGELOG.md（未追蹤）');
    expect(h.mutating()).toEqual([]);
  });

  it('package.json 或 package-lock.json 未追蹤：同樣拒絕', async () => {
    const h = harness({ status: ' M src/config.ts\n?? package.json\n?? package-lock.json\n' });

    const res = await post(h.backend);

    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain('package.json（未追蹤）、package-lock.json（未追蹤）');
  });

  it('其他未追蹤的檔案仍然忽略', async () => {
    const { backend } = harness({ status: ' M src/config.ts\n?? notes.txt\n?? docs/x.md\n' });
    expect((await post(backend)).status).toBe(200);
  });
});
