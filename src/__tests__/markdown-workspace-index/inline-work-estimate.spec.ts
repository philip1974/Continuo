// BDD: markdown-workspace-index / 行内解析工作量按块内触发点个数的平方估:上限内不到秒级、长段落不误伤、裸网址与 `<?` 也拦(边界审计第 153 轮)
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';
import { parseMarkdownSource } from '../../panels/Editor/markdown-fragment';
import { linksOf } from '../../panels/Editor/markdown-document-links';

const timed = (source: string): { ms: number; headings: number; links: number } => {
  const t0 = performance.now();
  const f = markdownDocumentFacts(source);
  return { ms: performance.now() - t0, headings: f.headings.length, links: f.links.length };
};

describe('Markdown 索引:行内解析工作量估计', () => {
  it('上限之内的最坏文档(一个段落 `[](` × 18000,54KB;旧的未闭合括号防护会拦下):不应秒级', () => {
    expect(timed('[]('.repeat(18000)).ms).toBeLessThan(1000);
  }, 60_000);

  it('一个段落里逐行一个链接的 8000 行文档(直接解析约 0.2 秒):应进索引', () => {
    const source = `# T\n\n${Array.from({ length: 8000 }, (_, i) => `[l${String(i)}](docs/u${String(i)}.md)`).join('\n')}\n`;
    const t0 = performance.now();
    expect(linksOf(parseMarkdownSource(source))).toHaveLength(8000);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(timed(source)).toMatchObject({ headings: 1, links: 8000 });
  }, 60_000);

  it('硬换行的长段落(500KB、3000 个链接;直接解析约 0.2 秒):应进索引', () => {
    const source = `# T\n\n${Array.from({ length: 3000 }, (_, i) => `${'lorem ipsum dolor sit amet '.repeat(6)}[l${String(i)}](u${String(i)}.md)`).join('\n')}\n`;
    expect(timed(source)).toMatchObject({ headings: 1, links: 3000 });
  }, 60_000);

  it.each([
    ['www.a.b × 4 万(320KB)', 'www.a.b '.repeat(40960)],
    ['`a <?` × 8 万(320KB)', 'a <?'.repeat(81920)],
  ])('不含 `]` 的平方写法(%s):不应秒级', (_n, source) => {
    expect(timed(source).ms).toBeLessThan(1500);
  }, 100_000);

  it('frontmatter 里的括号不计(2 万个 `]`)', () => {
    expect(timed(`---\ntags: ${'[a] '.repeat(20000)}\n---\n\n# T\n`)).toMatchObject({ headings: 1 });
  });
});
