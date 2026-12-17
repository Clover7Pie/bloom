import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { editorPlugin } from './tools/editorPlugin.ts';

// 版本號的唯一來源是 package.json 的 version；建置、開發伺服器與測試都透過 define 注入成 __APP_VERSION__。
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  // 調整頁（editor.html）只存在於開發伺服器：外掛 apply 為 'serve'，而且建置只以 index.html 為入口。
  plugins: [editorPlugin()],
  test: {
    include: ['src/**/*.test.ts'],
  },
});
