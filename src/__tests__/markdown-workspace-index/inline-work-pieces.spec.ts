// BDD: markdown-workspace-index / 行内工作量按「触发点 × 片段数」估:触发点之间填满行内代码 / 实体的文档也拦(边界审计第 155 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

const spread = (trig: string, n: number, filler: string, total: number): string => {
  const per = Math.max(1, Math.floor((total / n - trig.length) / filler.length));
  return (filler.repeat(per) + trig).repeat(n);
};

describe('Markdown 索引:行内工作量上限内的最坏文档', () => {
  it.each([
    ['行内代码 + `]`', ']', '`a` '],
    ['实体 + `]`', ']', '&amp; '],
    ['行内代码 + 收尾定界符', 'a* ', '`a` '],
  ])('600KB 单段落、9999 个触发点、其间填 %s:索引一篇不应超过 1 秒', (_name, trig, filler) => {
    const doc = `# H\n\n${spread(trig, 9999, filler, 600_000)}\n`;
    const t0 = performance.now();
    markdownDocumentFacts(doc);
    expect(performance.now() - t0).toBeLessThan(1000); // 实测 2MB:25 秒 / 22 秒 / 23 秒
  }, 100_000);
});
