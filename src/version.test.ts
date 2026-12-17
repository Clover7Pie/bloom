import { describe, expect, it } from 'vitest';
import changelog from '../CHANGELOG.md?raw';
import pkgText from '../package.json?raw';
import { prependChangelog } from './editor/publish';
import { APP_VERSION } from './version';

describe('版本號', () => {
  it('測試環境讀得到，且與套件設定檔的版本一致', () => {
    const pkg = JSON.parse(pkgText) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('更新紀錄（CHANGELOG.md）', () => {
  const text = changelog.replace(/\r\n/g, '\n');
  const entryHeads = [...text.matchAll(/^## v(\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})$/gm)];

  it('以標題開頭，最新的一筆就是目前的版本號', () => {
    expect(text.startsWith('# 更新紀錄\n')).toBe(true);
    expect(entryHeads.length).toBeGreaterThan(0);
    expect(entryHeads[0][1]).toBe(APP_VERSION);
  });

  it('每一筆的標題格式都是「## v版本 — 日期」，沒有別的二級標題', () => {
    const allH2 = text.match(/^## .*$/gm) ?? [];
    expect(allH2).toHaveLength(entryHeads.length);
  });

  it('版本號由新到舊排列，不重複', () => {
    const versions = entryHeads.map((m) => m[1].split('.').map(Number));
    for (let i = 1; i < versions.length; i++) {
      const [a, b] = [versions[i - 1], versions[i]];
      const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
      expect(newer, `${entryHeads[i - 1][1]} 應該比 ${entryHeads[i][1]} 新`).toBeGreaterThan(0);
    }
  });

  it('調整頁的「發布」接得上：新的一筆放在標題下方、原有的紀錄一字不少', () => {
    const entry = '## v9.9.9 — 2099-01-01\n\n### 數值\n\n- 測試：1 → 2\n\n';
    const out = prependChangelog(changelog, entry).replace(/\r\n/g, '\n');
    expect(out.startsWith('# 更新紀錄\n')).toBe(true);
    expect(out.indexOf('## v9.9.9')).toBeLessThan(out.indexOf(`## v${APP_VERSION}`));
    expect(out.replace(entry, '')).toBe(text);
  });
});
