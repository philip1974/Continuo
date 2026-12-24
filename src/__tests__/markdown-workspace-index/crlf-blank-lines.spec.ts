// BDD: markdown-workspace-index / CRLF 与单独 `\r` 换行的文档里空白行同样计入块级预算;分隔线不算列表标记(边界审计第 167 轮)
// BDD: markdown-workspace-index / CRLF(或单独 \r)换行的文档里,深嵌套列表后的空白行同样计入块级预算
// 第 166 轮的空白行计费只认「只含空格 / tab 的行」:CRLF 文档的空白行是 `\r`,被当成有正文、深度 0 的行 → 不付费,漏网。
import { describe, expect, it } from 'vitest';
import { markdownDocumentFacts } from '../../panels/Editor/markdown-workspace-index';
import { parseMarkdownSymbols } from '../../panels/Editor/markdown-symbols';

function timed(run: () => unknown): number {
  const t = performance.now();
  run();
  return performance.now() - t;
}

describe('深嵌套列表 + 大量空白行(CRLF / 单独 \\r 换行):把关不漏网', () => {
  it('一行 4700 个 `- ` 后跟 3 万个 CRLF 空白行(69KB):索引解析不超过 1 秒', () => {
    const source = `${'- '.repeat(4700)}x\r\n${'\r\n'.repeat(30_000)}`;
    expect(timed(() => markdownDocumentFacts(source))).toBeLessThan(1000);
  }, 120_000);
  it('一行 4700 个 `- ` 后跟 3 万个单独 \\r 的空白行(39KB):大纲解析不超过 1 秒', () => {
    const source = `${'- '.repeat(4700)}x\n${'\r'.repeat(30_000)}`;
    expect(timed(() => parseMarkdownSymbols(source))).toBeLessThan(1000);
  }, 120_000);
  it('CRLF 的普通文档(十层列表、段落之间空白行)照常解析', () => {
    const source = `# t\r\n\r\n${`${'  '.repeat(10)}- item\r\n\r\n`.repeat(20_000)}`;
    expect(markdownDocumentFacts(source).headings).toHaveLength(1);
  }, 120_000);
});


describe('索引解析:分隔线不计入列表标记上限', () => {
  it('10 万条 `- - -` 分隔线:标题照常', () => {
    expect(markdownDocumentFacts(`# 标题\n\n${'- - -\n\n'.repeat(100_000)}`).headings.length).toBe(1);
  }, 60_000);
  it('单独 `\\r` 换行:`- ` × 4700 + 3 万空白行不超过 1 秒', () => {
    const t0 = performance.now();
    markdownDocumentFacts(`${'- '.repeat(4700)}x\n${'\r'.repeat(30_000)}`);
    expect(performance.now() - t0).toBeLessThan(1000);
  }, 60_000);
});
