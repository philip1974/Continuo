// BDD: search-editor / 2 结果行:命中行整行预览(VSCode TextSearchMatch 单行截取 + 省略标记)与命中前后的上下文行;流式分块与整篇一致
import { describe, expect, it } from 'vitest';
import {
  collectSearchEditorLines,
  createSearchLineCollector,
  elideSearchLine,
  searchElision,
  SEARCH_CONTEXT_LINES_MAX,
  SEARCH_EDITOR_CHARS_PER_LINE,
} from '../../../electron/shared/search-editor-lines';
import {
  buildSearchRegExp,
  isSearchEvent,
  matchSearchText,
  SEARCH_MAX_RESULTS_PER_FILE,
} from '../../../electron/shared/workspace-search';

const regex = (p: string) => buildSearchRegExp({ pattern: p, isRegex: false, matchCase: false, wholeWord: false });
const linesOf = (text: string, pattern: string, context: number) =>
  collectSearchEditorLines(text, matchSearchText(text, regex(pattern), 1000).matches, context);

describe('命中行预览(VSCode TextSearchMatch)', () => {
  it('命中离行首不远(前面不超过 200 + 56 个字符可省)的行原样', () => {
    const line = 'x'.repeat(456) + 'hit' + 'y'.repeat(400);
    expect(elideSearchLine(line, [{ start: 456 }])).toBe(line);
  });

  it('命中离行首较远时即使整行不长也省略前文(VSCode 同)', () => {
    const line = 'x'.repeat(900) + 'hit';
    expect(elideSearchLine(line, [{ start: 900 }])).toBe(`${searchElision(700)}${line.slice(700)}`);
  });

  it('命中前留 200 字符、跳过的部分写成「⟪ N characters skipped ⟫」,取到命中起点后 1000 字符', () => {
    const line = 'a'.repeat(3000) + 'HIT' + 'b'.repeat(2000);
    const out = elideSearchLine(line, [{ start: 3000 }]);
    expect(out).toBe(`${searchElision(2800)}${line.slice(2800, 4000)}`);
    expect(out.startsWith('⟪ 2800 characters skipped ⟫')).toBe(true);
  });

  // 相邻命中间隔恰好不写省略标记时每个命中贡献最多(1456 字符);一行 1000 个命中的结果不得被 preload 守卫判为畸形、整批丢弃
  it('最坏情况:一行满额命中、间隔恰好不省略 → 结果行仍过守卫', () => {
    const gap = SEARCH_EDITOR_CHARS_PER_LINE + 2 * (SEARCH_EDITOR_CHARS_PER_LINE / 5) + 56;
    const line = 'a'.repeat(gap * SEARCH_MAX_RESULTS_PER_FILE + 10);
    const ranges = Array.from({ length: SEARCH_MAX_RESULTS_PER_FILE }, (_, i) => ({ start: i * gap }));
    const text = elideSearchLine(line, ranges);
    expect(text).not.toContain('skipped');
    const match = { line: 0, column: 0, length: 1, preview: 'a', previewStart: 0, previewLength: 1 };
    const event = {
      kind: 'files',
      searchId: 's',
      files: [{ path: '/w/a', relPath: 'a', matches: ranges.map(() => match), lines: [[0, text]] }],
    };
    expect(isSearchEvent(event)).toBe(true);
  });

  it('两个命中离得近 → 连续一段;离得远 → 中间再省略', () => {
    const line = 'a'.repeat(5000);
    expect(elideSearchLine(line, [{ start: 0 }, { start: 600 }])).toBe(line.slice(0, 1600));
    expect(elideSearchLine(line, [{ start: 0 }, { start: 3000 }])).toBe(
      line.slice(0, 1000) + searchElision(1800) + line.slice(2800, 4000),
    );
  });

  it('窗口之后的内容丢弃、不加标记(VSCode 原样)', () => {
    expect(elideSearchLine('h' + 'z'.repeat(SEARCH_EDITOR_CHARS_PER_LINE + 50), [{ start: 0 }])).toHaveLength(SEARCH_EDITOR_CHARS_PER_LINE);
  });
});

describe('上下文行', () => {
  const text = ['l1', 'l2 foo', 'l3', 'l4', 'l5', 'l6 foo', 'l7 foo', 'l8', 'l9'].join('\n');

  it('命中前后各 N 行;命中行不重复算作上下文;0 = 只要命中行', () => {
    expect(linesOf(text, 'foo', 1)).toEqual([
      [1, 'l1'],
      [2, 'l2 foo'],
      [3, 'l3'],
      [5, 'l5'],
      [6, 'l6 foo'],
      [7, 'l7 foo'],
      [8, 'l8'],
    ]);
    expect(linesOf(text, 'foo', 0)).toEqual([
      [2, 'l2 foo'],
      [6, 'l6 foo'],
      [7, 'l7 foo'],
    ]);
  });

  it('末尾换行之后不算一行(不作上下文);中间的空行照常', () => {
    expect(linesOf('a\n\nfoo\n', 'foo', 2)).toEqual([
      [1, 'a'],
      [2, ''],
      [3, 'foo'],
    ]);
  });

  it('\\r\\n 去掉行尾 \\r;超长的上下文行截到 1000 字符并加省略标记', () => {
    expect(linesOf('a\r\nfoo\r\nb', 'foo', 1)).toEqual([
      [1, 'a'],
      [2, 'foo'],
      [3, 'b'],
    ]);
    const long = 'c'.repeat(1500);
    expect(linesOf(`${long}\nfoo`, 'foo', 1)[0]).toEqual([1, 'c'.repeat(1000) + searchElision(500)]);
  });

  it('只用 \\r 换行同样按行收集(与 matchSearchText / 编辑器拆行一致),含流式分块时前一块的末尾几行(第 278 轮 B3)', () => {
    expect(linesOf('a\rfoo\rb\r', 'foo', 1)).toEqual([
      [1, 'a'],
      [2, 'foo'],
      [3, 'b'],
    ]);
    for (const sep of ['\r', '\r\n']) {
      const c = createSearchLineCollector(2);
      c.feed(['x', 'y', 'z'].join(sep), 0, []);
      const found = matchSearchText('foo', regex('foo'), 1000);
      c.feed('foo', 3, found.matches.map((m) => ({ ...m, line: m.line + 3 })), true);
      expect(c.lines(), JSON.stringify(sep)).toEqual([
        [2, 'y'],
        [3, 'z'],
        [4, 'foo'],
      ]);
    }
  });

  it('行数截到上限', () => {
    const many = Array.from({ length: 100 }, (_, i) => (i === 50 ? 'foo' : `x${String(i)}`)).join('\n');
    expect(linesOf(many, 'foo', 999)).toHaveLength(1 + 2 * SEARCH_CONTEXT_LINES_MAX);
  });

  it('流式分块(按完整行切块,块里只有块内命中)与整篇结果相同,含跨块的前后文', () => {
    const lines = Array.from({ length: 40 }, (_, i) => ([3, 9, 10, 20, 31, 39].includes(i) ? `foo ${String(i)}` : `line ${String(i)}`));
    const whole = lines.join('\n');
    for (const context of [0, 1, 2, 5]) {
      const expected = linesOf(whole, 'foo', context);
      for (const size of [1, 2, 3, 7, 10]) {
        const c = createSearchLineCollector(context);
        for (let start = 0; start < lines.length; start += size) {
          const block = lines.slice(start, start + size).join('\n');
          const found = matchSearchText(block, regex('foo'), 1000);
          c.feed(block, start, found.matches.map((m) => ({ ...m, line: m.line + start })));
        }
        expect(c.lines(), `context=${String(context)} size=${String(size)}`).toEqual(expected);
      }
    }
  });
});
