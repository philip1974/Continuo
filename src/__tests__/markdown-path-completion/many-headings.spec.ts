// BDD: markdown-path-completion / 本文档有十几万个标题时 `##` 补全不栈溢出(边界审计第 163 轮)
// BDD: markdown-path-completion / 本文档标题极多(十几万个)时 `##` 标题补全不抛错(第 163 轮复审,6e3b9ca7d 的同族)
// 现状:codemirror-markdown-path-completion.ts:217 `options.push(...headingItems(own, '', '#').map(…))` 把本文档的全部标题展开成
// 实参;15 万个标题(`# h` × 15 万,600KB)→ RangeError: Maximum call stack size exceeded,补全来源抛错、`##` 没有任何候选。
import { describe, expect, it } from 'vitest';
import { markdownPathCompletions, type PathCompletionSources } from '../../panels/Editor/codemirror-markdown-path-completion';

describe('`##` 标题补全:本文档标题极多', () => {
  it('15 万个标题:不抛错,候选里有本文档的标题', async () => {
    const text = `${'# h\n'.repeat(150_000)}[x](##`;
    const sources: PathCompletionSources = {
      documentPath: '/w/a.md',
      root: null,
      files: async () => [],
      facts: async () => null,
      factsOf: async () => new Map(),
      readDirectory: async () => null,
    };
    const result = await markdownPathCompletions(text, text.length, sources);
    expect(result?.options.length).toBe(150_000);
  }, 60_000);
});
