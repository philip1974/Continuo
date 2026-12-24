// BDD: search-editor / 正则高亮重算:超长结果行不算(边界审计第 154 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import {
  defaultSearchConfig,
  noteSearchEditorRun,
  parseSearchEditorContent,
  resetSearchEditorRunsForTest,
  searchEditorHighlightRanges,
  serializeSearchEditor,
} from '@/panels/SearchEditor/search-editor-serialization';

beforeEach(() => resetSearchEditorRunsForTest());

describe('正则高亮重算:结果行长度不设防', () => {
  it('用户在别的标签跑过 `\\s+$` 后,从磁盘打开同查询、结果行 2 万个空格的 .code-search 不应卡住界面线程', () => {
    const mine = { ...defaultSearchConfig(), query: '\\s+$', isRegexp: true };
    noteSearchEditorRun(mine); // 用户自己在标签 A 跑过(找行尾空白的常见查询)
    // 工作区里别人提交的文件:文件头同一查询,结果行是一长串空白
    const fromDisk = parseSearchEditorContent(
      serializeSearchEditor(mine, `1 result - 1 file\n\nsrc/a.ts:\n  1: ${' '.repeat(20_000)}x\n`),
    );
    expect(fromDisk.config.isRegexp).toBe(true);
    expect(fromDisk.config.query).toBe('\\s+$');
    const t0 = performance.now();
    searchEditorHighlightRanges(fromDisk.text, fromDisk.config);
    expect(performance.now() - t0).toBeLessThan(100); // 现在 ≈ 700ms;20 万空格 ≈ 70 秒(平方)
  }, 60_000);
});
