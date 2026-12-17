import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// 版本號的唯一來源是 package.json 的 version；建置、開發伺服器與測試都透過 define 注入成 __APP_VERSION__。
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
