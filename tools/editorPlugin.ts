// 調整頁的 Vite 外掛：只在開發伺服器（vite serve）啟用，正式建置（vite build）完全不會載入它。
// 這裡只負責「收發 HTTP」與「提供真實的檔案讀寫、指令執行」；所有邏輯都在 src/editor/backend.ts。
// 這個檔案在 src 之外，不受 tsconfig 型別檢查（專案沒有裝 @types/node），所以保持簡單。
import { spawn } from 'node:child_process';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/** 請求內容的大小上限：調整頁送的都是小小的 JSON。 */
const MAX_BODY_BYTES = 1024 * 1024;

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
        // 先寫到暫存檔再改名：Vite 的檔案監看器不會讀到寫到一半的設定檔
        writeFile: async (path, content) => {
          const target = resolve(root, path);
          const temp = `${target}.editor-tmp`;
          await writeFile(temp, content, 'utf8');
          await rename(temp, target);
        },
        run: (command, args, options?: { timeoutMs?: number }) =>
          new Promise((done) => {
            // 不經過 shell：參數原樣交給程式，不會被當成指令解讀（要執行的必須是真正的執行檔，例如 git 或 node）
            // stdin 關掉、不讓 git 跳出帳密提示（否則 push 需要認證時會永遠等下去）
            const child = spawn(command, args, {
              cwd: root,
              shell: false,
              stdio: ['ignore', 'pipe', 'pipe'],
              env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
            });
            let output = '';
            let finished = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const finish = (result: { code: number; output: string; timedOut?: boolean }) => {
              if (finished) return;
              finished = true;
              if (timer) clearTimeout(timer);
              done(result);
            };
            child.stdout?.on('data', (d: Buffer) => (output += d));
            child.stderr?.on('data', (d: Buffer) => (output += d));
            child.on('error', (e: Error) => finish({ code: -1, output: e.message }));
            child.on('close', (code: number | null) => finish({ code: code ?? -1, output }));
            if (options?.timeoutMs) {
              timer = setTimeout(() => {
                // 終止整個程序樹（vitest 會開子程序；git push 會開 credential helper 與 ssh）
                if (process.platform === 'win32' && child.pid) {
                  spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', shell: false }).on('error', () => child.kill());
                } else {
                  child.kill('SIGKILL');
                }
                finish({ code: -1, output: `${output}（逾時）`, timedOut: true });
              }, options.timeoutMs);
            }
          }),
        // 發布流程需要的依賴
        publish: {
          // 後端是開發伺服器啟動時載入一次的模組，所以吞吐量每次都重新載入「磁碟上最新的設定」與量測模組來算
          // （Vite 在檔案變動時會讓模組失效）；不能用後端自己 import 的那份，它的 CONFIG 可能是舊的。
          measureBalance: async () => {
            const { CONFIG, WEAPON_IDS, WEAPONS } = (await server.ssrLoadModule('/src/config.ts')) as typeof import('../src/config');
            const { throughput } = (await server.ssrLoadModule('/src/sim/balance.ts')) as typeof import('../src/sim/balance');
            return {
              base: throughput('can'),
              tolerance: CONFIG.throughputTolerance,
              weapons: WEAPON_IDS.map((id) => ({ id, name: WEAPONS[id].name, value: throughput(id) })),
            };
          },
          removeFile: (path) => rm(resolve(root, path), { force: true }),
          nodePath: process.execPath,
          now: () => new Date(),
        },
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
          let raw: string;
          try {
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of req as AsyncIterable<Buffer>) {
              size += chunk.length;
              if (size > MAX_BODY_BYTES) return send(413, { ok: false, error: '請求內容太大' });
              chunks.push(chunk);
            }
            raw = Buffer.concat(chunks).toString('utf8'); // 整段接起來再解碼，多位元組字元不會被切壞
          } catch {
            return; // 連線在上傳途中中斷：沒有對象可以回應，也不讓例外弄垮開發伺服器
          }
          try {
            body = raw ? JSON.parse(raw) : undefined;
          } catch {
            return send(400, { ok: false, error: '請求內容不是合法的 JSON' });
          }
        }

        try {
          const backend = await backendPromise;
          const headers = { host: req.headers.host, origin: req.headers.origin };
          const result = await backend.handleRequest({ headers, method: req.method ?? 'GET', path: url.pathname, body });
          send(result.status, result.body);
        } catch (e) {
          send(500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}
