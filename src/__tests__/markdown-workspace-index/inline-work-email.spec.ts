// BDD: markdown-workspace-index / 邮箱自动链接也计入行内片段(边界审计第 156 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

const spread = (trig: string, n: number, filler: string, total: number): string => {
  const per = Math.max(1, Math.floor((total / n - trig.length) / filler.length));
  return (filler.repeat(per) + trig).repeat(n);
};

describe('Markdown 索引:邮箱自动链接也是行内片段', () => {
  it.each([
    ['`]`', ']'],
    ['收尾定界符', 'a* '],
  ])('600KB 单段落、9999 个 %s、其间填满 `a@b.c `:索引一篇不应超过 1 秒', (_name, trig) => {
    // GFM 邮箱自动链接(`x@y.z`)各成一个片段,INLINE_PIECE 没有数 `@` → 工作量被估成 9999²;实测 2MB:17.8 秒 / 7.9 秒
    const doc = `# H\n\n${spread(trig, 9999, 'a@b.c ', 600_000)}\n`;
    const t0 = performance.now();
    markdownDocumentFacts(doc);
    expect(performance.now() - t0).toBeLessThan(1000);
  }, 100_000);
});
