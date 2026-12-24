// BDD: markdown-workspace-index / 行内解析防护:强调定界符的平方写法、`<` 个数 × 块长、与 `]` 的交叉(边界审计第 154 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

const ms = (src: string): number => {
  const t = performance.now();
  markdownDocumentFacts(src);
  return performance.now() - t;
};

describe('Markdown 索引的行内解析防护:不在触发点集合里 / 不按个数平方增长的写法', () => {
  it('只能收尾的强调定界符(`a* `、`a_ `)单段落:没有任何触发点,仍按平方增长(160KB ≈ 7 秒、320KB ≈ 61 秒)', () => {
    expect(ms('a* '.repeat(27_000))).toBeLessThan(500); // 81KB,现在 ≈ 1.3 秒
    expect(ms('a_ '.repeat(27_000))).toBeLessThan(500);
  }, 60_000);

  it('`*_` 连写(无空白)单段落:80KB', () => {
    expect(ms('*_'.repeat(20_000))).toBeLessThan(500); // 160KB ≈ 39 秒
  }, 60_000);

  it('触发点个数在上限内(9999)但段落很长:`<?` / `<!X` 每个都向后扫到块尾,工作量 = 个数 × 块长', () => {
    expect(ms(`x <?${'x'.repeat(186)}\n`.repeat(9999))).toBeLessThan(1500); // 1.9MB,现在 ≈ 3.7 秒
  }, 60_000);

  it('触发点个数在上限内(9999 个 `]`)但同段有几十万个强调定界符:每个 `]` 回扫全部片段', () => {
    expect(ms(`] ${'*a '.repeat(15)}`.repeat(9999))).toBeLessThan(1500); // 60 个 / 段时 1.8MB ≈ 36 秒
  }, 100_000);
});
