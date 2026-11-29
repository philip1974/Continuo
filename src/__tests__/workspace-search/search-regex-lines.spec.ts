// BDD: workspace-search / 2 查询 → 正则(第八十四轮审计 B):`^` / `$` 按行(不只在首行 / 末行成立)、`u` 模式(`\p{…}`、码点语义),
// 字面量转义在 `u` 模式下仍合法;磁盘(worker)与已打开编辑器(内存)同一实现。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTextSearch } from '../../../electron/main/search/text-search';
import { searchOpenEditors } from '../../panels/Search/open-editor-search';
import { regexSyntaxError } from '../../lib/search-query';
import {
  buildSearchRegExp,
  matchSearchText,
  searchRegExpFlags,
  searchRegExpSource,
  type SearchFileResult,
  type SearchQuery,
} from '../../../electron/shared/workspace-search';

const query = (pattern: string, o: Partial<SearchQuery> = {}): SearchQuery => ({
  pattern,
  isRegex: true,
  matchCase: false,
  wholeWord: false,
  include: '',
  exclude: '',
  ...o,
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ws-search-re-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const CODE = 'import x from "x";\nconst a = 1;\r\n  const b = 2\nlet c = 3;\nconst d = "末尾";';

/** 同一内容在磁盘(worker 引擎)与已打开编辑器(内存)各搜一次,返回两边的 [行, 列]。 */
async function bothSides(q: SearchQuery, content = CODE): Promise<{ disk: number[][]; mem: number[][] }> {
  writeFileSync(path.join(root, 'a.ts'), content);
  const files: SearchFileResult[] = [];
  await runTextSearch({ root, query: q, onFiles: (f) => files.push(...f) });
  const mem = searchOpenEditors([{ filePath: path.join(root, 'a.ts'), content }], root, q, buildSearchRegExp(q)).files;
  const pos = (fs: readonly SearchFileResult[]) => fs.flatMap((f) => f.matches.map((m) => [m.line, m.column]));
  return { disk: pos(files), mem: pos(mem) };
}

describe('^ / $ 按行成立', () => {
  it('`^const` 命中每个以 const 开头的行(不只第一行),缩进的不算', async () => {
    const r = await bothSides(query('^const'));
    expect(r.disk).toEqual([
      [2, 1],
      [5, 1],
    ]);
    expect(r.mem).toEqual(r.disk);
  });

  it('`;$` 命中每个以分号结尾的行(含 CRLF 行),不只最后一行', async () => {
    const r = await bothSides(query(';$'));
    expect(r.disk).toEqual([
      [1, 18],
      [2, 12],
      [4, 10],
      [5, 15],
    ]);
    expect(r.mem).toEqual(r.disk);
  });

  it('否定环视在行尾 / 行首成立(整篇里下一个字符是换行也不漏):`2(?!\\s)`、`(?<!\\s)let`', async () => {
    expect((await bothSides(query('2(?!\\s)'))).disk).toEqual([[3, 13]]);
    expect((await bothSides(query('(?<!\\s)let'))).disk).toEqual([[4, 1]]);
  });
});

describe('u 模式', () => {
  it('`\\p{Script=Han}+` 是合法正则(视图不标红)并按码点命中汉字', async () => {
    const q = query('\\p{Script=Han}+');
    expect(regexSyntaxError(searchRegExpSource(q), searchRegExpFlags(q.matchCase))).toBeNull();
    const r = await bothSides(q);
    expect(r.disk).toEqual([[5, 12]]);
    expect(r.mem).toEqual(r.disk);
  });

  it('`.` 匹配一整个码点(代理对不拆开)', () => {
    const { matches } = matchSearchText('a😀b', buildSearchRegExp(query('a.b')), 10);
    expect(matches).toMatchObject([{ column: 1, length: 4 }]);
  });

  it('零长度命中落在代理对前也不会死循环(按码点前进)', () => {
    const { matches } = matchSearchText('😀😀x😀', buildSearchRegExp(query('x*')), 10);
    expect(matches).toMatchObject([{ column: 5, length: 1 }]);
  });

  it('非正则模式:含 `-` `/` `{` `]` 等字符的字面查询在 u 模式下照常构建并按字面命中', () => {
    for (const lit of ['a-b', 'x/y', 'f{1}', 'arr[0]', 'a|b', '\\d', '(?<!x)', '${v}']) {
      const q = query(lit, { isRegex: false });
      expect(() => buildSearchRegExp(q)).not.toThrow();
      expect(matchSearchText(`pre ${lit} post`, buildSearchRegExp(q), 10).matches).toMatchObject([{ column: 5, length: lit.length }]);
    }
  });

  it('全词 + 字面量(u 模式):首 / 尾是单词字符时加 \\b', () => {
    const q = query('a-b', { isRegex: false, wholeWord: true });
    expect(matchSearchText('a-b xa-b a-bc a-b.', buildSearchRegExp(q), 10).matches.map((m) => m.column)).toEqual([1, 15]);
  });
});
