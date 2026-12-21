// Markdown 文档里指向文件的链接(「查找文件引用」的数据源;VSCode vscode-markdown-languageservice MdLinkComputer 的极简对应)。
// 与标题同一个解析器(markdown-fragment parseMarkdownSource:lezer CommonMark + GFM,frontmatter 抹空、行号不变):收集行内链接
// `[文字](目标)`、图片 `![alt](目标)` 与引用定义 `[id]: 目标` 的目标;代码块 / 行内代码里的不是链接。引用式链接 `[文字][id]` 本身
// 没有目标(VSCode 同:算在它的定义上);自动链接 `<https://…>` 是外链;HTML 的 `<img src>` / `<a href>` 不收(刻意差异:VSCode 也收)。
// BDD: src/__tests__/markdown-file-references/

import type { ParsedMarkdown } from './markdown-fragment';
import { decodeHtmlEntity, HTML_ENTITY_RE } from '@/lib/html-entity';

export type MarkdownLinkKind = 'link' | 'image' | 'definition';

export interface MarkdownLinkRef {
  /** 链接目标原文(去掉尖括号与反斜杠转义,未做 percent 解码)。 */
  readonly href: string;
  readonly kind: MarkdownLinkKind;
  /** 目标在源码中的位置(1 起;endColumn 不含)。 */
  readonly line: number;
  readonly column: number;
  readonly endColumn: number;
  /** 所在行的文字(去首尾空白,限长;结果列表的预览)。 */
  readonly preview: string;
}

const PREVIEW_MAX = 200;
const KIND_OF: Readonly<Record<string, MarkdownLinkKind>> = { Link: 'link', Image: 'image', LinkReference: 'definition' };

/**
 * 链接目标按 CommonMark 还原(源码模式 ⌘ 单击同用,见 codemirror-markdown-links):ASCII 标点前的 `\` 去掉,字符引用解码
 *(`a&amp;b.md` → `a&b.md`,同 Milkdown / VSCode)。一次扫描:转义过的 `\&` 不再当实体。
 */
export function unescapeDestination(raw: string): string {
  if (!raw.includes('\\') && !raw.includes('&')) return raw;
  return raw.replace(ESCAPE_OR_ENTITY, (m, esc: string | undefined) => (esc !== undefined ? esc : decodeHtmlEntity(m)));
}

const ESCAPE_OR_ENTITY = new RegExp(`\\\\([!-/:-@[-\`{-~])|${HTML_ENTITY_RE.source}`, 'g');

/** 已解析源码里的文件链接(按文档顺序)。 */
export function linksOf(parsed: ParsedMarkdown): MarkdownLinkRef[] {
  const { text, tree, lineAt, lineStarts } = parsed;
  const out: MarkdownLinkRef[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.name !== 'URL') return true;
      const kind = KIND_OF[node.node.parent?.name ?? ''];
      if (kind === undefined) return false;
      let from = node.from;
      let to = node.to;
      if (text.charCodeAt(from) === 60 /* < */ && text.charCodeAt(to - 1) === 62 /* > */) {
        from += 1;
        to -= 1;
      }
      const href = unescapeDestination(text.slice(from, to));
      if (href === '') return false;
      const line = lineAt(from);
      const lineStart = lineStarts[line - 1]!;
      const nextStart = lineStarts[line];
      const lineText = text.slice(lineStart, nextStart === undefined ? text.length : nextStart).trim();
      out.push({
        href,
        kind,
        line,
        column: from - lineStart + 1,
        endColumn: to - lineStart + 1,
        preview: lineText.length > PREVIEW_MAX ? `${lineText.slice(0, PREVIEW_MAX)}…` : lineText,
      });
      return false;
    },
  });
  return out;
}
