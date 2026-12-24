// BDD: markdown-path-completion / 本文档标题候选与索引同口径把关(边界审计第 164 轮)
// BDD: markdown-path-completion / 本文档行内工作量超限(索引当它没有标题的文档)时,`##` 补全不卡住界面(边界审计第 164 轮 A 线)
// 现状:codemirror-markdown-path-completion.ts 的 `##` / `#` 分支直接 `markdownHeadings(text)` 解析本文档全文,不经
// markdown-workspace-index 的 MAX_DOCUMENT_CHARS / inlineWorkExceeds;`*_` × 2 万的嵌套强调(80KB)索引 17 毫秒内放弃,
// 补全却同步解析 ≈ 5.4–6.0 秒;`[` × 30 万(1.5MB)≈ 86 秒。
import { describe, expect, it } from 'vitest';
import { markdownPathCompletions, type PathCompletionSources } from '../../panels/Editor/codemirror-markdown-path-completion';

const sources: PathCompletionSources = {
  documentPath: '/w/a.md',
  root: null,
  files: async () => [],
  facts: async () => null,
  factsOf: async () => new Map(),
  readDirectory: async () => null,
};

describe('`##` 标题补全:本文档行内工作量超限', () => {
  it('`*_` × 2 万的嵌套强调(80KB):1 秒内返回', async () => {
    const text = `# t\n\n${'*_'.repeat(20_000)}x${'_*'.repeat(20_000)}\n\n[x](##`;
    const t = performance.now();
    await markdownPathCompletions(text, text.length, sources);
    expect(performance.now() - t).toBeLessThan(1000);
  }, 120_000);
});
