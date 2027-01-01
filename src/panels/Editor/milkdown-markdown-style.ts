// Milkdown 编辑模式的 Markdown 序列化风格(BDD: src/__tests__/editor-milkdown-roundtrip-style/)。
//
// 上游 remark-stringify 默认风格(`*` 列表、`***` 分隔线、setext 转 ATX、缩进代码转围栏、表格补空格对齐、`<br />` 空行占位)
// 与常见写法(Prettier markdown)不同:在编辑模式里改一处,保存时整篇被改写。这里:
//  - 未改动的块原样写回(见 milkdown-source-blocks);这里定的是被改动 / 新建的块的写法。
//  - 风格跟随原文件:挂载时解析初始内容(Milkdown 自己的 remark 解析,随首次解析一起跑,不另解析)取第一个无序列表符号、
//    有序列表分隔符与是否递增编号(`1. 1. 1.`)、分隔线写法、一二级标题是 setext 还是 ATX、代码块是围栏还是缩进、硬换行是
//    `\` 还是行尾两空格、与地址同文的链接是 `<url>` 还是裸写;表格是否对齐按首个表格的表头行与分隔行是否等宽。原文件没有的
//    结构按 Prettier 默认(`-`、`---`、ATX、``` 围栏);与地址同文的链接裸写(同在纯文本里打的网址,裸写会变义时写 `<url>`)。强调 / 加粗的符号由 Milkdown 按节点保留。被改动的块若有原文对应块,
//    再按该块自己的写法覆盖(milkdown-source-blocks)。
//  - 不写 `<br />` 空行占位:去掉 commonmark 预设的 remarkPreserveEmptyLine(连按两次回车留下的空段落序列化时丢弃);
//    手写的 `<br />` 作为 HTML 原样保留。
//  - 表格单元格文字里的换行写成空格(一格只能在一行里,见 withSingleLineCells)。
//  - 少转义:`2 * 3`(两侧空白的 `*`)与 `snake_case`(词内 `_`)不会被解析成强调,文中 `[x]`(后面不是 `(` / `[` / `:`)
//    不会成为链接,都不加反斜杠。
// 引用式链接定义无法保留(Milkdown 解析时把 `[text][ref]` 内联、删掉 `[ref]: …`;schema 没有对应节点),
// 这类文档由 isMilkdownUnsafe 锁在源码模式(见 milkdown-roundtrip-safety)。

import type { Crepe } from '@milkdown/crepe';
import { remarkStringifyOptionsCtx } from '@milkdown/kit/core';
import { inlineCodeSchema, remarkPreserveEmptyLinePlugin } from '@milkdown/kit/preset/commonmark';
import { remarkGFMPlugin } from '@milkdown/kit/preset/gfm';
import { $remark } from '@milkdown/kit/utils';
import { gfmLiteralLinkAt, type ParseMarkdown } from './milkdown-autolink-follow';
import { escapeUnescaped, unescapeTablePipes } from './milkdown-math';

/** remark-stringify(mdast-util-to-markdown)的风格选项里本模块会设的部分。 */
export interface MarkdownStyle {
  bullet: '-' | '*' | '+';
  bulletOrdered: '.' | ')';
  rule: '-' | '*' | '_';
  ruleRepetition: number;
  ruleSpaces: boolean;
  setext: boolean;
  fences: boolean;
  fence: '`' | '~';
  /** 有序列表编号递增(`1. 2. 3.`);false = 都写首项编号(`1. 1. 1.`)。 */
  incrementListMarker: boolean;
  /** 硬换行写法(Continuo 自有设置,break 处理器读):`\` + 换行 / 行尾两空格。 */
  continuoHardBreak: 'backslash' | 'spaces';
  /** 链接文字与地址相同的链接(Continuo 自有设置):`<https://a.b>` / 裸写 `https://a.b`(GFM 自动链接文字)。 */
  continuoAutolink: 'angle' | 'literal';
}

/** 原文件没有对应结构时的风格(Prettier markdown 默认)。 */
export const DEFAULT_MARKDOWN_STYLE: Readonly<MarkdownStyle> = {
  bullet: '-',
  bulletOrdered: '.',
  rule: '-',
  ruleRepetition: 3,
  ruleSpaces: false,
  setext: false,
  fences: true,
  fence: '`',
  incrementListMarker: true,
  continuoHardBreak: 'backslash',
  continuoAutolink: 'literal',
};

interface MdNode {
  readonly type: string;
  readonly ordered?: boolean | null;
  readonly depth?: number;
  readonly url?: string;
  readonly title?: string | null;
  readonly value?: string;
  readonly position?: { readonly start: { readonly offset?: number }; readonly end: { readonly offset?: number } };
  readonly children?: readonly MdNode[];
  readonly data?: { readonly continuoMath?: unknown; readonly isInline?: unknown };
}

/** 链接文字与地址相同(`<url>` / 裸写的 GFM 自动链接文字,含 `www.` 与邮箱)。 */
function isAutolinkShaped(node: MdNode): boolean {
  const kids = node.children;
  if (node.title || kids?.length !== 1 || kids[0]!.type !== 'text') return false;
  const text = kids[0]!.value ?? '';
  return node.url === text || node.url === `mailto:${text}` || (text.startsWith('www.') && node.url === `http://${text}`);
}

/**
 * 按 mdast(带位置)与源码推断风格:各取文档顺序里第一个对应结构。只含遇到过的结构对应的项
 *(供被改动的块按其原文覆盖全文风格,见 milkdown-source-blocks)。
 */
export function inferMarkdownStyleParts(tree: MdNode, source: string): Partial<MarkdownStyle> {
  const style: Partial<MarkdownStyle> = {};
  const seen = new Set<string>();
  const walk = (node: MdNode): void => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      if (node.type === 'list' && !node.ordered && !seen.has('bullet')) {
        const ch = source.charAt(start);
        if (ch === '-' || ch === '*' || ch === '+') style.bullet = ch;
        seen.add('bullet');
      } else if (node.type === 'list' && node.ordered && !seen.has('ordered')) {
        const m = /^\d{1,9}([.)])/.exec(source.slice(start, start + 11));
        if (m) style.bulletOrdered = m[1] as '.' | ')';
        seen.add('ordered');
        // 编号:前两项编号相同 → 不递增(`1. 1. 1.`)
        const second = node.children?.[1]?.position?.start.offset;
        if (second !== undefined) {
          const a = /^\d{1,9}/.exec(source.slice(start, start + 9))?.[0];
          const b = /^\d{1,9}/.exec(source.slice(second, second + 9))?.[0];
          if (a !== undefined && b !== undefined) style.incrementListMarker = Number(a) !== Number(b);
        }
      } else if (node.type === 'thematicBreak' && !seen.has('rule')) {
        const text = source.slice(start, end).trim();
        const ch = text.charAt(0);
        if (ch === '-' || ch === '*' || ch === '_') {
          style.rule = ch;
          style.ruleRepetition = Math.max(3, text.split(ch).length - 1);
          style.ruleSpaces = /[ \t]/.test(text);
        }
        seen.add('rule');
      } else if (node.type === 'heading' && (node.depth ?? 3) <= 2 && !seen.has('heading')) {
        style.setext = source.charAt(start) !== '#';
        seen.add('heading');
      } else if (node.type === 'code' && !seen.has('code') && node.data?.continuoMath === undefined) {
        // `$$` 公式块解析成 language=LaTeX 的 code 节点(见 milkdown-math),不是代码块风格的依据
        const ch = source.charAt(start);
        style.fences = ch === '`' || ch === '~';
        if (ch === '`' || ch === '~') style.fence = ch;
        seen.add('code');
      } else if (node.type === 'break' && node.data?.isInline !== true && !seen.has('break')) {
        style.continuoHardBreak = source.charAt(start) === '\\' ? 'backslash' : 'spaces';
        seen.add('break');
      } else if (node.type === 'link' && !seen.has('autolink') && isAutolinkShaped(node)) {
        const ch = source.charAt(start);
        // `[url](url)` 是普通链接写法,不作依据
        if (ch !== '[') {
          style.continuoAutolink = ch === '<' ? 'angle' : 'literal';
          seen.add('autolink');
        }
      }
    }
    if (node.children) for (const child of node.children) walk(child);
  };
  walk(tree);
  return style;
}

/** 按 mdast(带位置)与源码推断全文风格(原文件没有的结构取默认)。 */
export function inferMarkdownStyle(tree: MdNode, source: string): MarkdownStyle {
  return { ...DEFAULT_MARKDOWN_STYLE, ...inferMarkdownStyleParts(tree, source) };
}

/**
 * 表格是否按列对齐(补空格):看源码里第一个 GFM 表格的各行是否等宽(Prettier 对齐的表格各行等宽,手写的通常不等)。
 * 没有表格 → 对齐(Prettier 默认)。挂载前按初始内容判定(gfm 的表格序列化选项在解析器建立时定死)。
 */
export function inferTablePipeAlign(source: string): boolean {
  if (!source.includes('|')) return true;
  const lines = source.split(/\r\n|\n|\r/);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line.includes('-') || !line.includes('|')) continue;
    if (!/^ {0,3}\|?(?:[ \t]*:?-+:?[ \t]*\|)+(?:[ \t]*:?-+:?[ \t]*)?$/.test(line)) continue;
    const header = lines[i - 1]!;
    if (!header.includes('|')) continue;
    const width = header.trimEnd().length;
    for (let j = i; j < lines.length && lines[j]!.includes('|'); j += 1) {
      if (lines[j]!.trimEnd().length !== width) return false;
    }
    return true;
  }
  return true;
}

// 两侧都是空白的 `*`(不在本段文字开头:行首 `* ` 是列表)不会成为强调分隔符;两侧都是字母 / 数字的 `_` 也不会。
const NEEDLESS_STAR_ESCAPE = /(\S[ \t]+)\\\*(?=[ \t])/g;
const NEEDLESS_UNDERSCORE_ESCAPE = /(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu;
// 文中 `\[x]`:不在文字开头(段首 `[x]` 可能是任务框)、前面不是 `\` / `[` / `!`、括号里没有 `[` `]` `\` 换行且不以 `^`
// 开头(脚注引用)、后面不是 `(` / `[` / `:`(链接 / 引用 / 定义)—— 去掉转义仍是文字(引用式定义的文档锁在源码模式)。
const NEEDLESS_BRACKET_ESCAPE = /(?<=[^\\[!])\\\[(?!\^)([^[\]\\\n]*)\](?![([:])/g;

/**
 * 去掉 mdast-util-to-markdown 在纯文字里加的、不会改变解析结果的转义。`after` = 这段文字之后紧挨的输出字符
 *(文字以 `]` 结尾时据此判断后面是不是 `(` / `[` / `:`)。
 */
export function dropNeedlessEscapes(markdown: string, after = ''): string {
  if (!markdown.includes('\\')) return markdown;
  const out = markdown.replace(NEEDLESS_STAR_ESCAPE, '$1*').replace(NEEDLESS_UNDERSCORE_ESCAPE, '_');
  if (!out.includes('\\[')) return out;
  return out.replace(NEEDLESS_BRACKET_ESCAPE, (m, inner: string, offset: number, all: string) =>
    offset + m.length === all.length && /^[([:]/.test(after) ? m : `[${inner}]`,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// 硬换行 / 裸链接

interface MdParent {
  type: string;
  children?: MdParent[];
}

interface Unsafe {
  readonly character: string;
  readonly inConstruct?: string | readonly string[];
  readonly notInConstruct?: string | readonly string[];
}
interface StringifyState {
  readonly unsafe: readonly Unsafe[];
  readonly stack: readonly string[];
  readonly options: Record<string, unknown>;
}

function listInScope(stack: readonly string[], list: string | readonly string[] | undefined, none: boolean): boolean {
  const items = typeof list === 'string' ? [list] : list;
  if (!items || items.length === 0) return none;
  return items.some((c) => stack.includes(c));
}

/**
 * mdast-util-to-markdown 的 hardBreak 处理器(不能换行的结构 —— setext 标题、表格 —— 里写空格),换行写法按 continuoHardBreak
 *(前面是空白时一律写 `\`)。
 */
function hardBreak(node: unknown, parent: unknown, state: StringifyState, info: { readonly before: string }): string {
  // 紧挨着段落里独占成块的 HTML(之间写空行,见 htmlMarkdown):段末的 `\` 是字面反斜杠,写不出 —— 不写(同段末硬换行)
  const kids = (parent as MdParent | undefined)?.type === 'paragraph' ? (parent as MdParent).children : undefined;
  const next = kids?.[kids.indexOf(node as MdParent) + 1] as MdLink | undefined;
  if (next?.type === 'html' && htmlBlockInParagraph(next.value ?? '', kids!.indexOf(next))) return '';
  for (const pattern of state.unsafe) {
    if (
      pattern.character === '\n' &&
      listInScope(state.stack, pattern.inConstruct, true) &&
      !listInScope(state.stack, pattern.notInConstruct, false)
    ) {
      return /[ \t]/.test(info.before) ? '' : ' ';
    }
  }
  // 前面已是空白(`a \` 的写法)或在行首(段首 / 紧跟软换行)时不能写行尾两空格:行尾空白整个算进硬换行,那个空白随之丢失;
  // 行首只有两个空格的一行是空行,把段落拆开
  return state.options.continuoHardBreak === 'spaces' && !/(?:^|[ \t\r\n])$/.test(info.before) ? '  \n' : '\\\n';
}

// 裸写的形状(保守:不含 `&` `*` `_`(域名)`'` 括号 `|` 反引号等;非 ASCII 字符(全角标点、中文)可以有)。是否解析回同一链接
// 另由 GFM 解析器判定(gfmLiteralLinkAt,与编辑跟随同一认定)
const BARE_URL =
  /^(?:https?:\/\/|www\.)[A-Za-z0-9\-\u0080-\u{10FFFF}]+(?:\.[A-Za-z0-9\-\u0080-\u{10FFFF}]+)+(?::\d+)?(?:[/?#][A-Za-z0-9\-._%/?#=+:@,;!$\u0080-\u{10FFFF}]*)?$/u;
const BARE_EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

interface MdLink extends MdParent {
  url?: string;
  title?: string | null;
  value?: string;
}

/**
 * 链接能否裸写:与地址同文、地址形状保守,前面是段首 / 空白 / 换行、后面是段尾 / 换行 / 空白(之间可有句末标点),且连同后面紧跟的
 * 文字按 GFM 解析回来恰好是这个链接(gfmLiteralLinkAt)。返回裸写的文字与它是否紧跟在换行之后(`afterEol`)。
 */
function bareLinkText(
  link: MdLink,
  prev: MdLink | undefined,
  next: MdLink | undefined,
  nextNext: MdLink | undefined,
  parse: ParseMarkdown,
): { readonly text: string; readonly afterEol: boolean } | null {
  if (!isAutolinkShaped(link as MdNode)) return null;
  const text = (link.children![0] as MdLink).value ?? '';
  const ok = BARE_EMAIL.test(text) ? link.url === `mailto:${text}` : BARE_URL.test(text);
  if (!ok) return null;
  const isBreak = (n: MdLink | undefined): boolean => n === undefined || n.type === 'break';
  const prevText = prev?.type === 'text' ? (prev.value ?? '') : null;
  const afterEol = prev?.type === 'break' || (prevText !== null && /\n$/.test(prevText));
  if (prev !== undefined && !afterEol && !(prevText !== null && /[ \t]$/.test(prevText))) return null;
  // 后面紧跟的文字(到空白为止,GFM 连着看):只允许句末标点
  let tail = '';
  if (!isBreak(next)) {
    if (next!.type !== 'text') return null;
    const v = next!.value ?? '';
    const ws = v.search(/\s/u);
    if (ws < 0 && !isBreak(nextNext)) return null;
    tail = ws < 0 ? v : v.slice(0, ws);
    if (!/^[.,:!?]*$/.test(tail)) return null;
  }
  const parsed = gfmLiteralLinkAt(parse, null, text + tail);
  return parsed && parsed.length === text.length && parsed.href === link.url ? { text, afterEol } : null;
}

/**
 * 原文件的自动链接是裸写的:能裸写的链接换成原样输出的 html 节点(mdast 树本次序列化专用,可就地改)。
 * 紧跟换行(软换行 / 硬换行)时把换行并进 html 节点 —— mdast-util-to-markdown 会把「换行 + 行内 html」的换行改成空格
 *(防止被当成 html 块),只在段落里这样做(标题 / 表格单元格里不能换行)。
 */
function writeBareLinks(node: MdParent, hardBreak: string, parse: ParseMarkdown): void {
  const kids = node.children;
  if (!kids) return;
  for (let i = 0; i < kids.length; i += 1) {
    const child = kids[i]!;
    const bare = child.type === 'link' ? bareLinkText(child, kids[i - 1], kids[i + 1], kids[i + 2], parse) : null;
    if (bare === null) {
      writeBareLinks(child, hardBreak, parse);
      continue;
    }
    if (!bare.afterEol) {
      kids[i] = { type: 'html', value: bare.text } as MdLink;
      continue;
    }
    if (node.type !== 'paragraph') continue;
    const prev = kids[i - 1] as MdLink;
    let eol: string;
    if (prev.type === 'break') {
      // 硬换行前的文字以空白结尾:行尾两空格的写法会吞掉那个空白,写 `\`(同 hardBreak 处理器)
      const before = kids[i - 2] as MdLink | undefined;
      eol = before?.type === 'text' && /[ \t]$/.test(before.value ?? '') ? '\\\n' : hardBreak;
      kids.splice(i - 1, 1);
      i -= 1;
    } else {
      eol = '\n';
      prev.value = prev.value!.slice(0, -1);
      if (prev.value === '') {
        kids.splice(i - 1, 1);
        i -= 1;
      }
    }
    kids[i] = { type: 'html', value: eol + bare.text } as MdLink;
  }
}

// CommonMark 自动链接(`<…>`)的合法形状:邮箱(域名各段首尾不能是 `-`)/ 协议 2–32 字符的 URI
const CM_EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const CM_URI = /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>\p{Cc}]*$/u;

/**
 * 文字与地址同文、remark 会写成 `<…>` 的链接,`<…>` 却不是合法的 CommonMark 自动链接(GFM 认的邮箱 `a@example.-o`,域名段以 `-`
 * 开头)→ 重新打开成了带尖括号的文字。这类链接改写成 `[文字](地址)`:链接文字前垫一个空文字节点,remark 就不按自动链接写
 *(mdast-util-to-markdown formatLinkAsAutolink 要求恰好一个文字子节点),输出不变多余字符。就地改树。
 */
function guardAngleLinks(node: MdLink, inCell = false): void {
  const cell = inCell || node.type === 'tableCell';
  for (const child of node.children ?? []) guardAngleLinks(child as MdLink, cell);
  if (node.type !== 'link' || node.title || node.children?.length !== 1 || node.children[0]!.type !== 'text') return;
  const text = (node.children[0] as MdLink).value ?? '';
  const url = node.url ?? '';
  if (url !== text && url !== `mailto:${text}`) return;
  const valid = url === `mailto:${text}` ? CM_EMAIL.test(text) : CM_URI.test(url);
  // 表格单元格里地址含 `|`(如格内紧跟自动链接打 `|`,链接随文字延伸):`<…|…>` 里的竖线没法转义,原样写出把表格行拆开 →
  // 同样写成 `[文字](地址)`(文字与地址里的 `|` 照常写成 `\|`;第七十四轮审计 A1)
  if (!valid || (cell && url.includes('|'))) node.children = [{ type: 'text', value: '' } as MdLink, ...node.children];
}

// 行内代码里的换行:remark 把「换行 + 可能被当成块开头的字符」换成空格(渲染相同,但解析回来内容变了)。
// continuoInlineCodeEol = 'keep'(试解析校验的候选写法,见 milkdown-source-blocks)时先换成私用区占位符、写完再换回。
const EOL_MARKS: Readonly<Record<string, string>> = { '\r\n': '\uE000', '\n': '\uE001', '\r': '\uE002' };
const EOL_BACK: Readonly<Record<string, string>> = { '\uE000': '\r\n', '\uE001': '\n', '\uE002': '\r' };
const EOL_MARK_RE = /[\uE000-\uE002]/;

function hasEolMark(node: MdLink): boolean {
  return (typeof node.value === 'string' && EOL_MARK_RE.test(node.value)) || (node.children ?? []).some((c) => hasEolMark(c as MdLink));
}

/** 把行内代码里的换行换成占位符(就地改)。 */
function markInlineCodeEols(node: MdLink): void {
  if (node.type === 'inlineCode' && node.value) node.value = node.value.replace(/\r\n|\n|\r/g, (m) => EOL_MARKS[m]!);
  for (const child of node.children ?? []) markInlineCodeEols(child as MdLink);
}

const MARK_NODES = new Set(['strong', 'emphasis', 'delete', 'link']);

/**
 * 标记节点首 / 尾文字子节点的首尾空白移到节点外(原节点不动):返回 [前移出的空白, 新节点, 后移出的空白]。空白按 CommonMark
 * 「Unicode 空白」—— micromark 认定的是 `\s`(micromark-util-character unicodeWhitespace;全角空格、不换行空格、制表符都算),
 * 紧挨着的 `**` / `*` / `~~` 不能收尾 / 开头(左右 flanking 规则),`**ab　**` 读回不是加粗。上游 @milkdown/transformer
 * moveSpaces 只移半角空格。比较侧(milkdown-source-blocks unmarkSpaces)同样按 `\s` 放过空白上的标记。
 */
function moveOutSpaces(node: MdParent): [string, MdParent, string] {
  const kids = [...(node.children ?? [])] as Array<MdParent & { value?: string }>;
  // 首 / 尾文字整个是空白(或已空)时接着移下一个:上游 moveSpaces 移走空白后留下空文字节点,且内层标记移出的空白与本层的
  // 空白是相邻的几个文字节点(`*x [b ](url) *` 是 `x `、链接、` `、``)
  const cut = (from: number, step: 1 | -1, re: RegExp): string => {
    let out = '';
    for (let i = from; i >= 0 && i < kids.length; i += step) {
      const k = kids[i]!;
      if (k.type === 'text' && !k.value) continue;
      const m = k.type === 'text' ? re.exec(k.value ?? '') : null;
      if (!m) break;
      const rest = k.value!.replace(re, '');
      kids[i] = { ...k, value: rest };
      out = step < 0 ? m[0] + out : out + m[0];
      if (rest) break;
    }
    return out;
  };
  const lead = cut(0, 1, /^\s+/);
  const trail = cut(kids.length - 1, -1, /\s+$/);
  return [lead, { ...node, children: kids }, trail];
}

/**
 * 加粗 / 斜体 / 删除线 / 链接在只能独占成块的 HTML(blockOnlyHtml)处断开,HTML 移到标记外(嵌套的逐层移出):`**<div>…</div>**`
 * 读回是几个行内 HTML 与文字,块写不出;写在标记外由 htmlMarkdown 前后空行成块(比较侧 milkdown-source-blocks inlineKids 同样
 * 不计这种 HTML 上的标记)。
 */
function splitAtBlockHtml(node: MdParent): MdParent[] {
  if (!MARK_NODES.has(node.type) || !node.children) return [node];
  const out: MdParent[] = [];
  let seg: MdParent[] = [];
  const flush = (): void => {
    if (seg.length > 0) out.push({ ...node, children: seg });
    seg = [];
  };
  for (const part of node.children.flatMap(splitAtBlockHtml)) {
    if (part.type !== 'html' || !blockOnlyHtml((part as MdLink).value ?? '')) seg.push(part);
    else {
      flush();
      out.push(part);
    }
  }
  flush();
  return out;
}

/**
 * 去掉空段落(连按两次回车留下的空行;其余容器里的空段落同理);段落里的标记在只能成块的 HTML 处断开(见 splitAtBlockHtml);
 * 加粗 / 斜体 / 删除线 / 链接首尾的空白移到标记外(见 moveOutSpaces),没有文字的(只标在空白上的)去掉标记、空白保留(否则写成
 * 字面 `****` / `~~~~`、看不见的 `[](url)`)。原树不动,返回新树。
 */
function withoutEmptyParagraphs(node: MdParent): MdParent {
  if (!node.children) return node;
  const children: MdParent[] = [];
  const text = (value: string): void => {
    if (value) children.push({ type: 'text', value } as MdParent);
  };
  for (const c of node.children) {
    if (c.type === 'paragraph' && (c.children?.length ?? 0) === 0) continue;
    const parts = node.type === 'paragraph' ? splitAtBlockHtml(withoutEmptyParagraphs(c)) : [withoutEmptyParagraphs(c)];
    for (const k of parts) {
      if (!MARK_NODES.has(k.type)) {
        children.push(k);
        continue;
      }
      const [lead, inner, trail] = moveOutSpaces(k);
      text(lead);
      if (!(inner.children ?? []).every((x) => x.type === 'text' && !(x as { value?: string }).value)) children.push(inner);
      text(trail);
    }
  }
  return { ...node, children };
}

/** 按值写出的行内节点(文字、行内代码、公式、行内 HTML):格内的换行原样写出会拆断表格行。 */
const CELL_VALUE_NODES = new Set(['text', 'inlineCode', 'inlineMath', 'html']);

/**
 * 表格单元格与标题里文字 / 行内代码 / 公式 / 行内 HTML 的换行换成空格(原树不动,有改动才返回新树;第七十二轮审计 B1、第七十三轮 A1)。
 * GFM 的一格只能在一行里:换行原样写出会把表格行拆断,重新打开后行列错位(此前只处理文字,格内跨行的公式 / 行内 HTML 让整张表
 * 写不出来)。格内粘贴已压成一行(milkdown-table-editing),这里兜底其余来源。公式的原文随之不用(按新值写)。标题同理(ATX 标题
 * 只有一行;一二级标题含换行时 remark 改写成 setext,末尾的换行把下划线隔开,标题丢失;第九十六轮审计 B 组)。
 */
export function withSingleLineCells(node: MdParent, inCell = false): MdParent {
  const leaf = node as MdParent & { value?: unknown; data?: Record<string, unknown> };
  if (inCell && CELL_VALUE_NODES.has(node.type) && typeof leaf.value === 'string' && /[\r\n]/.test(leaf.value)) {
    const value = leaf.value.replace(/[ \t]*(?:\r\n|\r|\n)[ \t]*/g, ' ');
    const out = { ...leaf, value };
    if (leaf.data?.continuoRaw !== undefined) out.data = { ...leaf.data, continuoRaw: null };
    return out as MdParent;
  }
  if (!node.children) return node;
  const cell = inCell || node.type === 'tableCell' || node.type === 'heading';
  const children = node.children.map((c) => withSingleLineCells(c, cell));
  return children.every((c, i) => c === node.children![i]) ? node : { ...node, children };
}

/** 表格单元格里行内 HTML 的 `\|` → `|`(GFM 格内竖线的转义,同公式 / 行内代码,见 unescapeTablePipes)。就地改。 */
function unescapeCellHtml(node: MdParent, inCell = false): void {
  const leaf = node as MdParent & { value?: unknown };
  if (inCell && node.type === 'html' && typeof leaf.value === 'string') leaf.value = unescapeTablePipes(leaf.value);
  const cell = inCell || node.type === 'tableCell';
  for (const child of node.children ?? []) unescapeCellHtml(child, cell);
}

type TextHandler = (node: unknown, parent: unknown, state: unknown, info: { readonly after?: string; readonly before?: string }) => string;

/** remark 插件:首次解析(挂载时的初始内容)时按原文推断风格写进 stringify 设置;序列化前丢弃空段落。 */
/** 本插件用到的 unified 处理器部分(unified 非直接依赖)。 */
interface ProcessorLike {
  data(key: 'settings'): Record<string, unknown> | undefined;
  data(key: 'settings', value: Record<string, unknown>): void;
  compiler?: (tree: MdParent, file: unknown) => string;
  parse(markdown: string): unknown;
}

const markdownStylePlugin = $remark('continuoMarkdownStyle', () => function continuoMarkdownStyle(this: unknown) {
  const self = this as ProcessorLike;
  // remark-stringify 每次序列化时读 data('settings')(低于 remarkStringifyOptions 里的项,故风格只放这里)
  let settings = self.data('settings');
  if (!settings) {
    settings = {};
    self.data('settings', settings);
  }
  Object.assign(settings, DEFAULT_MARKDOWN_STYLE);
  const compile = self.compiler;
  if (compile) {
    self.compiler = (tree, file) => {
      const clean = withSingleLineCells(withoutEmptyParagraphs(tree));      if (settings!.continuoAutolink === 'literal') {
        writeBareLinks(clean, settings!.continuoHardBreak === 'spaces' ? '  \n' : '\\\n', (markdown) => self.parse(markdown));
      }
      guardAngleLinks(clean as MdLink);
      fenceSwallowedCode(clean as MdLink, settings!, settings!.continuoFenceFirst === true);
      // 占位符只出现在行内代码里(代码内容原样输出,不转义)
      if (settings!.continuoInlineCodeEol === 'keep' && !hasEolMark(clean)) {
        markInlineCodeEols(clean);
        return compile(clean, file).replace(/[\uE000-\uE002]/g, (m) => EOL_BACK[m]!);
      }
      return compile(clean, file);
    };
  }
  let inferred = false;
  return (tree: MdNode, file: { value?: unknown }) => {
    unescapeCellHtml(tree as unknown as MdParent);
    if (inferred) return; // 之后的解析(粘贴片段、外部内容同步)不改风格
    inferred = true;
    if (typeof file.value === 'string') Object.assign(settings!, inferMarkdownStyle(tree, file.value));
  };
});

// CommonMark 4.6 HTML 块开始条件 1–6(不看本行其余内容即成块;7 要求整行只有一个标签,后面接了文字就不成块)
const HTML_BLOCK_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|' +
  'fieldset|figcaption|figure|footer|form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|link|' +
  'main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|' +
  'title|tr|track|ul';
const HTML_BLOCK_START = new RegExp(
  `^ {0,3}(?:<(?:script|pre|style|textarea)(?:[ \\t>]|$)|<!--|<\\?|<![A-Za-z]|<!\\[CDATA\\[|</?(?:${HTML_BLOCK_TAGS})(?:[ \\t>]|/>|$))`,
  'i',
);

/** 段首的 HTML 写出来是 HTML 块(开始条件 1–6):同一行(类型 6 是直到空行)接着写的内容会并进这段原始 HTML。 */
export function startsHtmlBlock(value: string): boolean {
  return HTML_BLOCK_START.test(value);
}

// 单个行内 HTML(CommonMark 6.6:开 / 闭标签、注释、处理指令、声明、CDATA):写在行中间读回仍是这一个节点
const INLINE_HTML =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>|<!--(?:(?!-->)[\s\S])*-->|<\?(?:(?!\?>)[\s\S])*\?>|<![A-Za-z][^>]*>|<!\[CDATA\[(?:(?!\]\]>)[\s\S])*\]\]>)$/;

/**
 * 段落里第 `index` 个行内节点的 HTML 写出来须独占成块:段首 —— 开始条件 1–6 的 HTML 块(后面接着写的内容会并进它);段中 —— 原是
 * HTML 块的内容(块首形状、又不是单个行内 HTML,如 Delete 把 HTML 块并到上一段末尾):写在行中间会读成几个行内 HTML 与文字。
 */
export function htmlBlockInParagraph(value: string, index: number): boolean {
  return index === 0 ? startsHtmlBlock(value) : blockOnlyHtml(value);
}

/** 只能独占成块的 HTML:块首形状、又不是单个行内 HTML(写在行中间 / 标记里读回是几个行内 HTML 与文字)。 */
export function blockOnlyHtml(value: string): boolean {
  return startsHtmlBlock(value) && !INLINE_HTML.test(value);
}

/**
 * 行内 / 块级 HTML 原样写出;表格单元格里未转义的 `|` 写成 `\|`(否则把表格行拆开;解析时 unescapeCellHtml 去掉)。
 * 段落里须独占成块的 HTML(htmlBlockInParagraph)前后还有行内内容 → 之间写空行(CommonMark 4.6:类型 6 持续到空行,否则后面的字
 * 并进原始 HTML;前面的字使它不在行首,不成块)。
 */
function htmlMarkdown(node: unknown, parent: unknown, state: unknown): string {
  const value = String((node as { value?: unknown }).value ?? '');
  if ((state as { stack?: readonly string[] }).stack?.includes('tableCell') === true) return escapeUnescaped(value, '|');
  const kids = (parent as MdParent | undefined)?.type === 'paragraph' ? (parent as MdParent).children : undefined;
  const at = kids?.indexOf(node as MdParent) ?? -1;
  if (!kids || kids.length < 2 || at < 0 || !htmlBlockInParagraph(value, at)) return value;
  // 前面只有硬换行(不写,见 hardBreak):已在段首
  const lead = kids.slice(0, at).some((k) => k.type !== 'break');
  return `${lead ? '\n\n' : ''}${value}${at < kids.length - 1 ? '\n\n' : ''}`;
}

interface FlowNode {
  readonly type: string;
  readonly children?: readonly FlowNode[];
  readonly ordered?: boolean | null;
  readonly start?: number | null;
  readonly spread?: boolean | null;
  readonly value?: string;
  readonly lang?: string | null;
}

/** 代码块会写成缩进代码块(与 mdast-util-to-markdown formatCodeAsIndented 同口径)。 */
export function writesIndentedCode(value: string, lang: string | null | undefined, options: Record<string, unknown>): boolean {
  return options.fences === false && !lang && /[^ \r\n]/.test(value) && !/^[\t ]*(?:[\r\n]|$)|(?:^|[\r\n])[\t ]*$/.test(value);
}

/**
 * 紧跟在列表 / 脚注定义 / 缩进代码块之后(之间空行)的缩进代码块会并进前者(CommonMark 4.4 / 5.2:缩进足够的行是列表项、脚注定义
 * 的延续;两个缩进代码块之间的空行是代码内容)。mdast-util-to-markdown 对前两种写 `<!---->` 隔开(读回多出一个 HTML 块),对脚注
 * 定义直接拼接。这样的代码块改写成围栏(原样输出的 html 节点,mdast 树本次序列化专用,可就地改;读回同一代码块)。`first`:容器的
 * 第一块前面也是这样的块(整段走 remark 的块紧跟在原样写出的列表 / 缩进代码块之后,见 milkdown-source-blocks)。
 */
function fenceSwallowedCode(node: MdLink, options: Record<string, unknown>, first: boolean): void {
  const kids = node.children;
  if (!kids) return;
  const indented = (n: MdLink | undefined): boolean =>
    n?.type === 'code' && writesIndentedCode(n.value ?? '', (n as FlowNode).lang, options);
  for (let i = 0; i < kids.length; i += 1) {
    const prev = i > 0 ? kids[i - 1] : undefined;
    const code = kids[i] as MdLink;
    const swallows = i === 0 ? first : prev!.type === 'list' || prev!.type === 'footnoteDefinition' || indented(prev);
    if (swallows && indented(code)) {
      const ch = options.fence === '~' ? '~' : '`';
      // 不展开成实参:十几万个反引号串会栈溢出
      const longest = (code.value!.match(ch === '`' ? /`+/g : /~+/g) ?? []).reduce((max, s) => Math.max(max, s.length), 0);
      const fence = ch.repeat(Math.max(3, longest + 1));
      kids[i] = { type: 'html', value: `${fence}\n${code.value!}\n${fence}` } as MdLink;
    } else fenceSwallowedCode(code, options, false);
  }
}

/** 写在段落(或可被懒续行的块)紧下一行时能打断段落、不被读成其延续的块(CommonMark 4.8 / 5.2 / 5.3)。 */
function interruptsParagraph(node: FlowNode, options: Record<string, unknown>): boolean {
  switch (node.type) {
    case 'heading': // ATX;setext 由默认 join 写空行
    case 'blockquote':
    case 'math':
    case 'table':
      return true;
    case 'thematicBreak':
      return options.rule !== '-'; // `---` 成 setext 下划线
    case 'code':
      return !writesIndentedCode(node.value ?? '', node.lang, options); // 缩进代码块不能打断段落
    case 'list': {
      // 空的首项不能打断段落(裸 `-` 成 setext 下划线);有序列表须从 1 起(CommonMark 5.3)
      const first = node.children?.[0];
      return !!first && (first.children?.length ?? 0) > 0 && (!node.ordered || (node.start ?? 1) === 1);
    }
    default:
      return false;
  }
}

/**
 * 紧凑列表项里相邻两块之间写空行的情形(remark 默认只用单换行连接):后块首行会被读成前块的延续(段落 / 引用 / 子列表的懒续行、
 * setext 下划线、表格行、HTML 块续行 —— 段首或段末是独占成块的 HTML)、两个引用并成一个。写了空行这一项就是松散的(Markdown 写不出
 * 「紧凑且含两段」的项),其余照默认。
 */
function joinTightItem(left: FlowNode, right: FlowNode, parent: FlowNode, state: unknown): number | undefined {
  if (parent.type !== 'listItem' || parent.spread === true) return undefined;
  if (left.type === 'table' || (left.type === 'blockquote' && right.type === 'blockquote')) return 1;
  if (left.type === 'paragraph') {
    const kids = left.children ?? [];
    const last = kids[kids.length - 1];
    if (kids[0]?.type === 'html' && startsHtmlBlock(kids[0].value ?? '')) return 1;
    if (last?.type === 'html' && htmlBlockInParagraph(last.value ?? '', kids.length - 1)) return 1;
  }
  const lazy = left.type === 'paragraph' || left.type === 'blockquote' || left.type === 'list';
  const options = (state as { options?: Record<string, unknown> }).options ?? {};
  return lazy && !interruptsParagraph(right, options) ? 1 : undefined;
}

/**
 * 行内代码标记只写文字:上游(@milkdown/preset-commonmark inline-code.ts toMarkdown)对带行内代码标记的任何节点都写
 * `inlineCode(node.text || '')`,盖住的软换行 / 硬换行 / 图片 / 行内 HTML / 公式 / 脚注引用被吞成空代码(整段写不出)。非文字节点
 * 交回各自的写法,行内代码在此断开(比较侧 milkdown-source-blocks inlineKids 不计非文字节点上的行内代码标记;第九十六轮审计 B 组)。
 */
const inlineCodeTextOnlySchema = inlineCodeSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, mark, node) => (node.isText ? base.toMarkdown.runner(state, mark, node) : false),
    },
  };
});

/** 在 crepe.create() 之前调用:按初始内容 `source` 配置序列化风格。 */
export function configureMarkdownStyle(crepe: Crepe, source: string): void {
  const editor = crepe.editor;
  void editor.remove(remarkPreserveEmptyLinePlugin);
  editor.use(markdownStylePlugin);
  editor.use(inlineCodeTextOnlySchema);
  editor.config((ctx) => {
    ctx.update(remarkStringifyOptionsCtx, (prev) => {
      const text = (prev.handlers as Record<string, TextHandler> | undefined)?.text;
      const handlers: Record<string, unknown> = { ...prev.handlers, break: hardBreak, html: htmlMarkdown };
      if (text) {
        handlers.text = (...args: Parameters<TextHandler>) => {
          const state = args[2] as { options?: Record<string, unknown>; stack?: readonly string[] } | undefined;
          // 自动链接 `<…>` 里反斜杠不是转义(CommonMark 6.5):原样写,否则 href 多出反斜杠
          if (state?.stack?.includes('autolink') === true) return text(...args);
          let out = dropNeedlessEscapes(text(...args), args[3]?.after ?? '');
          const lineStart = /^(?:[\s\S]*[\r\n])?$/.test(args[3]?.before ?? '');
          // 确在行首(前面写出的是换行;不含 before 为空 —— mdast-util-to-markdown 为取 after 预先调用时 before 为空)
          const afterEol = /[\r\n]$/.test(args[3]?.before ?? '');
          // 行首的软换行(紧跟硬换行 / 另一个软换行)写不出:原样写出是空行,把段落拆开 —— 不写(读回少的只是行首一个空白,
          // 见 milkdown-source-blocks inlineKids;第九十五轮审计 B 组 3)
          out = out.replace(/(\r?\n)(?:[ \t]*\r?\n)+/g, '$1');
          if (afterEol) out = out.replace(/^(?:[ \t]*\r?\n)+/, '');
          // 表格单元格里未转义的 `|` 写成 `\|`:Milkdown 的 text 处理器对「以空白结尾、不含 `*_\`」的文字原样返回、不走转义
          //(如格内打 `a|b `),竖线原样写出会把表格行拆开(第七十四轮审计 A1)
          if (state?.stack?.includes('tableCell') === true) out = escapeUnescaped(out, '|');
          // 同上原样返回的文字落在行首时,行首空白照 mdast-util-to-markdown 写成字符引用(其余文字本就如此):原样写出的段首 /
          // 列表项首空白会让段落并进上面的列表项、子列表缩进不够成了兄弟项(第九十二轮审计 A 组排查)
          else if (lineStart) out = out.replace(/^[ \t]/, (c) => (c === ' ' ? '&#x20;' : '&#x9;'));
          // 软换行前的空白不写:行尾空白本被解析器去掉,两个以上空格还会把软换行变成硬换行。上游 7.23.1 起把软换行前的空白
          // 写成字符引用(`&#x20;`,Milkdown/milkdown#2548)—— 同样不写;整行只有空白时留下行首的字符引用(否则成了空行)
          const eolSpace = (m: string, at: number, s: string): string =>
            (at === 0 ? lineStart : /[\r\n]/.test(s[at - 1]!)) ? m.replace(/[ \t]/g, '') : '';
          out = out.replace(/(?:[ \t]|&#x(?:20|9);)+(?=\r?\n)/g, eolSpace);
          if (/^[\r\n]/.test(args[3]?.after ?? '')) out = out.replace(/(?:[ \t]|&#x(?:20|9);)+$/, eolSpace);
          // 保守写法(试解析校验的候选,见 milkdown-source-blocks):文字里的反引号一律转义(remark 不转义,可能与后面的行内代码配对)
          return state?.options?.continuoSafeEscapes === true ? escapeUnescaped(out, '`') : out;
        };
      }
      return { ...prev, handlers: handlers as typeof prev.handlers, join: [...(prev.join ?? []), joinTightItem as never] };
    });
    ctx.update(remarkGFMPlugin.options.key, (prev) => ({ ...prev, tablePipeAlign: inferTablePipeAlign(source) }));
  });
}
