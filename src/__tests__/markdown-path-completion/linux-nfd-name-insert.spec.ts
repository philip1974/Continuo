// @vitest-environment jsdom
// BDD: markdown-path-completion / Linux 上磁盘名是 NFD 的文件(`café.md` 以 e + U+0301 存储),路径补全插入的须是磁盘上的原样名字 ——
// ext4 区分规范化形式,插入 NFC 写法的链接指向一个不存在的文件(点击打开失败)。只差规范化的两个文件应列成两项。
// VSCode 非 macOS 不做规范化(readdir 原样名)。(边界审计第 263 轮)
import { describe, expect, it } from 'vitest';
import { markdownPathCompletions } from '@/panels/Editor/codemirror-markdown-path-completion';
import { markdownDocumentFacts, type MarkdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

const DOC = '/w/doc.md';
const NFD = 'cafe\u0301.md';
const NFC = 'caf\u00e9.md';
const file = (name: string): QuickOpenFile => ({ absPath: `/w/${name}`, relPath: name, relPathLower: name.toLowerCase(), name });

function sources(names: readonly string[]) {
  return {
    documentPath: DOC,
    root: '/w',
    files: async () => [file('doc.md'), ...names.map(file)],
    facts: async (): Promise<MarkdownDocumentFacts | null> => markdownDocumentFacts(''),
    factsOf: async () => new Map<string, MarkdownDocumentFacts>(),
    readDirectory: async () => null,
  };
}

describe('Linux:补全插入磁盘原样文件名', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('只有 NFD 名的文件 → 补全项插入 NFD 名', async () => {
    const text = '[x](';
    const r = await markdownPathCompletions(text, text.length, sources([NFD]));
    const applies = (r?.options ?? []).map((o) => o.apply);
    expect(applies).toContain(NFD);
    expect(applies).not.toContain(NFC);
  });

  it('NFC 与 NFD 两个文件 → 两个补全项,各插入各自的名字', async () => {
    const text = '[x](';
    const r = await markdownPathCompletions(text, text.length, sources([NFC, NFD]));
    const applies = (r?.options ?? []).map((o) => o.apply).filter((a) => a !== 'doc.md');
    expect(applies.sort()).toEqual([NFC, NFD].sort());
  });
});
