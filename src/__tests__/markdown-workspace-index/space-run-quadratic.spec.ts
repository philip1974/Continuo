// BDD: markdown-workspace-index / 段落里一长串空格计入工作量(边界审计第 158 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';

describe('段落内长空格串', () => {
  it('`p a` + 8 万个空格 + `x`(80KB 一行):1 秒内给出结果', () => {
    const source = `p a${' '.repeat(80_000)}x\n`;
    const t = performance.now();
    markdownDocumentFacts(source);
    expect(performance.now() - t).toBeLessThan(1000);
  }, 120_000);
});
