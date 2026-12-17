import { describe, expect, it } from 'vitest';
import { ConfigSyntaxError, findNode, listLeaves, parseDeclaration, replaceValue } from './configSource';

/** 取出路徑指到的那段原始文字。 */
function textAt(source: string, path: (string | number)[]): string | undefined {
  const node = findNode(source, path);
  return node && source.slice(node.start, node.end);
}

describe('設定檔掃描器', () => {
  it('註解裡的大括號、逗號、引號與假欄位不會干擾定位', () => {
    const src = `// CONFIG = { fake: 1 }
export const CONFIG = {
  a: 1, // 逗號, 大括號 } 和 "引號
  /* b: 2, 區塊註解裡的假欄位 } */
  b: 2,
  c: 3, /* 行中註解 */
} as const;`;

    expect(textAt(src, ['CONFIG', 'b'])).toBe('2');
    expect(textAt(src, ['CONFIG', 'c'])).toBe('3');
    expect(replaceValue(src, ['CONFIG', 'b'], '20')).toBe(src.replace('  b: 2,', '  b: 20,'));
  });

  it('字串值裡有逗號、大括號、斜線與冒號也不會被切錯', () => {
    const src = `export const CONFIG = {
  name: 'a, b } // not a comment: x',
  tpl: \`x \${1 + 1} }\`,
  n: 7,
} as const;`;

    expect(textAt(src, ['CONFIG', 'n'])).toBe('7');
    expect(findNode(src, ['CONFIG', 'name'])?.kind).toBe('string');
    expect(findNode(src, ['CONFIG', 'tpl'])?.kind).toBe('string');
  });

  it('巢狀物件、陣列與陣列裡的物件：用鍵名與索引逐層定位', () => {
    const src = `export const CONFIG = {
  rows: [
    { x: 1, ys: [10, 20, 30] },
    { x: 2, ys: [40, 50] },
  ],
} as const;`;

    expect(textAt(src, ['CONFIG', 'rows', 1, 'x'])).toBe('2');
    expect(textAt(src, ['CONFIG', 'rows', 0, 'ys', 2])).toBe('30');
    expect(textAt(src, ['CONFIG', 'rows', 1, 'ys', 0])).toBe('40');
    expect(findNode(src, ['CONFIG', 'rows', 1, 'ys', 2])).toBeUndefined();
    expect(replaceValue(src, ['CONFIG', 'rows', 0, 'ys', 1], '21')).toContain('ys: [10, 21, 30]');
  });

  it('值後面接 as const、satisfies（含泛型裡的逗號）都能正確收尾', () => {
    const src = `export const CONFIG = {
  list: ['a', 'b'] as const,
  big: { k: 1 } as const satisfies Record<string, number>,
  after: 9,
} as const satisfies Record<string, unknown>;
export const OTHER = { z: 5 };`;

    expect(textAt(src, ['CONFIG', 'after'])).toBe('9');
    expect(textAt(src, ['CONFIG', 'big', 'k'])).toBe('1');
    expect(textAt(src, ['OTHER', 'z'])).toBe('5');
  });

  it('算式欄位：範圍涵蓋整個算式、不含行尾註解；數字之外的值標成 expr', () => {
    const src = `export const CONFIG = {
  interval: 1 / 12, // 每秒 12 滴
  angle: (28 * Math.PI) / 180, // 28 度
  ref: OTHER.value,
  neg: -4.5,
  sci: 1e-3,
  plain: 3,
} as const;`;

    expect(textAt(src, ['CONFIG', 'interval'])).toBe('1 / 12');
    expect(textAt(src, ['CONFIG', 'angle'])).toBe('(28 * Math.PI) / 180');
    expect(textAt(src, ['CONFIG', 'ref'])).toBe('OTHER.value');
    expect(findNode(src, ['CONFIG', 'interval'])?.kind).toBe('expr');
    expect(findNode(src, ['CONFIG', 'neg'])).toMatchObject({ kind: 'number', value: -4.5 });
    expect(findNode(src, ['CONFIG', 'sci'])).toMatchObject({ kind: 'number', value: 0.001 });
    expect(findNode(src, ['CONFIG', 'plain'])).toMatchObject({ kind: 'number', value: 3 });
  });

  it('有型別註記的宣告、字串鍵名、前面有別的程式碼也找得到', () => {
    const src = `import { x } from './x';
function helper() { const CONFIG = { fake: 1 }; return CONFIG; }
export const ABILITIES: Readonly<Record<Id, { name: string }>> = {
  'quoted-key': { name: 'x' },
  plain: 5,
};
export const CONFIG = { real: 2 };`;

    expect(textAt(src, ['CONFIG', 'real'])).toBe('2');
    expect(textAt(src, ['ABILITIES', 'plain'])).toBe('5');
    expect(findNode(src, ['ABILITIES', 'quoted-key', 'name'])?.kind).toBe('string');
  });

  it('找不到的頂層常數、欄位路徑：回傳 undefined；替換時丟錯', () => {
    const src = 'export const CONFIG = { a: 1 };';

    expect(findNode(src, ['NOPE', 'a'])).toBeUndefined();
    expect(findNode(src, ['CONFIG', 'b'])).toBeUndefined();
    expect(() => replaceValue(src, ['CONFIG', 'b'], '2')).toThrow('CONFIG.b');
  });

  it('不支援的語法（展開、計算屬性、簡寫屬性）明確丟錯，不會悄悄改錯位置', () => {
    expect(() => parseDeclaration('const C = { ...base, a: 1 };', 'C')).toThrow(ConfigSyntaxError);
    expect(() => parseDeclaration('const C = { [k]: 1 };', 'C')).toThrow(ConfigSyntaxError);
    expect(() => parseDeclaration('const C = { a };', 'C')).toThrow(ConfigSyntaxError);
    expect(() => parseDeclaration('const C = [1, , 2];', 'C')).toThrow(ConfigSyntaxError);
  });

  it('列出葉節點：依檔案順序，路徑含陣列索引', () => {
    const src = `export const C = { a: 1, b: { c: [2, 'x'] }, d: 1 / 2 };`;

    expect(listLeaves(src, 'C').map((l) => [l.path.join('.'), l.node.kind])).toEqual([
      ['C.a', 'number'],
      ['C.b.c.0', 'number'],
      ['C.b.c.1', 'string'],
      ['C.d', 'expr'],
    ]);
  });

  it('CRLF 換行與行尾註解：只替換數字，換行符號與註解原樣保留', () => {
    const src = 'export const C = {\r\n  a: 1, // 註解\r\n  b: 2,\r\n};\r\n';

    expect(replaceValue(src, ['C', 'a'], '10')).toBe('export const C = {\r\n  a: 10, // 註解\r\n  b: 2,\r\n};\r\n');
  });
});
