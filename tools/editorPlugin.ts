// 調整頁的 Vite 外掛：只在開發伺服器（vite serve）啟用，正式建置（vite build）完全不會載入它。
// 這裡只負責「收發 HTTP」與「提供真實的檔案讀寫、指令執行」；所有邏輯都在 src/editor/backend.ts。
// 這個檔案在 src 之外，不受 tsconfig 型別檢查（專案沒有裝 @types/node），所以保持簡單。
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** 後端核心用 Vite 自己的轉換載入（不打包進設定檔），改了 src/editor 底下的程式，重啟開發伺服器就會生效。 */
export function editorPlugin(): Plugin {
  return {
    name: 'bloom-editor',
    apply: 'serve',
    configureServer(server) {
      const root = server.config.root;
      const loaded = server.ssrLoadModule('/src/editor/backend.ts') as Promise<typeof import('../src/editor/backend')>;
      const backendPromise = loaded.then(({ createEditorBackend }) => createEditorBackend({
        readFile: (path) => readFile(resolve(root, path), 'utf8'),
        writeFile: (path, content) => writeFile(resolve(root, path), content, 'utf8'),
        run: (command, args) =>
          new Promise((done) => {
            const child = spawn(command, args, { cwd: root, shell: process.platform === 'win32' });
            let output = '';
            child.stdout?.on('data', (d: Buffer) => (output += d));
            child.stderr?.on('data', (d: Buffer) => (output += d));
            child.on('error', (e: Error) => done({ code: -1, output: e.message }));
            child.on('close', (code: number | null) => done({ code: code ?? -1, output }));
          }),
      }));

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!url.pathname.startsWith('/__editor/api')) return next();

        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };

        let body: unknown;
        if (req.method === 'POST') {
          // 只收 application/json：別的網站的表單無法用簡單請求偷偷改你的設定檔
          if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
            return send(415, { ok: false, error: '請求必須是 application/json' });
          }
          let raw = '';
          for await (const chunk of req) raw += chunk;
          try {
            body = raw ? JSON.parse(raw) : undefined;
          } catch {
            return send(400, { ok: false, error: '請求內容不是合法的 JSON' });
          }
        }

        try {
          const backend = await backendPromise;
          const result = await backend.handleRequest({ method: req.method ?? 'GET', path: url.pathname, body });
          send(result.status, result.body);
        } catch (e) {
          send(500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}
