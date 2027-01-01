// BDD: markdown-workspace-index / 大纲与片段跳转的整篇解析与索引同口径把关(边界审计第 165 轮)
// 边界审计第 165 轮 A 线:大纲 / 面包屑(parseMarkdownSymbols)与跟随 `#片段` 链接(resolveMarkdownFragment)整篇同步解析、不经索引的把关。
import { describe, expect, it } from 'vitest';
import { parseMarkdownSymbols } from '../../panels/Editor/markdown-symbols';
import { resolveMarkdownFragment } from '../../panels/Editor/markdown-fragment';
import { markdownParseWorkExceeds } from '../../panels/Editor/markdown-parse-budget';

const source = `# h\n${'- '.repeat(40_000)}a\n`; // 80KB:索引侧上一轮已把关

function timed(run: () => unknown): number {
  const t = performance.now();
  run();
  return performance.now() - t;
}

describe('块级嵌套极深的文档:索引之外的同步解析入口', () => {
  it('大纲符号解析不超过 1 秒', () => {
    expect(timed(() => parseMarkdownSymbols(source))).toBeLessThan(1000);
  }, 120_000);
  it('片段跳转(markdown-link-follow 的做法):超限的文档不找标题,只认行号片段', () => {
    expect(markdownParseWorkExceeds(source)).toBe(true);
    expect(timed(() => expect(resolveMarkdownFragment(source, 'h', false)).toBeNull())).toBeLessThan(1000);
    expect(resolveMarkdownFragment(source, 'L2', false)).toMatchObject({ line: 2 });
  }, 120_000);
  it('正常文档:大纲与片段定位照常', () => {
    const doc = '# 一\n\n- a\n  - b\n\n## 二\n';
    expect(markdownParseWorkExceeds(doc)).toBe(false);
    expect(parseMarkdownSymbols(doc).flat.length).toBe(2);
    expect(resolveMarkdownFragment(doc, '二')).toMatchObject({ line: 6 });
  });
});
