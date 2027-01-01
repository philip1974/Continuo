// @vitest-environment jsdom
// 标题文字 / slug 与链接目标里的 HTML 字符引用按完整 HTML5 实体表解码(同 Milkdown micromark / VSCode markdown-it)。见同目录 README。
import { describe, expect, it } from 'vitest';
import { markdownHeadings, resolveMarkdownFragment } from '@/panels/Editor/markdown-fragment';
import { unescapeDestination } from '@/panels/Editor/markdown-document-links';

describe('HTML 字符引用', () => {
  it('标题里的命名实体(不只 &amp; 等几个)→ 文字与 slug 同渲染结果;链到渲染出的 id 能跳', () => {
    expect(markdownHeadings('# Caf&eacute;\n')[0]).toMatchObject({ text: 'Café', slug: 'café' });
    expect(markdownHeadings('# &copy; 2024\n')[0]!.text).toBe('© 2024');
    expect(resolveMarkdownFragment('# Caf&eacute;\n', 'caf%C3%A9')).toEqual({ line: 1 });
    // 不是实体(拼错 / 不带分号的旧实体前缀)→ 原样
    expect(markdownHeadings('# a &notit; &bogus; b\n')[0]!.text).toBe('a &notit; &bogus; b');
    // 最长的实体名(31 字符,超出 lezer Entity 的 30 字符窗口)同样解码;转义过的不解
    expect(markdownHeadings('# x&CounterClockwiseContourIntegral;y\n')[0]!.text).toBe('x\u2233y');
    expect(markdownHeadings('# x\\&CounterClockwiseContourIntegral;y\n')[0]!.text).toBe('x&CounterClockwiseContourIntegral;y');
    expect(markdownHeadings('# &ClockwiseContourIntegralXXXXX;\n')[0]!.text).toBe('&ClockwiseContourIntegralXXXXX;');
  });

  it('链接目标:实体解码、反斜杠转义还原,转义过的 \\& 不再当实体(CommonMark)', () => {
    expect(unescapeDestination('a&amp;b.md')).toBe('a&b.md');
    expect(unescapeDestination('caf&eacute;.md')).toBe('café.md');
    expect(unescapeDestination('a&#32;b.md')).toBe('a b.md');
    expect(unescapeDestination('foo%20b&auml;')).toBe('foo%20bä');
    expect(unescapeDestination('a\\&amp;b.md')).toBe('a&amp;b.md');
    expect(unescapeDestination('a\\(b\\).md')).toBe('a(b).md');
    expect(unescapeDestination('plain.md')).toBe('plain.md');
  });
});
