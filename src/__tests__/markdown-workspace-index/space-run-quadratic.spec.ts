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

  it.each([
    ['单串 2 万个空格', `p a${' '.repeat(20_000)}x\n`],
    ['标题里 2 万个空格', `# a${' '.repeat(20_000)}x\n`],
    ['255 个空格 × 7000 串', `${`a${' '.repeat(255)}`.repeat(7000)}\n`],
  ])('%s:1 秒内给出结果', (_name, source) => {
    const t = performance.now();
    markdownDocumentFacts(source);
    expect(performance.now() - t).toBeLessThan(1000);
  }, 120_000);

  it('用空格对齐的普通文本照常认出标题', () => {
    const source = `# T\n\n${`key${' '.repeat(70)}value\n`.repeat(2000)}`;
    expect(markdownDocumentFacts(source).headings.map((h) => h.text)).toEqual(['T']);
  });
});
