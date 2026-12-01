// BDD: markdown-outline 第 1 条 —— Markdown 标题符号解析(ATX / setext、嵌套、节范围、纯文本名称、忽略代码块与 frontmatter)。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { TreeFragment } from '@lezer/common';
import { parseMarkdownSymbols } from '@/panels/Editor/markdown-symbols';
import { markdownHeadings } from '@/panels/Editor/markdown-fragment';
import { symbolOrdinalAtLine, type MarkdownSymbol } from '@/panels/Editor/markdown-outline-model';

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

  it('引用 / 列表项里的标题也收集(VSCode 按全部 heading token)', () => {
    const src = '> # Quoted\n\n- ## In list\n';
    expect(parseMarkdownSymbols(src).flat.map((s) => s.name)).toEqual(['# Quoted', '## In list']);
  });

  it('名称是渲染后的纯文本(与锚点链接同一份解析):去掉强调 / 行内代码反引号 / 链接地址 / 转义;图片不计文字', () => {
    const src = '# **Bold** and `code` [link](http://x.y "t") ![alt](a.png) \\# esc ~~del~~\n';
    expect(parseMarkdownSymbols(src).flat[0]!.text).toBe('Bold and code link # esc del');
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
    const t0 = performance.now();
    const outline = parseMarkdownSymbols(src);
    const ms = performance.now() - t0;
    expect(outline.flat).toHaveLength(1000);
    expect(ms).toBeLessThan(500);
  });
});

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
    parseMarkdownSymbols(before);
    const spy = vi.spyOn(markdownLanguage.parser, 'parse');
    const outline = parseMarkdownSymbols(after);
    expect(spy).toHaveBeenCalledTimes(1);
    // 只有改动附近的少量字符重解析(其余都复用旧树)
    expect(reusedChars(spy)[0]).toBeGreaterThan(after.length - 2000);
    expect(outline.flat).toHaveLength(2001);
    expect(outline.flat[1000]!.name).toBe('# Inserted');
  });

  it('改动影响前面块的边界(段落后接的表格分隔行被改坏 → 段落与下面几行连成 setext 标题):与整篇解析一致', () => {
    const filler = `${'filler words '.repeat(20)}\n\n`;
    parseMarkdownSymbols(`${filler}para\nh1|h2\n|---|---|\n--\n`);
    const after = `${filler}para\nh1|h2\n|---|--x\n--\n`;
    expect(parseMarkdownSymbols(after).flat.map((s) => [s.line, s.text])).toEqual([[3, 'para h1|h2 |---|--x']]);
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
      const got = parseMarkdownSymbols(doc).flat.map((s): [number, number, string] => [s.line, s.level, s.text]);
      expect(got, `step ${step}`).toEqual(fresh(doc));
    }
  });
});
