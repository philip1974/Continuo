// @vitest-environment jsdom
// BDD: markdown-file-references / Linux 上只差 Unicode 规范化的两个文件是两个文件:对 `café.md`(NFD)「查找文件引用」不应列出
// 指向 `café.md`(NFC)的链接(ext4 区分规范化形式,两个链接打开的是不同文件;VSCode Markdown 引用按 URI 比较,非 macOS 不做规范化)。(边界审计第 263 轮)
import { describe, expect, it } from 'vitest';
import { fileReferencesIn } from '@/panels/Editor/markdown-file-references';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

describe('Linux:引用目标按原样文件名比较', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('文档只链接 NFC 名 → 对 NFD 名的文件查引用没有结果;对 NFC 名的有一条', () => {
    const docs = new Map([['/w/doc.md', markdownDocumentFacts('[x](caf\u00e9.md)\n')]]);
    expect(fileReferencesIn('/w/cafe\u0301.md', docs, '/w')).toEqual([]);
    expect(fileReferencesIn('/w/caf\u00e9.md', docs, '/w')).toHaveLength(1);
  });
});
