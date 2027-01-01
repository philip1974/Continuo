// BDD: markdown-workspace-index / 深嵌套列表后的大量空白行、极密的列表标记计入块级预算(边界审计第 166 轮)
// 深嵌套列表后面的空白行:lezer 每个空白行按当前打开的嵌套深度付费(约 深度 × 22ns),而 blockWorkExceeds 把空白行当免费。
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';
import { parseMarkdownSymbols } from '../../panels/Editor/markdown-symbols';

function timed(run: () => unknown): number {
  const t = performance.now();
  run();
  return performance.now() - t;
}

describe('深嵌套列表 + 大量空白行:把关不漏网', () => {
  it('一行 4700 个 `- ` 后跟 3 万个空白行(39KB):索引解析不超过 1 秒', () => {
    const source = `${'- '.repeat(4700)}x\n${'\n'.repeat(30_000)}`;
    expect(timed(() => markdownDocumentFacts(source))).toBeLessThan(1000);
  }, 120_000);
  it('一行 1000 个 `- ` 后跟 9 万个空白行(92KB):大纲解析不超过 1 秒', () => {
    const source = `${'- '.repeat(1000)}x\n${'\n'.repeat(90_000)}`;
    expect(timed(() => parseMarkdownSymbols(source))).toBeLessThan(1000);
  }, 120_000);
  it('一行 200 个 `- ` 后跟 57 万个空白行(570KB):索引解析不超过 1 秒', () => {
    const source = `${'- '.repeat(200)}x\n${'\n'.repeat(570_000)}`;
    expect(timed(() => markdownDocumentFacts(source))).toBeLessThan(1000);
  }, 120_000);
  it('普通文档(十层列表、段落之间空白行)照常解析', () => {
    const source = `# t\n\n${`${'  '.repeat(10)}- item\n\n`.repeat(20_000)}`;
    expect(markdownDocumentFacts(source).headings).toHaveLength(1);
  }, 120_000);
});


describe('索引解析:极密的列表标记(线性成本)', () => {
  const ms = (source: string): number => {
    const t0 = performance.now();
    markdownDocumentFacts(source);
    return performance.now() - t0;
  };
  it('`-` 逐行 90 万行(1.8MB)、`- x` 49 万行、`- [ ] x` 20 万行:各不超过 1 秒', () => {
    expect(ms('-\n'.repeat(900_000))).toBeLessThan(1000);
    expect(ms('- x\n'.repeat(490_000))).toBeLessThan(1000);
    expect(ms('- [ ] x\n'.repeat(200_000))).toBeLessThan(1000);
  }, 120_000);
  it('`- ` × 30 一行 + 190 万空白行不超过 1 秒', () => {
    expect(ms(`${'- '.repeat(30)}x\n${'\n'.repeat(1_900_000)}`)).toBeLessThan(1000);
  }, 120_000);
  it('10 万项的平铺列表、列表项之间隔空行的长文档:标题照常', () => {
    expect(markdownDocumentFacts(`# 标题\n\n${'- x\n'.repeat(100_000)}`).headings.length).toBe(1);
    expect(markdownDocumentFacts(`# 标题\n\n${'- a\n\n  - b\n\n    - c\n\n'.repeat(20_000)}`).headings.length).toBe(1);
  }, 120_000);
});
