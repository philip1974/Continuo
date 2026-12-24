// BDD: markdown-workspace-index / 大量未闭合链接括号的文档不解析,不拖住索引(边界审计第 151 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

describe('Markdown 索引:未闭合的链接括号', () => {
  it.each([
    ['每行 `[a][`', '[a][\n'.repeat(16000)],
    ['单行 `[a](`', '[a]('.repeat(20000)],
  ])('%s(80KB):300ms 内,当它没有标题与链接', (_name, doc) => {
    const t0 = performance.now();
    expect(markdownDocumentFacts(`# T\n\n${doc}`)).toEqual({ headings: [], links: [] });
    expect(performance.now() - t0).toBeLessThan(300);
  });

  it('正常文档(几千个闭合的链接)照常解析', () => {
    const facts = markdownDocumentFacts(`# T\n\n${'[a](b.md) (注) [x][y]\n'.repeat(3000)}`);
    expect(facts.headings).toHaveLength(1);
    expect(facts.links.length).toBeGreaterThanOrEqual(3000);
  });
});
