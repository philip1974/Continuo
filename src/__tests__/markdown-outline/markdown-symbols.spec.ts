// BDD: markdown-outline 第 1 条 —— Markdown 标题符号解析(ATX / setext、嵌套、节范围、纯文本名称、忽略代码块与 frontmatter)。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TreeFragment } from '@lezer/common';
import {
  parseMarkdownSymbols,
  releaseMarkdownParse,
  retainedMarkdownParseKey,
  RETAINED_PARSE_IDLE_MS,
} from '@/panels/Editor/markdown-symbols';
import { markdownHeadings, markdownSourceParser } from '@/panels/Editor/markdown-fragment';
import { cpuMs } from '../_helpers/cpu-time';
import {
  cachedMarkdownOutline,
  markdownOutlineOf,
  releaseMarkdownOutlineParse,
  symbolOrdinalAtLine,
  type MarkdownSymbol,
} from '@/panels/Editor/markdown-outline-model';

/** 树 → [名称, 行, 节末行, 子树] 便于比较。 */
type Shape = [string, number, number, Shape[]?];
function shape(symbols: readonly MarkdownSymbol[]): Shape[] {
  return symbols.map((s) => (s.children.length ? [s.name, s.line, s.endLine, shape(s.children)] : [s.name, s.line, s.endLine]));
}

describe('标题符号', () => {
  it('ATX 与 setext 标题按级别嵌套;名称 = `#` × 级别 + 空格 + 文字(VSCode 同);节到下一个同级或更浅标题之前', () => {
    const src = [
      '# Title', //           1
      '', //                  2
      'intro', //             3
      '## A', //              4
      'text', //              5
      '### A.1 ###', //       6
      'Setext two', //        7
      '----------', //        8
      'B section', //         9
      '=========', //         10
      '#### deep', //         11
    ].join('\n');
    const { roots, flat } = parseMarkdownSymbols(src);
    expect(shape(roots)).toEqual([
      ['# Title', 1, 8, [['## A', 4, 6, [['### A.1', 6, 6]]], ['## Setext two', 7, 8]]],
      ['# B section', 9, 11, [['#### deep', 11, 11]]],
    ]);
    expect(flat.map((s) => s.ordinal)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(flat.map((s) => s.level)).toEqual([1, 2, 3, 2, 1, 4]);
  });

  it('围栏 / 缩进代码块里的 `#`、文首 YAML frontmatter(其 `---` 不当 setext)都不是标题;行号仍按原文', () => {
    const src = [
      '---', //               1
      'title: x', //          2
      '---', //               3
      '```sh', //             4
      '# not a heading', //   5
      '```', //               6
      '', //                  7
      '    # indented code', // 8
      '', //                  9
      '# Real', //            10
    ].join('\n');
    expect(shape(parseMarkdownSymbols(src).roots)).toEqual([['# Real', 10, 10]]);
  });

  // 第 312 轮 B1:lezer 把「GFM 表格 + 紧接 `---`」当 setext 二级标题;micromark(编辑 / 预览)/ markdown-it(VSCode)/ GitHub 是表格 + 分隔线
  it('表格下一行直接是 `---` / `===`:表格 + 分隔线(或表格行),不是标题(含只有表头的表格、表格前有段落)', () => {
    const src = [
      '# Title', //      1
      '## Alpha', //     2
      '| a | b |', //    3
      '|---|---|', //    4
      '| 1 | 2 |', //    5
      '---', //          6
      '', //             7
      '## Beta', //      8
      'para', //         9
      '| c |', //        10
      '| - |', //        11
      '---', //          12
      '## Gamma', //     13
      '| d |', //        14
      '| - |', //        15
      '| 1 |', //        16
      '===', //          17
      '', //             18
      'text', //         19
      '---', //          20
    ].join('\n');
    expect(parseMarkdownSymbols(src).flat.map((s) => [s.name, s.line])).toEqual([
      ['# Title', 1],
      ['## Alpha', 2],
      ['## Beta', 8],
      ['## Gamma', 13],
      ['## text', 19], // 段落 + `---` 仍是 setext
    ]);
  });

  // 第 313 轮 A1:micromark gfm-table 的表体行 —— 相对缩进 ≥ 4 的行先试缩进代码(表格到此结束;markdown-it 同);`===` 不是
  // setext 下划线,是表格行(只有 `---` 在表格后成分隔线)
  it('表格后接缩进 ≥ 4 的行:表格结束、该行是缩进代码,其后段落 + `---` 仍是标题;表格后的 `===` 是表格行,不切出段落', () => {
    const src = [
      '| a |', //       1
      '|---|', //       2
      '    ---', //     3  缩进代码
      'x', //           4
      '---', //         5  → ## x
      '', //            6
      '| b |', //       7
      '|---|', //       8
      '===', //         9  表格行
      '| 3 | 4 |', //   10 表格行
      '---', //         11 分隔线
      '', //            12
      '> | c |', //     13
      '> |---|', //     14
      '>     ---', //   15 引用里的缩进代码
      '> y', //         16
      '> ===', //       17 → # y
    ].join('\n');
    expect(parseMarkdownSymbols(src).flat.map((s) => [s.level, s.line])).toEqual([
      [2, 4],
      [1, 16],
    ]);
  });

  // 编辑 / 预览(remark-math)与 VSCode(内置 markdown-math)都把 `$$` 块当公式
  it('`$$` 公式块里的 `#` 行不是标题(块可打断段落;未闭合到容器末尾;同行 `$$x$$` 是行内公式)', () => {
    const src = [
      '# A', //       1
      '$$', //        2
      '# not', //     3
      '$$', //        4
      'p', //         5
      '$$$ meta', //  6
      '# not', //     7
      '$$', //        8  (短于开栏:不闭合)
      '$$$$', //      9
      '## B', //      10
      '$$x$$', //     11
      '# C', //       12
      '> $$', //      13
      '> # not', //   14
      '', //          15
      '# D', //       16
    ].join('\n');
    expect(parseMarkdownSymbols(src).flat.map((s) => [s.name, s.line])).toEqual([
      ['# A', 1],
      ['## B', 10],
      ['# C', 12],
      ['# D', 16],
    ]);
  });

  // 与预览(toPreviewMarkdown)/ 编辑模式安全检查同一个 frontmatter 判定(findYamlFrontmatter):栏行须正好是 `---`
  it('frontmatter 判定与预览一致:开栏 `---` 行末带空格不是 frontmatter', () => {
    const src = ['--- ', 'title: x', '---', '# H'].join('\n');
    expect(parseMarkdownSymbols(src).flat.map((s) => [s.name, s.line])).toEqual([
      ['## title: x', 2],
      ['# H', 4],
    ]);
  });

  it('引用 / 列表项里的标题也收集(VSCode 按全部 heading token)', () => {
    const src = '> # Quoted\n\n- ## In list\n';
    expect(parseMarkdownSymbols(src).flat.map((s) => s.name)).toEqual(['# Quoted', '## In list']);
  });

  // 第 314 轮:lezer 的 setext 下划线行不带该行的容器标记节点,此前其 `>` 被算进名称(`# y >`);micromark / markdown-it 为 `y`
  it('引用 / 列表里的 setext 标题:名称不含下划线行(及各续行)的容器标记 `>`、列表缩进(与 micromark 一致)', () => {
    const cases: [string, string][] = [
      ['> y\n> ===', 'y'],
      ['> a\n> b\n> ===', 'a\nb'],
      ['> a\nb\n> ===', 'a\nb'], // 懒续行
      ['- > y\n  > ===', 'y'],
      ['> - a\n>   b\n>   ---', 'a\nb'],
      ['> > a\n> > b\n> > ===', 'a\nb'],
      ['1. a\n   > b\n   > c\n   > ---', 'b\nc'],
      ['> y\r\n> ===\r\n', 'y'],
    ];
    for (const [src, text] of cases) expect(markdownHeadings(src).map((h) => h.text), JSON.stringify(src)).toEqual([text]);
    expect(parseMarkdownSymbols('> y\n> ===\n').flat.map((s) => [s.name, s.line])).toEqual([['# y', 1]]);
  });

  it('名称是渲染后的纯文本(与锚点链接同一份解析):去掉强调 / 行内代码反引号 / 链接地址 / 转义;图片不计文字', () => {
    const src = '# **Bold** and `code` [link](http://x.y "t") ![alt](a.png) \\# esc ~~del~~\n';
    expect(parseMarkdownSymbols(src).flat[0]!.text).toBe('Bold and code link # esc del');
  });

  it('GFM 裸链接(https / www / 邮箱)是标题文字,不当链接地址丢掉;HTML 注释不算文字', () => {
    const names = parseMarkdownSymbols('# see https://example.com now\n\n# www.x.com\n\n# mail a@b.com x\n\n# a <!-- c --> b\n').flat.map((s) => s.text);
    expect(names).toEqual(['see https://example.com now', 'www.x.com', 'mail a@b.com x', 'a b']);
    // 链接文字里的裸链接同样是文字(只有 `(` 之后的地址不算)
    const linked = parseMarkdownSymbols('# [https://a.com](https://b.com)\n\n# [see www.a.com now]( x.md )\n\n# [https://a.com][r]\n\n[r]: x\n').flat.map((s) => s.text);
    expect(linked).toEqual(['https://a.com', 'see www.a.com now', 'https://a.com']);
  });

  it('空标题也收(与编辑 / 预览视图里的标题节点按序号对应),名称只有 `#`', () => {
    const { flat } = parseMarkdownSymbols('# A\n\n##\n\n## B\n');
    expect(flat.map((s) => [s.name, s.ordinal])).toEqual([
      ['# A', 0],
      ['## ', 1],
      ['## B', 2],
    ]);
    // 锚点链接的标题列表照旧不收空标题(标记不算文字)
    expect(markdownHeadings('# A\n\n##\n\n## B\n').map((h) => h.text)).toEqual(['A', 'B']);
  });

  it('CRLF 换行同样按行计;没有标题 → 空', () => {
    // 末尾换行后的空行也算一行(VSCode lineCount 同)
    expect(shape(parseMarkdownSymbols('x\r\n\r\n## Two\r\nbody\r\n').roots)).toEqual([['## Two', 3, 5]]);
    expect(parseMarkdownSymbols('plain text only\n- item\n').flat).toEqual([]);
    expect(parseMarkdownSymbols('').flat).toEqual([]);
  });

  it('单独的 \\r 也是换行(只用 CR 的老文件、混合换行;行号与编辑器一致)', () => {
    expect(shape(parseMarkdownSymbols('# a\r\r# b\r\r# c\r').roots)).toEqual([['# a', 1, 2], ['# b', 3, 4], ['# c', 5, 6]]);
    expect(shape(parseMarkdownSymbols('x\r\n# a\r\n\r# b\r\n# c\r\n').roots)).toEqual([['# a', 2, 3], ['# b', 4, 4], ['# c', 5, 6]]);
  });

  it('某行所在的节 = 不晚于该行的最后一个标题;第一个标题之前 → -1', () => {
    const outline = parseMarkdownSymbols('pre\n# A\na\n## B\nb\n# C\n');
    expect(symbolOrdinalAtLine(outline, 1)).toBe(-1);
    expect(symbolOrdinalAtLine(outline, 2)).toBe(0);
    expect(symbolOrdinalAtLine(outline, 3)).toBe(0);
    expect(symbolOrdinalAtLine(outline, 5)).toBe(1);
    expect(symbolOrdinalAtLine(outline, 99)).toBe(2);
  });

  it('大文档(1 万行、1000 个标题)解析在百毫秒量级内', () => {
    const lines: string[] = [];
    for (let i = 0; i < 1000; i++) {
      lines.push(`${'#'.repeat((i % 3) + 1)} Heading ${i}`, '', 'Some *text* with `code` and [link](x).', '', '```js', 'const a = 1; // # no', '```', '', '- item', '');
    }
    const src = lines.join('\n');
    let outline!: ReturnType<typeof parseMarkdownSymbols>;
    const ms = cpuMs(() => {
      outline = parseMarkdownSymbols(src);
    });
    expect(outline.flat).toHaveLength(1000);
    expect(ms).toBeLessThan(500);
  });
});

const DOC_KEY = '/w/big.md';

describe('编辑后增量重解析(大文档每次停顿不整篇重解析)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** 解析器每次调用复用的旧树范围(字符数)。 */
  function reusedChars(spy: { mock: { calls: unknown[][] } }): number[] {
    return spy.mock.calls.map(([, fragments]) =>
      ((fragments as readonly TreeFragment[] | undefined) ?? []).reduce((n, f) => n + (f.to - f.from), 0),
    );
  }

  it('同一文档局部编辑后重解析:解析器复用上次的语法树,只重读改动附近(未改动部分不重解析)', () => {
    const parts: string[] = [];
    for (let i = 0; i < 2000; i++) parts.push(`## Section ${i}\n\nSome *text* [link](x) here.\n\n- item\n`);
    const before = parts.join('\n');
    const mid = before.indexOf('## Section 1000');
    const after = before.slice(0, mid) + '# Inserted\n\n' + before.slice(mid);
    parseMarkdownSymbols(before, DOC_KEY);
    const spy = vi.spyOn(markdownSourceParser, 'parse');
    const outline = parseMarkdownSymbols(after, DOC_KEY);
    expect(spy).toHaveBeenCalledTimes(1);
    // 只有改动附近的少量字符重解析(其余都复用旧树)
    expect(reusedChars(spy)[0]).toBeGreaterThan(after.length - 2000);
    expect(outline.flat).toHaveLength(2001);
    expect(outline.flat[1000]!.name).toBe('# Inserted');
  });

  it('改动影响前面块的边界(段落后接的表格分隔行被改坏 → 段落与下面几行连成 setext 标题):与整篇解析一致', () => {
    const filler = `${'filler words '.repeat(20)}\n\n`;
    parseMarkdownSymbols(`${filler}para\nh1|h2\n|---|---|\n--\n`, DOC_KEY);
    const after = `${filler}para\nh1|h2\n|---|--x\n--\n`;
    expect(parseMarkdownSymbols(after, DOC_KEY).flat.map((s) => [s.line, s.text])).toEqual([[3, 'para h1|h2 |---|--x']]);
  });

  it('差分:随机编辑序列下,增量重解析的标题列表(行 / 级别 / 文字)与整篇重新解析一致', () => {
    let seed = 20261201;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const snippets = [
      '# H1\n', '## H2 *em*\n', '### `code` h\n', 'Setext\n', '======\n', '------\n', 'para text\n', '\n', '> # quoted\n',
      '- ## in list\n', '- item\n', '  continued\n', '```\n', '# in fence\n', '    # indented code\n', '---\n', 'title: x\n',
      '[ref]: http://x\n', '| a | b |\n', '|---|---|\n', '<div>\n', '</div>\n', '\r\n', '#', '=', '-', '`', '>', ' ', 'x',
      '$$\n', '$$$ m\n', '$',
      '[^1]: note\n', '[^n]: # in note\n', '    # indented\n', '[^', ']:',
    ];
    const pick = (): string => snippets[rand(snippets.length)]!;
    const fresh = (s: string): [number, number, string][] =>
      markdownHeadings(s, { keepEmpty: true }).map((h) => [h.line, h.level, h.text.replace(/\s+/g, ' ')]);
    let doc = Array.from({ length: 200 }, pick).join('');
    for (let step = 0; step < 400; step++) {
      const at = rand(doc.length + 1);
      const op = rand(3);
      if (op === 0) doc = doc.slice(0, at) + pick() + doc.slice(at);
      else if (op === 1) doc = doc.slice(0, at) + doc.slice(at + 1 + rand(20));
      else doc = doc.slice(0, at) + pick() + doc.slice(at + 1 + rand(5));
      const got = parseMarkdownSymbols(doc, DOC_KEY).flat.map((s): [number, number, string] => [s.line, s.level, s.text]);
      expect(got, `step ${step}`).toEqual(fresh(doc));
    }
  });
});

// 语法树约为文档大小的 20–90 倍(9 MB 文档约 430 MB):只为当前文档保留一份,换文档 / 释放 / 空闲后放下,不常驻
describe('保留的语法树(内存)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    releaseMarkdownParse();
  });

  /** 解析器每次调用传入的旧树片段数。 */
  function fragmentCounts(spy: { mock: { calls: unknown[][] } }): number[] {
    return spy.mock.calls.map(([, fragments]) => ((fragments as readonly TreeFragment[] | undefined) ?? []).length);
  }

  it('只为当前文档保留一份:换到另一篇文档时不拿上一篇的树做基础,上一篇的树不再保留', () => {
    parseMarkdownSymbols('# A\n\nalpha\n', '/w/a.md');
    expect(retainedMarkdownParseKey()).toBe('/w/a.md');
    const spy = vi.spyOn(markdownSourceParser, 'parse');
    parseMarkdownSymbols('# A\n\nalpha beta\n', '/w/b.md');
    expect(fragmentCounts(spy)).toEqual([0]);
    expect(retainedMarkdownParseKey()).toBe('/w/b.md');
  });

  it('没有文档身份的解析(如 `@` 选择器的一次性解析)不保留树,也不影响当前文档保留的树', () => {
    parseMarkdownSymbols('# A\n', '/w/a.md');
    parseMarkdownSymbols('# Other\n');
    expect(retainedMarkdownParseKey()).toBe('/w/a.md');
    releaseMarkdownParse();
    parseMarkdownSymbols('# Other\n');
    expect(retainedMarkdownParseKey()).toBeUndefined();
  });

  it('释放(大纲卸载 / 收起 / 换到非 Markdown / 关 tab):只放下该文档的树;之后的解析整篇重来', () => {
    parseMarkdownSymbols('# A\n', '/w/a.md');
    releaseMarkdownParse('/w/other.md');
    expect(retainedMarkdownParseKey()).toBe('/w/a.md');
    releaseMarkdownParse('/w/a.md');
    expect(retainedMarkdownParseKey()).toBeUndefined();
    const spy = vi.spyOn(markdownSourceParser, 'parse');
    parseMarkdownSymbols('# A\nmore\n', '/w/a.md');
    expect(fragmentCounts(spy)).toEqual([0]);
  });

  it('空闲一段时间(没有新的解析)后放下保留的树;期间每次解析重新计时', () => {
    vi.useFakeTimers();
    parseMarkdownSymbols('# A\n', '/w/a.md');
    vi.advanceTimersByTime(RETAINED_PARSE_IDLE_MS - 1);
    parseMarkdownSymbols('# A\nb\n', '/w/a.md');
    vi.advanceTimersByTime(RETAINED_PARSE_IDLE_MS - 1);
    expect(retainedMarkdownParseKey()).toBe('/w/a.md');
    vi.advanceTimersByTime(1);
    expect(retainedMarkdownParseKey()).toBeUndefined();
  });

  it('经按需加载入口:带文档身份解析才保留;releaseMarkdownOutlineParse 放下该文档的树', async () => {
    await markdownOutlineOf('# via model\n', '/w/m.md');
    expect(retainedMarkdownParseKey()).toBe('/w/m.md');
    await releaseMarkdownOutlineParse('/w/m.md');
    expect(retainedMarkdownParseKey()).toBeUndefined();
  });

  it('结果缓存每个文档只留最新一版文本(编辑中旧版本的整篇文本不堆在缓存里);其它文档的不受影响', async () => {
    await markdownOutlineOf('# c v1\n', '/w/c.md');
    await markdownOutlineOf('# d\n', '/w/d.md');
    await markdownOutlineOf('# c v2\n', '/w/c.md');
    expect(cachedMarkdownOutline('# c v1\n')).toBeUndefined();
    expect(cachedMarkdownOutline('# c v2\n')?.flat[0]?.text).toBe('c v2');
    expect(cachedMarkdownOutline('# d\n')?.flat[0]?.text).toBe('d');
  });
});
