// BDD: markdown-workspace-index / 块级嵌套极深的文档不解析(边界审计第 164 轮)
// BDD: markdown-workspace-index / 一行里嵌套极深的列表 / 引用(`- - - …`、`> - > - …`)不让索引解析卡住界面(边界审计第 164 轮 A 线)
// 现状:markdownDocumentFacts 的工作量估算(inlineWorkExceeds)只估行内;块级嵌套深度 d 的一行 lezer-markdown 解析耗时 ≈ d²:
// `- ` × 2 万(40KB)≈ 2.0 秒、× 10 万(200KB)≈ 50 秒;`> - ` × 2 万(80KB)≈ 2.0 秒、× 5 万(200KB)≈ 12.9 秒;
// `> ` × 90 万(1.8MB)≈ 2.5 秒;逐行多缩进两格的 1400 层列表(1.96MB)≈ 4.6 秒 —— 都在 MAX_DOCUMENT_CHARS(2MB)以内,界面线程同步。
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';

function timed(source: string): number {
  const t = performance.now();
  markdownDocumentFacts(source);
  return performance.now() - t;
}

describe('索引解析:块级嵌套极深的一行', () => {
  it('`- ` × 4 万(80KB)不超过 1 秒', () => {
    expect(timed(`${'- '.repeat(40_000)}a\n`)).toBeLessThan(1000);
  }, 120_000);
  it('`> - ` × 2 万(80KB)不超过 1 秒', () => {
    expect(timed(`${'> - '.repeat(20_000)}a\n`)).toBeLessThan(1000);
  }, 120_000);
  it('`> ` × 90 万(1.8MB)不超过 1 秒', () => {
    expect(timed(`${'> '.repeat(900_000)}a\n`)).toBeLessThan(1000);
  }, 120_000);
  it('逐行多缩进两格的 1400 层列表不超过 1 秒', () => {
    let src = '';
    for (let d = 0; d < 1400; d += 1) src += `${' '.repeat(d * 2)}- x\n`;
    expect(timed(src)).toBeLessThan(1000);
  }, 120_000);
});

describe('索引解析:正常文档不被块级嵌套把关误伤', () => {
  const kept = (source: string): number => markdownDocumentFacts(source).headings.length;
  it('20 层嵌套列表 + 引用里的列表:标题照常', () => {
    let src = '# 标题\n\n';
    for (let d = 0; d < 20; d += 1) src += `${' '.repeat(d * 2)}- 项 ${d}\n`;
    src += '\n> - a\n> > 1. b\n> > 2) c\n';
    expect(kept(src)).toBe(1);
  });
  it('只含空白的超长行、分隔线 `* * *` / `- - -`、长缩进代码行:标题照常', () => {
    const src = `# 标题\n${' '.repeat(5000)}\n\n* * *\n\n- - -\n\n    ${'x '.repeat(3000)}\n\n1. a\n   - b\n`;
    expect(kept(src)).toBe(1);
  });
  it('一行 500 个 `> `:标题照常(上限 1000 个块标记)', () => {
    expect(kept(`# 标题\n\n${'> '.repeat(500)}a\n`)).toBe(1);
  });
});
