// BDD: search-editor / 正则高亮重算的单行上限压住三次方回溯的常见查询(边界审计第 155 轮)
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

const timeOf = (query: string, isRegexp: boolean, body: string): number => {
  const mine = { ...defaultSearchConfig(), query, isRegexp };
  noteSearchEditorRun(mine);
  const fromDisk = parseSearchEditorContent(serializeSearchEditor(mine, `1 result - 1 file\n\nsrc/a.ts:\n  1: ${body}\n`));
  const t0 = performance.now();
  searchEditorHighlightRanges(fromDisk.text, fromDisk.config);
  return performance.now() - t0;
};

describe('正则高亮重算:上限内的单行', () => {
  it('用户跑过 `.*\\s+$`,从磁盘打开同查询、结果行 1999 个空格 + x:不应卡住界面线程', () => {
    expect(timeOf('.*\\s+$', true, `${' '.repeat(1999)}x`)).toBeLessThan(500); // 实测 ≈ 4.5–4.8 秒
  }, 60_000);

  it('对照:字面量查询 + 20 万字符的行是线性的', () => {
    expect(timeOf('needle', false, `${'ab '.repeat(66_000)}needle`)).toBeLessThan(200);
  }, 60_000);
});
