// Markdown 文档里指向文件的链接(「查找文件引用」的数据源;VSCode vscode-markdown-languageservice MdLinkComputer 的极简对应)。
// 与标题同一个解析器(markdown-fragment parseMarkdownSource:lezer CommonMark + GFM,frontmatter 抹空、行号不变):收集行内链接
// `[文字](目标)`、图片 `![alt](目标)` 与引用定义 `[id]: 目标` 的目标;代码块 / 行内代码里的不是链接。引用式链接 `[文字][id]` 本身
// 没有目标(VSCode 同:算在它的定义上);自动链接 `<https://…>` 是外链;HTML 的 `<img src>` / `<a href>` 不收(刻意差异:VSCode 也收)。
// BDD: src/__tests__/markdown-file-references/

import { isLinkDestination, type ParsedMarkdown } from './markdown-fragment';
import { decodeHtmlEntity, HTML_ENTITY_RE } from '@/lib/html-entity';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';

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

/** 链接文字 + 尖括号目标(可带标题),目标里允许转义(CommonMark link destination)。lezer 认不出其中有转义 `\<` `\>` 的,按文字兜底(源码模式 ⌘ 单击、查找文件引用同用)。 */
export const ANGLE_LINK = /!?\[(?:[^[\]\\]|\\.|\[[^[\]]*\])*\]\(\s*<((?:[^<>\n\\]|\\.)*)>(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g;

/**
 * ANGLE_LINK 从每个 `[` 起都可能扫到下一个未转义的 `]` / 文末才失败(`[` 个数 × 文本长度:4 万个 `\\[` 的一段 ≈ 4 秒,平方)。
 * 调用方累计这个工作量,超过上限的不再按文字兜底(当它没有这种链接)。
 */
export const ANGLE_LINK_MAX_WORK = 2e8;
export function angleLinkWork(text: string): number {
  let brackets = 0;
  for (let i = text.indexOf('['); i !== -1; i = text.indexOf('[', i + 1)) brackets += 1;
  return brackets * text.length;
}

/** 一行引用定义(可在引用块 `>` / 缩进之后):组 1 = 前缀,组 2 = 到目标为止,组 3 = 尖括号里的目标,组 4 = 不带尖括号的目标。 */
const REFERENCE_DEFINITION_LINE =
  /^((?:[ \t]*>)*[ \t]*)(\[(?!\^)(?!\s*\])(?:[^[\]\\]|\\.)+\]:[ \t]*(?:<((?:[^<>\n\\]|\\.)*)>|([^\s<]\S*)))(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$/;

export interface LeadingDefinition {
  /** 定义在段落文字里的起点(`[`)与到目标为止的终点(尖括号目标含 `>`)。 */
  readonly from: number;
  readonly to: number;
  /** 目标原文的起点与原文(未去转义;尖括号目标不含尖括号)。 */
  readonly destFrom: number;
  readonly raw: string;
}

/**
 * 段落开头连着的引用定义(CommonMark:段落开头可以连吃几条定义,定义不能打断段落)。目标尖括号里有转义 `\<` `\>`(路径补全的写法)
 * 时 lezer 认不出,连同其后的定义整段当成段落:按段落文字逐行兜底(源码模式 ⌘ 单击、查找文件引用同用)。脚注定义 `[^x]:` 不算。
 */
export function leadingDefinitions(body: string): LeadingDefinition[] {
  const out: LeadingDefinition[] = [];
  for (let at = 0; at <= body.length; ) {
    const nl = body.indexOf('\n', at);
    const end = nl < 0 ? body.length : nl;
    const m = REFERENCE_DEFINITION_LINE.exec(body.slice(at, end));
    if (!m) break;
    const from = at + m[1]!.length;
    const to = from + m[2]!.length;
    const raw = m[3] ?? m[4]!;
    out.push({ from, to, destFrom: to - raw.length - (m[3] !== undefined ? 1 : 0), raw });
    if (nl < 0) break;
    at = nl + 1;
  }
  return out;
}

/** 已解析源码里的文件链接(按文档顺序)。 */
export function linksOf(parsed: ParsedMarkdown): MarkdownLinkRef[] {
  const { text, tree, lineAt, lineStarts } = parsed;
  const out: { from: number; ref: MarkdownLinkRef }[] = [];
  const push = (from: number, to: number, href: string, kind: MarkdownLinkKind): void => {
    const line = lineAt(from);
    const lineStart = lineStarts[line - 1]!;
    const nextStart = lineStarts[line];
    const lineText = text.slice(lineStart, nextStart === undefined ? text.length : nextStart).trim();
    out.push({
      from,
      ref: {
        href,
        kind,
        line,
        column: from - lineStart + 1,
        endColumn: to - lineStart + 1,
        preview: lineText.length > PREVIEW_MAX ? `${sliceCodeUnits(lineText, PREVIEW_MAX)}…` : lineText, // 不切开代理对
      },
    });
  };
  const fallback: { from: number; to: number; definitions: boolean }[] = [];
  tree.iterate({
    enter: (node) => {
      if (INLINE_BLOCKS.has(node.name)) fallback.push({ from: node.from, to: node.to, definitions: DEFINITION_BLOCKS.has(node.name) });
      if (node.name !== 'URL') return true;
      const kind = KIND_OF[node.node.parent?.name ?? ''];
      if (kind === undefined) return false;
      // 链接文字里的裸链接(`[https://a.com](./b.md)`)是文字,不是引用
      if (kind !== 'definition' && !isLinkDestination(node.node, (i) => text.charAt(i))) return false;
      let from = node.from;
      let to = node.to;
      if (text.charCodeAt(from) === 60 /* < */ && text.charCodeAt(to - 1) === 62 /* > */) {
        from += 1;
        to -= 1;
      }
      const href = unescapeDestination(text.slice(from, to));
      if (href !== '') push(from, to, href, kind);
      return false;
    },
  });
  // 尖括号目标里有转义的 `\<` `\>`(路径补全的写法)lezer 认不出链接 / 定义,整段当文字:按段落 / 标题 / 表格单元格文字兜底
  //(同源码模式 ⌘ 单击)
  const seen = new Set(out.map((l) => l.from));
  let angleWork = 0;
  for (const para of fallback) {
    const body = text.slice(para.from, para.to);
    if (!body.includes('<') || !body.includes('\\')) continue;
    if ((angleWork += angleLinkWork(body)) > ANGLE_LINK_MAX_WORK) break;
    const add = (from: number, raw: string, kind: MarkdownLinkKind): void => {
      const href = unescapeDestination(raw);
      if (href === '' || seen.has(from) || inInlineCode(parsed, from)) return;
      seen.add(from);
      push(from, from + raw.length, href, kind);
    };
    if (para.definitions) for (const d of leadingDefinitions(body)) add(para.from + d.destFrom, d.raw, 'definition');
    const re = new RegExp(ANGLE_LINK.source, 'g');
    for (let m = re.exec(body); m !== null; m = re.exec(body)) {
      const bracket = m.index + (m[0].startsWith('!') ? 1 : 0);
      let slashes = 0;
      while (bracket - slashes > 0 && body[bracket - slashes - 1] === '\\') slashes += 1;
      if (slashes % 2 === 1) {
        re.lastIndex = m.index + 1;
        continue;
      }
      const lt = m[0].indexOf('<', m[0].indexOf('](') + 2);
      add(para.from + m.index + lt + 1, m[1]!, m[0].startsWith('!') ? 'image' : 'link');
    }
  }
  return out.sort((a, b) => a.from - b.from).map((l) => l.ref);
}

/** 含行内内容的块(兜底找链接);其中段落与 Setext 标题(lezer 把定义下一行的 `===` 认成标题)开头还可能是定义。 */
const INLINE_BLOCKS: ReadonlySet<string> = new Set([
  'Paragraph',
  'SetextHeading1',
  'SetextHeading2',
  'ATXHeading1',
  'ATXHeading2',
  'ATXHeading3',
  'ATXHeading4',
  'ATXHeading5',
  'ATXHeading6',
  'TableCell',
]);
const DEFINITION_BLOCKS: ReadonlySet<string> = new Set(['Paragraph', 'SetextHeading1', 'SetextHeading2']);

/** pos 在行内代码里(兜底匹配的起点在代码里不算链接)。 */
function inInlineCode(parsed: ParsedMarkdown, pos: number): boolean {
  for (let node: ReturnType<ParsedMarkdown['tree']['resolveInner']> | null = parsed.tree.resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === 'InlineCode') return true;
  }
  return false;
}
