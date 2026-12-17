// 調整頁後端的核心：與 Vite、Node 都無關，檔案讀寫與指令執行由外面注入，測試可以換成假的。
// 只允許讀寫 CONFIG_FILE 這一個檔案，不接受任意路徑。

import { API_BASE, parseFieldPath } from './api';
import { findNode, listLeaves, replaceValue } from './configSource';
import { FIELD_DOCS, FIELD_GROUPS, type FieldDoc } from './fieldDocs';
import { createPublisher, handlePublishRequest, type PublishEnv, type RunOptions, type RunResult } from './publish';

/** 唯一允許寫入的檔案（相對於專案根目錄）。 */
export const CONFIG_FILE = 'src/config.ts';
/** 這張票券開放編輯的頂層常數；武器表之後的票券再加入。 */
const EDITABLE_ROOTS: readonly string[] = ['CONFIG'];

export { API_BASE, parseFieldPath };

export type { RunResult, RunOptions } from './publish';

export interface EditorDeps {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  /** 執行指令（跑測試、git…）；options.timeoutMs 內沒結束就終止，回傳 timedOut。 */
  run(command: string, args: string[], options?: RunOptions): Promise<RunResult>;
  /** 發布流程需要的其餘依賴（吞吐量量測、刪檔、node 路徑、時鐘）；沒有提供時，發布的 API 回傳 501。 */
  publish?: PublishEnv;
}

export interface FieldInfo {
  /** 欄位路徑字串，例如 'CONFIG.difficulty.1.nestHp' */
  path: string;
  /** number = 可編輯的數字；expr = 值是算式，目前唯讀 */
  kind: 'number' | 'expr';
  /** kind === 'number' 時，設定檔裡目前的值 */
  value: number | null;
  /** 設定檔裡這個值的原始文字，例如 '1 / 12' */
  text: string;
  /** 說明表裡的這一筆；缺少時是 undefined（測試會擋下） */
  doc: FieldDoc | undefined;
}

export interface FieldListing {
  groups: readonly string[];
  fields: FieldInfo[];
}

export type SaveResult = { ok: true; changed: { path: string; from: string; to: string }[] } | { ok: false; error: string };

/** 判斷請求來源用的標頭（小寫鍵名，與 Node 的 req.headers 相同）。 */
export interface RequestHeaders {
  host?: string;
  origin?: string;
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** 去掉埠號，例如 localhost:5173 → localhost、[::1]:5173 → [::1]。 */
function hostnameOf(host: string): string {
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0];
}

/**
 * 只接受本機調整頁自己送出的請求：Host 必須是本機位址（擋掉區網連線與 DNS rebinding），
 * 有 Origin 時必須和 Host 同源（擋掉其他網站或本機其他服務透過瀏覽器送來的請求）。
 * 不依賴 Vite 的 CORS 設定，因為之後這個後端還會執行 git commit／push。
 */
export function isTrustedRequest(headers: RequestHeaders | undefined): boolean {
  const host = headers?.host?.toLowerCase();
  if (!host || !LOCAL_HOSTNAMES.has(hostnameOf(host))) return false;
  const origin = headers?.origin?.toLowerCase();
  if (origin === undefined) return true;
  return origin === `http://${host}` || origin === `https://${host}`;
}

export interface ApiRequest {
  headers?: RequestHeaders;
  method: string;
  /** 不含查詢字串的網址路徑 */
  path: string;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}


export function formatNumber(n: number): string {
  return String(Object.is(n, -0) ? 0 : n);
}

/** 找出沒有說明的欄位路徑；說明表完整性測試用它。 */
export function undocumentedPaths(listing: FieldListing): string[] {
  return listing.fields.filter((f) => !f.doc).map((f) => f.path);
}

/** docs 預設用正式的說明表；測試可以換成故意少一筆的版本。 */
export function createEditorBackend(deps: EditorDeps, docs: Readonly<Record<string, FieldDoc>> = FIELD_DOCS) {
  async function listFields(): Promise<FieldListing> {
    const source = await deps.readFile(CONFIG_FILE);
    const fields: FieldInfo[] = [];
    for (const root of EDITABLE_ROOTS) {
      for (const leaf of listLeaves(source, root)) {
        if (leaf.node.kind !== 'number' && leaf.node.kind !== 'expr') continue; // 字串與字串陣列不進表單
        const path = leaf.path.join('.');
        fields.push({
          path,
          kind: leaf.node.kind,
          value: leaf.node.kind === 'number' ? (leaf.node.value ?? null) : null,
          text: source.slice(leaf.node.start, leaf.node.end),
          doc: docs[path],
        });
      }
    }
    return { groups: FIELD_GROUPS, fields };
  }

  // 改檔案的動作一次只做一個：讀、改、寫之間不會被另一個請求插隊而蓋掉彼此的修改
  let queue: Promise<unknown> = Promise.resolve();
  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }

  const publisher = deps.publish ? createPublisher({ readFile: deps.readFile, writeFile: deps.writeFile, run: deps.run, ...deps.publish }, docs) : undefined;

  function saveValues(changes: Record<string, number>): Promise<SaveResult> {
    return serialized(() => saveValuesNow(changes));
  }

  async function saveValuesNow(changes: Record<string, number>): Promise<SaveResult> {
    let source = await deps.readFile(CONFIG_FILE);
    const changed: { path: string; from: string; to: string }[] = [];
    for (const [path, value] of Object.entries(changes)) {
      const segments = parseFieldPath(path);
      if (!EDITABLE_ROOTS.includes(String(segments[0]))) return { ok: false, error: `不能修改這個欄位：${path}` };
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, error: `欄位的新值必須是數字：${path}` };
      const node = findNode(source, segments);
      if (!node) return { ok: false, error: `設定檔裡沒有這個欄位：${path}` };
      if (node.kind !== 'number') return { ok: false, error: `這個欄位的值不是單純的數字，目前不能修改：${path}` };
      if (node.value === value) continue; // 值沒變就不動文字（保留 1.0 這種原本的寫法）
      const from = source.slice(node.start, node.end);
      const to = formatNumber(value);
      source = replaceValue(source, segments, to);
      changed.push({ path, from, to });
    }
    if (changed.length > 0) await deps.writeFile(CONFIG_FILE, source);
    return { ok: true, changed };
  }

  /** HTTP 介面：把「方法＋路徑＋已解析的 JSON」換成「狀態碼＋JSON」，Vite 外掛只負責收發。 */
  async function handleRequest(req: ApiRequest): Promise<ApiResponse> {
    if (!isTrustedRequest(req.headers)) {
      return { status: 403, body: { ok: false, error: '只接受本機調整頁送出的請求' } };
    }
    try {
      if (req.method === 'GET' && req.path === `${API_BASE}/fields`) {
        return { status: 200, body: await listFields() };
      }
      if (req.method === 'POST' && req.path === `${API_BASE}/save`) {
        const changes = (req.body as { changes?: unknown } | null | undefined)?.changes;
        if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) {
          return { status: 400, body: { ok: false, error: '請求內容應為 { changes: { 欄位路徑: 數字 } }' } };
        }
        const result = await saveValues(changes as Record<string, number>);
        return { status: result.ok ? 200 : 400, body: result };
      }
      const published = await handlePublishRequest(publisher, serialized, req);
      if (published) return published;
      return { status: 404, body: { ok: false, error: '沒有這個 API' } };
    } catch (e) {
      return { status: 500, body: { ok: false, error: e instanceof Error ? e.message : String(e) } };
    }
  }

  return { listFields, saveValues, handleRequest };
}

export type EditorBackend = ReturnType<typeof createEditorBackend>;
