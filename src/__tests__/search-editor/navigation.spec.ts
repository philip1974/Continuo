// BDD: search-editor / 4 跳转与高亮:结果文本某处 → 文件位置(search-result 扩展 provideDefinition)、命中高亮按查询重算、F4 上 / 下一个
import { describe, expect, it } from 'vitest';
import {
  defaultSearchConfig,
  nextMatchRange,
  searchEditorLocationAt,
  searchEditorMarks,
  searchEditorMatchRanges,
} from '@/panels/SearchEditor/search-editor-serialization';
import { searchElision } from '../../../electron/shared/search-editor-lines';

const TEXT = [
  '3 results - 2 files',
  '',
  'src/a.ts:',
  '   9  before foo',
  '  10: const foo = foo;',
  '',
  '/abs/b.ts:',
  `  7: ${searchElision(300)}x foo`,
  '',
].join('\n');
const lineIndex = (prefix: string) => TEXT.split('\n').findIndex((l) => l.startsWith(prefix));

describe('结果 → 文件位置', () => {
  it('结果行:源文件该行,列 = 点在正文里的偏移;相对路径相对工作区根', () => {
    const i = lineIndex('  10:');
    // `  10: ` 之后第 6 个字符是 `foo` 的 f
    expect(searchEditorLocationAt(TEXT, i, 6 + 6, '/root')).toEqual({ path: '/root/src/a.ts', line: 10, column: 7 });
  });

  it('上下文行同样可跳;点在行号前缀上 → 偏移当列(VSCode convenienceLocation)', () => {
    expect(searchEditorLocationAt(TEXT, lineIndex('   9'), 6, '/root')).toEqual({ path: '/root/src/a.ts', line: 9, column: 1 });
    expect(searchEditorLocationAt(TEXT, lineIndex('  10:'), 2, '/root')).toEqual({ path: '/root/src/a.ts', line: 10, column: 3 });
  });

  // 手改结果文本 / 加载的 .code-search 里行号 0:不定位(VSCode 同)。此前打开时夹取把 0 当「从文末倒数」,跳到末行
  it('结果行行号为 0 → 不定位', () => {
    const text = 'src/a.ts:\n  0: foo\n';
    expect(searchEditorLocationAt(text, 1, 6, '/root')).toBeNull();
  });

  it('跨过省略标记:列加上被跳过的字符数;绝对路径原样', () => {
    const i = lineIndex('  7:');
    const line = TEXT.split('\n')[i]!;
    const at = line.indexOf('x foo');
    expect(searchEditorLocationAt(TEXT, i, at, '/root')).toEqual({ path: '/abs/b.ts', line: 7, column: 301 });
  });

  it('无标题 `/Untitled-N`(VSCode relativePathToUri)→ untitled:Untitled-N,文件行 / 结果行同样换算;无工作区也可跳', () => {
    const text = ['1 result - 1 file', '', '/Untitled-3:', '  2: x foo', ''].join('\n');
    expect(searchEditorLocationAt(text, 2, 1, null)).toEqual({ path: 'untitled:Untitled-3' });
    expect(searchEditorLocationAt(text, 3, 5 + 2, '/root')).toEqual({ path: 'untitled:Untitled-3', line: 2, column: 3 });
  });

  it('文件行 → 打开该文件(无行列);摘要行 / 空行 / 无工作区的相对路径 → null', () => {
    expect(searchEditorLocationAt(TEXT, lineIndex('src/a.ts:'), 3, '/root')).toEqual({ path: '/root/src/a.ts' });
    expect(searchEditorLocationAt(TEXT, 0, 1, '/root')).toBeNull();
    expect(searchEditorLocationAt(TEXT, 1, 0, '/root')).toBeNull();
    expect(searchEditorLocationAt(TEXT, lineIndex('  10:'), 8, null)).toBeNull();
  });
});

describe('命中高亮', () => {
  const config = { ...defaultSearchConfig(), query: 'foo' };

  it('只在命中行正文上按查询重算;上下文行、行号前缀、省略标记里的不算', () => {
    const ranges = searchEditorMatchRanges(TEXT, config);
    expect(ranges.map((r) => TEXT.slice(r.from, r.to))).toEqual(['foo', 'foo', 'foo']);
    const line10 = TEXT.indexOf('  10:');
    expect(ranges[0]!.from).toBe(line10 + '  10: const '.length);
    // 查询 = 省略标记里的词:不高亮标记
    expect(searchEditorMatchRanges(TEXT, { ...defaultSearchConfig(), query: 'characters' })).toEqual([]);
  });

  it('大小写 / 正则按头部选项;非法正则或空查询 → 无高亮', () => {
    expect(searchEditorMatchRanges(TEXT, { ...config, query: 'FOO', isCaseSensitive: true })).toEqual([]);
    expect(searchEditorMatchRanges(TEXT, { ...config, query: 'f.o', isRegexp: true })).toHaveLength(3);
    expect(searchEditorMatchRanges(TEXT, { ...config, query: '(', isRegexp: true })).toEqual([]);
    expect(searchEditorMatchRanges(TEXT, { ...config, query: '' })).toEqual([]);
  });

  it('着色:文件行、命中行 / 上下文行的行号前缀、命中(文档序)', () => {
    const marks = searchEditorMarks(TEXT, searchEditorMatchRanges(TEXT, config));
    expect(marks.map((m) => [m.kind, TEXT.slice(m.from, m.to)])).toEqual([
      ['file', 'src/a.ts:'],
      ['context-prefix', '   9  '],
      ['match-prefix', '  10: '],
      ['match', 'foo'],
      ['match', 'foo'],
      ['file', '/abs/b.ts:'],
      ['match-prefix', '  7: '],
      ['match', 'foo'],
    ]);
  });
});

describe('F4 / ⇧F4', () => {
  const ranges = [{ from: 10 }, { from: 20 }, { from: 30 }];
  it('下一个 = 光标之后第一个,最后一个之后回到第一个;上一个反之', () => {
    expect(nextMatchRange(ranges, 0, false)).toEqual({ from: 10 });
    expect(nextMatchRange(ranges, 10, false)).toEqual({ from: 20 });
    expect(nextMatchRange(ranges, 30, false)).toEqual({ from: 10 });
    expect(nextMatchRange(ranges, 20, true)).toEqual({ from: 10 });
    expect(nextMatchRange(ranges, 10, true)).toEqual({ from: 30 });
    expect(nextMatchRange([], 0, false)).toBeNull();
  });
});
