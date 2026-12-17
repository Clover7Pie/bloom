import { describe, expect, it } from 'vitest';
import pkgText from '../package.json?raw';
import { APP_VERSION } from './version';

describe('版本號', () => {
  it('測試環境讀得到，且與套件設定檔的版本一致', () => {
    const pkg = JSON.parse(pkgText) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
