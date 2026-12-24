// BDD: search-editor / 从磁盘打开的正则搜索结果先不重算高亮,本会话跑过同一查询后才算(边界审计第 150–152 轮)
import { describe, expect, it } from 'vitest';
import {
  noteSearchEditorRun,
  parseSearchEditorContent,
  searchEditorHighlightRanges,
} from '../../panels/SearchEditor/search-editor-serialization';

const file = (query: string, flags: string, line: string): string =>
  `# Query: ${query}\n${flags === '' ? '' : `# Flags: ${flags}\n`}\nsrc/a.ts:\n  1: ${line}\n`;

describe('搜索编辑器:文件头查询的高亮重算', () => {
  it.each([
    ['嵌套量词', '(a+)+$', `${'a'.repeat(40)}b`],
    ['连续量词', 'a*a*a*a*a*a*b', 'a'.repeat(120)],
    ['可选分组串联', `${'(a+)?'.repeat(14)}b`, 'a'.repeat(40)],
  ])('从磁盘打开、文件头是回溯型正则(%s):不在界面线程跑它', (_name, query, line) => {
    const parsed = parseSearchEditorContent(file(query, 'RegExp', line));
    const t0 = performance.now();
    expect(searchEditorHighlightRanges('tab-open', parsed.text, parsed.config)).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('正则查询:本标签跑过同一查询后照常高亮;查询换了(文件被外部改写)→ 又不算', () => {
    const parsed = parseSearchEditorContent(file('fo+[0-9]', 'RegExp', 'xfoo1y'));
    expect(searchEditorHighlightRanges('tab-run', parsed.text, parsed.config)).toEqual([]);
    noteSearchEditorRun('tab-run', parsed.config);
    expect(searchEditorHighlightRanges('tab-run', parsed.text, parsed.config)).toHaveLength(1);
    expect(searchEditorHighlightRanges('tab-other', parsed.text, parsed.config)).toEqual([]);
    const rewritten = parseSearchEditorContent(file('(a+)+$', 'RegExp', 'aaaa'));
    expect(searchEditorHighlightRanges('tab-run', rewritten.text, rewritten.config)).toEqual([]);
  });

  it('字面量查询:打开即高亮(含看起来像正则的字符)', () => {
    const parsed = parseSearchEditorContent(file('(a+)+', '', 'x(a+)+y'));
    expect(searchEditorHighlightRanges('tab-literal', parsed.text, parsed.config)).toHaveLength(1);
  });

  it('跑过字面量查询后,同一标签的正则记录被清掉', () => {
    const regex = parseSearchEditorContent(file('fo+', 'RegExp', 'foo'));
    noteSearchEditorRun('tab-switch', regex.config);
    noteSearchEditorRun('tab-switch', parseSearchEditorContent(file('foo', '', 'foo')).config);
    expect(searchEditorHighlightRanges('tab-switch', regex.text, regex.config)).toEqual([]);
  });
});
