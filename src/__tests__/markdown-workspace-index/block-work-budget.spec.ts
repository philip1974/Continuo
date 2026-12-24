// BDD: markdown-workspace-index / 块级嵌套按全篇工作量把关(行数多 / 缩进藏在 `>` 后不漏网,长分隔线不误伤)(边界审计第 165 轮)
// 边界审计第 165 轮 A 线:blockNestingExceeds 只限「单行」标记数 / 行首缩进,总工作量(行数 × 深度)没限;`>` 之后的缩进不计。
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';

function timed(source: string): number {
  const t = performance.now();
  markdownDocumentFacts(source);
  return performance.now() - t;
}

describe('索引解析:每行不超限但行数多 / 引用里逐行加深的列表', () => {
  it('`- ` × 1000 的行 × 400 行(800KB)不超过 1 秒', () => {
    expect(timed(`# h\n${`${'- '.repeat(1000)}a\n`.repeat(400)}`)).toBeLessThan(1000);
  }, 120_000);
  it('`> ` × 1000 的行 × 990 行(1.98MB)不超过 1 秒', () => {
    expect(timed(`# h\n${`${'> '.repeat(1000)}a\n`.repeat(990)}`)).toBeLessThan(1000);
  }, 120_000);
  it('引用里逐行多缩进两格的 1400 层列表(`> ` 之后的缩进)不超过 1 秒', () => {
    let src = '# h\n';
    for (let d = 0; d < 1400; d += 1) src += `> ${' '.repeat(d * 2)}- x\n`;
    expect(timed(src)).toBeLessThan(1000);
  }, 120_000);
});

describe('索引解析:很长的分隔线不算嵌套', () => {
  it('一行 2000 个 `- ` 的分隔线:标题与链接照常', () => {
    const facts = markdownDocumentFacts(`# 标题\n\n[l](a.md)\n\n${'- '.repeat(2000)}\n\n## 二\n`);
    expect([facts.headings.length, facts.links.length]).toEqual([2, 1]);
  });
});

describe('索引解析:其余漏网形态与孤立的长行', () => {
  it('tab 缩进的 1900 层列表、500 层列表重复 7 遍、`>` × 1000 紧挨 × 1900 行:各不超过 1 秒', () => {
    let tabs = '# h\n';
    for (let d = 0; d < 950; d += 1) tabs += `${'\t'.repeat(d)}- x\n${'\t'.repeat(d)}  - y\n`;
    expect(timed(tabs)).toBeLessThan(1000);
    let list = '';
    for (let d = 0; d < 500; d += 1) list += `${' '.repeat(d * 2)}- x\n`;
    expect(timed(`# h\n${`${list}\n`.repeat(7)}`)).toBeLessThan(1000);
    expect(timed(`# h\n${`${'>'.repeat(1000)} a\n`.repeat(1900)}`)).toBeLessThan(1000);
  }, 120_000);
  it('代码块里孤立的超长行(1001 个 `> `、缩进 1001、`+ ` × 2000 的装饰线):标题与链接照常', () => {
    const src = `# 标题\n\n[l](a.md)\n\n\`\`\`\n${'> '.repeat(1001)}x\n${' '.repeat(1001)}y\n\`\`\`\n\n${'+ '.repeat(2000)}\n\n${'* '.repeat(1500)}\n\n## 二\n`;
    const facts = markdownDocumentFacts(src);
    expect([facts.headings.length, facts.links.length]).toEqual([2, 1]);
  });
});
