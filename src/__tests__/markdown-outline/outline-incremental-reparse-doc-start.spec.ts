// @vitest-environment jsdom
// BDD: markdown-outline / 编辑后增量重解析:文首缩进代码块去掉缩进变成标题(如 `    # A` → `# A`,文后还有别的块)后,大纲与转到符号
// 应立即出现该标题(与整篇重新解析一致)。现状:同一文档按上次语法树增量重解析时文首这一块被原样复用,新标题不出现,直到下一次编辑;
// 转到符号按同一文本取缓存,同样缺这一项。VSCode 的 Markdown 文档符号每次按当前全文重算,不会缺。(边界审计第 261 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { parseMarkdownSymbols, releaseMarkdownParse } from '@/panels/Editor/markdown-symbols';
import { markdownOutlineOf } from '@/panels/Editor/markdown-outline-model';

const DOC_KEY = '/w/notes.md';
const names = (flat: readonly { readonly name: string }[]): string[] => flat.map((s) => s.name);

describe('增量重解析:文首的块改变类型', () => {
  afterEach(() => releaseMarkdownParse());

  it('文首 `    # A`(缩进代码块)去掉缩进 → 增量重解析的标题与整篇解析一致', () => {
    parseMarkdownSymbols('    # A\n\n## B\n', DOC_KEY);
    const after = '# A\n\n## B\n';
    expect(names(parseMarkdownSymbols(after, DOC_KEY).flat)).toEqual(names(parseMarkdownSymbols(after).flat));
    expect(names(parseMarkdownSymbols(after, DOC_KEY).flat)).toEqual(['# A', '## B']);
  });

  it('文首 setext 标题文字原为缩进代码块:去掉缩进后出现该标题', () => {
    parseMarkdownSymbols('    Title\n===\n\npara\n', DOC_KEY);
    expect(names(parseMarkdownSymbols('Title\n===\n\npara\n', DOC_KEY).flat)).toEqual(['# Title']);
  });

  it('大纲(带文档身份)与随后的转到符号(同一文本)都给出文首的新标题', async () => {
    await markdownOutlineOf('    # Intro\n\n## Usage\n', DOC_KEY);
    const text = '# Intro\n\n## Usage\n';
    expect(names((await markdownOutlineOf(text, DOC_KEY)).flat)).toEqual(['# Intro', '## Usage']);
    expect(names((await markdownOutlineOf(text)).flat)).toEqual(['# Intro', '## Usage']);
  });
});
