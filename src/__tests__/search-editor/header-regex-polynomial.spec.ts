// BDD: search-editor / 文件头正则的多项式回溯与可选分组串联:不卡住界面线程(边界审计第 151 轮)
import { describe, expect, it } from 'vitest';
import { searchEditorMatchRanges, type SearchEditorConfig } from '../../panels/SearchEditor/search-editor-serialization';

const config = (query: string): SearchEditorConfig => ({
  query,
  filesToInclude: '',
  filesToExclude: '',
  contextLines: 0,
  matchWholeWord: false,
  isCaseSensitive: true,
  isRegexp: true,
  useExcludeSettingsAndIgnoreFiles: true,
  showIncludesExcludes: false,
  onlyOpenEditors: false,
});

describe('.code-search 文件头查询重算高亮', () => {
  it.each([
    ['连续量词(无分组)', 'a*a*a*a*a*a*b', 48],
    ['可选分组串联', `${'(a+)?'.repeat(13)}b`, 13],
  ])('%s:几十个字符的结果行不应卡住界面线程', (_name, query, n) => {
    const text = `1 result - 1 file\n\nf.txt:\n  1: ${'a'.repeat(n)}\n`;
    const t0 = performance.now();
    searchEditorMatchRanges(text, config(query));
    expect(performance.now() - t0).toBeLessThan(300);
  }, 60_000);
});
