// 設定檔掃描器：專為 src/config.ts 這種「匯出一個大物件常數」的結構寫的小型掃描器。
// 專案用 TypeScript 7，不一定有 JS 編譯器 API，所以自己掃文字：
// 輸入原始文字與欄位路徑，找出那個值在文字裡的範圍，呼叫端只替換那一段，其餘一字不動。
//
// 支援：巢狀物件、陣列（用索引）、字串（單引號、雙引號、樣板字串）、行註解與區塊註解、
//       值後面的 `as const` / `satisfies 型別`、非數字的算式（例如 `1 / 12`、`CONFIG.x`、`(28 * Math.PI) / 180`）。
// 不支援（遇到會丟錯）：展開 `...x`、計算屬性 `[k]: v`、簡寫屬性 `{ a }`、方法簡寫、陣列空洞、
//       值裡出現正規表示式字面值（掃描器會把它當一般字元，裡面的引號或括號可能讓範圍判斷錯誤）。

export type PathSegment = string | number;

export type NodeKind = 'number' | 'expr' | 'string' | 'object' | 'array';

export interface ValueNode {
  kind: NodeKind;
  /** 值在原始文字中的範圍：[start, end)，不含前後空白與註解。 */
  start: number;
  end: number;
  /** kind === 'number' 時的數值。 */
  value?: number;
  /** kind 為 object / array 時的子項（陣列的 key 是索引）。 */
  entries?: { key: PathSegment; node: ValueNode }[];
}

export class ConfigSyntaxError extends Error {
  constructor(message: string, readonly pos: number) {
    super(message);
    this.name = 'ConfigSyntaxError';
  }
}

const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[\w$]/;
const NUMBER_LITERAL = /^-?(\d[\d_]*(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i;

class Scanner {
  constructor(readonly src: string) {}

  /** 跳過空白與註解，回傳下一個有意義字元的位置。 */
  skipTrivia(i: number): number {
    const s = this.src;
    while (i < s.length) {
      const c = s[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        i++;
      } else if (c === '/' && s[i + 1] === '/') {
        while (i < s.length && s[i] !== '\n') i++;
      } else if (c === '/' && s[i + 1] === '*') {
        const close = s.indexOf('*/', i + 2);
        if (close < 0) throw new ConfigSyntaxError('區塊註解沒有結尾', i);
        i = close + 2;
      } else {
        break;
      }
    }
    return i;
  }

  /** i 指向開頭的引號，回傳結尾引號之後的位置。 */
  skipString(i: number): number {
    const s = this.src;
    const quote = s[i];
    i++;
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') {
        i += 2;
      } else if (c === quote) {
        return i + 1;
      } else if (quote === '`' && c === '$' && s[i + 1] === '{') {
        i = this.skipBalanced(i + 1);
      } else if (quote !== '`' && c === '\n') {
        throw new ConfigSyntaxError('字串沒有結尾', i);
      } else {
        i++;
      }
    }
    throw new ConfigSyntaxError('字串沒有結尾', i);
  }

  /** i 指向開括號，回傳對應閉括號之後的位置（會正確跳過字串與註解）。 */
  skipBalanced(i: number): number {
    const s = this.src;
    let depth = 0;
    while (i < s.length) {
      i = this.skipTrivia(i);
      const c = s[i];
      if (c === undefined) break;
      if (c === '"' || c === "'" || c === '`') {
        i = this.skipString(i);
        continue;
      }
      if (c === '{' || c === '[' || c === '(') depth++;
      else if (c === '}' || c === ']' || c === ')') {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    throw new ConfigSyntaxError('括號沒有成對', i);
  }

  /** 在 i 處是否剛好是獨立的關鍵字（前後不是識別字元）。 */
  isWord(i: number, word: string): boolean {
    const s = this.src;
    if (!s.startsWith(word, i)) return false;
    if (i > 0 && IDENT_PART.test(s[i - 1])) return false;
    const after = s[i + word.length];
    return after === undefined || !IDENT_PART.test(after);
  }

  /** 解析一個值（i 必須已經跳過前面的空白）。 */
  parseValue(i: number): ValueNode {
    const c = this.src[i];
    let node: ValueNode | null = null;
    if (c === '{') node = this.parseObject(i);
    else if (c === '[') node = this.parseArray(i);
    else if (c === '"' || c === "'" || c === '`') node = { kind: 'string', start: i, end: this.skipString(i) };
    // 結構值後面如果還接著運算子（例如 `[1, 2].length`、`'a' + b`），就當成算式處理。
    if (node && this.atValueEnd(node.end)) return node;
    return this.parseExpression(i);
  }

  /** 值結束後，下一個有意義的字元是不是欄位結尾（逗號、閉括號、分號、檔尾，或 as / satisfies）。 */
  private atValueEnd(i: number): boolean {
    const j = this.skipTrivia(i);
    const c = this.src[j];
    return c === undefined || c === ',' || c === '}' || c === ']' || c === ')' || c === ';' || this.isWord(j, 'as') || this.isWord(j, 'satisfies');
  }

  /** 掃描一段算式到欄位結尾；`1 / 12`、`CONFIG.x`、`(28 * Math.PI) / 180` 都屬於這一類。 */
  private parseExpression(start: number): ValueNode {
    const s = this.src;
    let i = start;
    let end = start;
    let depth = 0;
    while (i < s.length) {
      const next = this.skipTrivia(i);
      if (next !== i) {
        i = next;
        continue;
      }
      const c = s[i];
      if (depth === 0 && (c === ',' || c === '}' || c === ']' || c === ')' || c === ';')) break;
      if (depth === 0 && (this.isWord(i, 'as') || this.isWord(i, 'satisfies'))) break;
      if (c === '"' || c === "'" || c === '`') {
        i = end = this.skipString(i);
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      i++;
      end = i;
    }
    if (end === start) throw new ConfigSyntaxError('這裡應該要有一個值', start);
    const text = s.slice(start, end);
    if (NUMBER_LITERAL.test(text)) {
      return { kind: 'number', start, end, value: Number(text.replace(/_/g, '')) };
    }
    return { kind: 'expr', start, end };
  }

  /** 略過值後面的 `as const` / `satisfies 型別`，回傳之後的位置。 */
  skipTypeSuffix(i: number): number {
    const s = this.src;
    for (;;) {
      i = this.skipTrivia(i);
      if (!this.isWord(i, 'as') && !this.isWord(i, 'satisfies')) return i;
      i += s[i] === 'a' ? 2 : 9;
      let angle = 0;
      while (i < s.length) {
        const next = this.skipTrivia(i);
        if (next !== i) {
          i = next;
          continue;
        }
        const c = s[i];
        if (c === '"' || c === "'" || c === '`') {
          i = this.skipString(i);
          continue;
        }
        if (c === '(' || c === '[' || c === '{') {
          i = this.skipBalanced(i);
          continue;
        }
        if (c === '<') angle++;
        else if (c === '>' && s[i - 1] !== '=') angle--;
        else if (angle <= 0 && (c === ',' || c === '}' || c === ']' || c === ')' || c === ';')) break;
        else if (angle <= 0 && (this.isWord(i, 'as') || this.isWord(i, 'satisfies'))) break;
        i++;
      }
    }
  }

  private parseObject(start: number): ValueNode {
    const s = this.src;
    const entries: { key: PathSegment; node: ValueNode }[] = [];
    let i = start + 1;
    for (;;) {
      i = this.skipTrivia(i);
      const c = s[i];
      if (c === undefined) throw new ConfigSyntaxError('物件沒有結尾', start);
      if (c === '}') return { kind: 'object', start, end: i + 1, entries };
      if (c === '.' && s.startsWith('...', i)) throw new ConfigSyntaxError('不支援展開（...）', i);
      if (c === '[') throw new ConfigSyntaxError('不支援計算屬性名稱', i);

      let key: PathSegment;
      if (c === '"' || c === "'") {
        const e = this.skipString(i);
        key = s.slice(i + 1, e - 1);
        i = e;
      } else if (IDENT_START.test(c) || /\d/.test(c)) {
        let e = i;
        while (e < s.length && IDENT_PART.test(s[e])) e++;
        key = s.slice(i, e);
        i = e;
      } else {
        throw new ConfigSyntaxError(`看不懂的屬性名稱：${c}`, i);
      }
      i = this.skipTrivia(i);
      if (s[i] !== ':') throw new ConfigSyntaxError(`屬性「${key}」後面應該是冒號（不支援簡寫屬性與方法）`, i);
      i = this.skipTrivia(i + 1);
      const node = this.parseValue(i);
      entries.push({ key, node });
      i = this.skipTypeSuffix(node.end);
      if (s[i] === ',') i++;
      else if (s[i] !== '}') throw new ConfigSyntaxError('屬性之間應該用逗號隔開', i);
    }
  }

  private parseArray(start: number): ValueNode {
    const s = this.src;
    const entries: { key: PathSegment; node: ValueNode }[] = [];
    let i = start + 1;
    for (;;) {
      i = this.skipTrivia(i);
      const c = s[i];
      if (c === undefined) throw new ConfigSyntaxError('陣列沒有結尾', start);
      if (c === ']') return { kind: 'array', start, end: i + 1, entries };
      if (c === ',') throw new ConfigSyntaxError('不支援陣列空洞', i);
      if (c === '.' && s.startsWith('...', i)) throw new ConfigSyntaxError('不支援展開（...）', i);
      const node = this.parseValue(i);
      entries.push({ key: entries.length, node });
      i = this.skipTypeSuffix(node.end);
      if (s[i] === ',') i++;
      else if (s[i] !== ']') throw new ConfigSyntaxError('元素之間應該用逗號隔開', i);
    }
  }

  /** 在頂層找 `const NAME = ...`（含 export、型別註記），回傳那個值的節點。 */
  parseDeclaration(name: string): ValueNode {
    const s = this.src;
    let i = 0;
    let depth = 0;
    while (i < s.length) {
      const next = this.skipTrivia(i);
      if (next !== i) {
        i = next;
        continue;
      }
      const c = s[i];
      if (c === '"' || c === "'" || c === '`') {
        i = this.skipString(i);
      } else if (c === '(' || c === '[' || c === '{') {
        depth++;
        i++;
      } else if (c === ')' || c === ']' || c === '}') {
        depth--;
        i++;
      } else if (IDENT_PART.test(c)) {
        let e = i;
        while (e < s.length && IDENT_PART.test(s[e])) e++;
        const word = s.slice(i, e);
        i = e;
        if (depth === 0 && (word === 'const' || word === 'let' || word === 'var')) {
          const hit = this.tryDeclaration(i, name);
          if (hit) return hit;
        }
      } else {
        i++;
      }
    }
    throw new ConfigSyntaxError(`找不到頂層宣告：${name}`, 0);
  }

  /** i 在 `const` 之後；如果宣告的就是 name，解析它的值。 */
  private tryDeclaration(i: number, name: string): ValueNode | null {
    const s = this.src;
    i = this.skipTrivia(i);
    if (!this.isWord(i, name)) return null;
    i = this.skipTrivia(i + name.length);
    if (s[i] === ':') {
      // 型別註記：掃到第一個不屬於 `=>` 的 `=`
      let angle = 0;
      while (i < s.length) {
        const c = s[i];
        if (c === '(' || c === '[' || c === '{') {
          i = this.skipBalanced(i);
          continue;
        }
        if (c === '<') angle++;
        else if (c === '>' && s[i - 1] !== '=') angle--;
        else if (c === '=' && s[i + 1] !== '>' && angle <= 0) break;
        i++;
      }
    }
    if (s[i] !== '=') return null;
    i = this.skipTrivia(i + 1);
    return this.parseValue(i);
  }
}

/** 解析頂層常數 name 的值。 */
export function parseDeclaration(source: string, name: string): ValueNode {
  return new Scanner(source).parseDeclaration(name);
}

/** 依路徑找節點；path[0] 是頂層常數名稱。找不到回傳 undefined。 */
export function findNode(source: string, path: readonly PathSegment[]): ValueNode | undefined {
  if (path.length === 0 || typeof path[0] !== 'string') return undefined;
  let node: ValueNode;
  try {
    node = parseDeclaration(source, path[0]);
  } catch (e) {
    if (e instanceof ConfigSyntaxError) return undefined;
    throw e;
  }
  for (const seg of path.slice(1)) {
    const hit = node.entries?.find((entry) => String(entry.key) === String(seg));
    if (!hit) return undefined;
    node = hit.node;
  }
  return node;
}

/** 把路徑指到的值換成 newText，其餘文字一字不動。路徑不存在時丟錯。 */
export function replaceValue(source: string, path: readonly PathSegment[], newText: string): string {
  const node = findNode(source, path);
  if (!node) throw new Error(`設定檔裡找不到欄位：${path.join('.')}`);
  return source.slice(0, node.start) + newText + source.slice(node.end);
}

export interface Leaf {
  path: PathSegment[];
  node: ValueNode;
}

/** 遞迴列出頂層常數底下所有葉節點（數字、算式、字串），依檔案中的順序。 */
export function listLeaves(source: string, name: string): Leaf[] {
  const out: Leaf[] = [];
  const walk = (node: ValueNode, path: PathSegment[]) => {
    if (node.entries) {
      for (const entry of node.entries) walk(entry.node, [...path, entry.key]);
    } else {
      out.push({ path, node });
    }
  };
  walk(parseDeclaration(source, name), [name]);
  return out;
}
