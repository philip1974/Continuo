// @vitest-environment jsdom
// BDD: markdown-file-references / 文件引用的预览行截到上限(200)时不切开代理对:链接所在行超长且第 200 个码元恰是 emoji 高半时,
// linksOf 用 String#slice 按码元截再加「…」→ 预览是「…�…」,引用列表里显示成乱码(同 workspace-search 预览「封顶处不留半个代理对」;
// VSCode 引用预览不造出孤立代理项)。(边界审计第 384 轮)
import { describe, expect, it } from 'vitest';
import { linksOf } from '@/panels/Editor/markdown-document-links';
import { parseMarkdownSource } from '@/panels/Editor/markdown-fragment';

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe('文件引用预览截断不留半个代理对', () => {
  it('第 200 个码元是 emoji 高半时,预览不含孤立代理项', () => {
    const refs = linksOf(parseMarkdownSource(`${'a'.repeat(199)}😀 [x](./b.md)\n`));
    expect(refs).toHaveLength(1);
    expect(refs[0]!.preview).not.toMatch(LONE);
  });
});
