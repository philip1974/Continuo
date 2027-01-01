// BDD: markdown-workspace-index / 一个块里链接括号太多的文档不解析,不拖住索引;代码块与分散的括号不误伤(边界审计第 151–152 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';

describe('Markdown 索引:一个块里大量链接括号', () => {
  it.each([
    ['每行 `[a]`(配平)', '[a]\n'.repeat(20000)],
    ['`[[a]]` 连写', '[[a]]'.repeat(16000)],
    ['`[]` 连写', '[]'.repeat(40000)],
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

  const head = '# Title\n\nSee [other](other.md).\n\n## Section\n\n';
  it.each([
    ['半开区间 [0, 1) 的数学笔记', 'The interval [0, 1) is half-open.\n\n'],
    ['聊天记录里的 :( 表情', '- alice: that is sad :(\n'],
    ['代码块里不配对的括号', '```\n[====>      [ 40%\n```\n\n'],
    ['很长的链接列表', '- [item](docs/item.md) [x]\n'],
    ['一个代码块里的大数组', `\`\`\`json\n${'[1, 2],\n'.repeat(60)}\`\`\`\n\n`],
  ])('%s × 1100:标题仍进索引', (_name, unit) => {
    expect(markdownDocumentFacts(head + unit.repeat(1100)).headings.length).toBe(2);
  });

  it('一个代码块里 16 万个括号(1MB):照常解析', () => {
    const facts = markdownDocumentFacts(`${head}\`\`\`\n${'[a][b]\n'.repeat(80_000)}\`\`\`\n`);
    expect(facts.headings.length).toBe(2);
  });

  it('HTML 注释里的假代码栏骗不过:其后的大段括号仍被拦下', () => {
    const t0 = performance.now();
    expect(markdownDocumentFacts(`# T\n\n<!--\n\`\`\`\n-->\n\n${'[a]\n'.repeat(40_000)}`)).toEqual({ headings: [], links: [] });
    expect(performance.now() - t0).toBeLessThan(300);
  });
});
