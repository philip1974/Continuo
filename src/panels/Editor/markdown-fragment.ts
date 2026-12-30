// `#片段` → 源码里的目标位置(VSCode markdown 语言服务:先找标题,再认行号片段)。BDD: src/__tests__/markdown-anchor-links/
// - 标题:按源码模式同一个 Markdown 解析器(@codemirror/lang-markdown 的 lezer,CommonMark + GFM)收集全文标题(ATX / setext,
//   含引用 / 列表项 / 脚注定义里的;代码块里的 `#` 不是标题;文首 YAML frontmatter 先抹成空白、保留行号),取渲染后的文字(去掉强调 /
//   删除线 / 链接地址 / 图片 / 行内 HTML 等标记,行内代码留内容)按文档顺序算 slug(markdown-heading-slug,与渲染出的标题 id
//   同一规则)。片段按 URL 解码后与 slug 不区分大小写比较(VSCode fromFragment / GithubSlug.equals)。
// - 行号:`#L10`、`#L10,5`、`#10`、`#L10-L20`(取起点;VSCode getSelectionFromLocationFragment)。
// 本模块静态引入 lezer 解析器:调用方(markdown-link-follow)动态加载。

import { commonmarkLanguage, markdownLanguage, type markdown } from '@codemirror/lang-markdown';
import { foldNodeProp } from '@codemirror/language';
import { TreeFragment, type SyntaxNode } from '@lezer/common';
import { tags } from '@lezer/highlight';
import { createSlugBuilder, githubSlug } from './markdown-heading-slug';
import { findYamlFrontmatter } from './milkdown-roundtrip-safety';
import { inlineMathRangesOf } from './markdown-math-text';
import { decodeHtmlEntity } from '@/lib/html-entity';

export interface MarkdownHeading {
  /** 标题起始的源码行(1 起;setext 标题取文字的第一行)。 */
  readonly line: number;
  /** 渲染后的文字。 */
  readonly text: string;
  readonly slug: string;
  /** 级别 1–6(setext:`===` 为 1、`---` 为 2)。 */
  readonly level: number;
}

/** 不出现在渲染文字里的语法节点(整段跳过)。 */
const SKIP = new Set([
  'HeaderMark',
  'QuoteMark',
  'ListMark',
  'EmphasisMark',
  'StrikethroughMark',
  'CodeMark',
  'LinkMark',
  'LinkTitle',
  'LinkLabel',
  'Image', // 图片渲染成原子节点,不含文字
  'HTMLTag', // 行内 HTML 同上
  'Comment', // HTML 注释 / 处理指令不渲染文字
  'ProcessingInstruction',
]);

/**
 * 链接 / 图片 `[文字](地址)` 的地址(前一个兄弟是 `(`);链接文字里 GFM 识别出的裸链接也是 Link 下的 URL,但它是文字
 *(标题文字、源码模式 ⌘ 单击、查找文件引用同用)。
 */
export function isLinkDestination(url: SyntaxNode, charAt: (pos: number) => string): boolean {
  const parent = url.parent?.name;
  const prev = url.prevSibling;
  return (parent === 'Link' || parent === 'Image') && prev?.name === 'LinkMark' && charAt(prev.from) === '(';
}

/** 标题节点 → 级别(ATXHeading1–6、SetextHeading1–2)。 */
const HEADING_LEVEL = new Map<string, number>(
  [1, 2, 3, 4, 5, 6].flatMap((n) => [[`ATXHeading${n}`, n] as const, [`SetextHeading${n}`, n] as const]),
);

/** 能包含标题的块(其余块里不会有标题,收集时不下钻:大文档少走全部行内节点)。 */
const HEADING_CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem', 'FootnoteDefinition']);

// 字符引用按完整 HTML5 实体表解码(同 Milkdown / VSCode markdown-it:`# Caf&eacute;` 的文字与 slug 是 Café / café)
const decodeEntity = decodeHtmlEntity;

/**
 * 文首 YAML frontmatter 抹成空白(换行保留,行号不变)。判定与预览(toPreviewMarkdown)/ 编辑模式安全检查同一个
 * findYamlFrontmatter:两处不一致时(如栏行末带空格)预览里多出「分隔线 + setext 标题」,标题序号与源码对不上。
 */
export function blankFrontmatter(source: string): string {
  const range = findYamlFrontmatter(source);
  if (!range) return source;
  const end = range.bodyEnd + 3; // 闭栏 `---` 之后(换行留给后面)
  return source.slice(0, end).replace(/[^\r\n]/g, ' ') + source.slice(end);
}

/** `$$` 公式块的开栏(至少两个 `$`,其后的 meta 不含 `$`):返回 `$` 个数;不是 → -1。 */
function mathFenceOpen(text: string, pos: number): number {
  let i = pos;
  while (text.charCodeAt(i) === 36) i++;
  return i - pos >= 2 && !text.includes('$', i) ? i - pos : -1;
}

/**
 * GFM 脚注定义的开头 `[^label]:`:返回冒号之后的位置;不是 → -1。标签非空、不含空白 / `[` / 未转义的 `]`,
 * 不超过 999 个字符,`\` 后的 `[` `\` `]` 算标签字符。
 * Ported from micromark/micromark-extension-gfm-footnote 2.1.0 dev/lib/syntax.js(tokenizeDefinitionStart;续行规则同
 * tokenizeDefinitionContinuation / tokenizeIndent,见 FootnoteDefinition 节点;MIT,见 LICENSE-3RD-PARTY.md)。
 */
function footnoteDefinitionStart(text: string, pos: number): number {
  if (text.charCodeAt(pos) !== 91 || text.charCodeAt(pos + 1) !== 94) return -1; // `[^`
  let i = pos + 2;
  let size = 0;
  for (;;) {
    const ch = text.charCodeAt(i);
    // 过长、行尾、`[`、空白(GFM 不允许)→ 不是;`]` 前没有标签字符 → 不是
    if (size > 999 || i >= text.length || ch === 91 || ch === 32 || ch === 9) return -1;
    if (ch === 93) {
      if (size === 0) return -1;
      break;
    }
    size++;
    i++;
    if (ch === 92) {
      const next = text.charCodeAt(i);
      if (next === 91 || next === 92 || next === 93) {
        size++;
        i++;
      }
    }
  }
  return text.charCodeAt(i + 1) === 58 ? i + 2 : -1; // `:`
}

/** 行所在的容器层数(line.depth,未公开);小于 cx.depth = 懒续行。 */
const lineDepth = (line: object): number => (line as { readonly depth: number }).depth;

/** 已成表格的叶块解析器(lezer TableParser 认出分隔行后 rows 为数组,未公开)。 */
const isTableParser = (p: object): boolean => Array.isArray((p as { readonly rows?: unknown }).rows);

/**
 * lezer(CommonMark + GFM)补上与编辑 / 预览(micromark + remark-math)、VSCode(markdown-it + 内置 markdown-math)一致而 lezer
 * 不同的几处,使源码标题与 Milkdown 标题节点一一对应(大纲按序号定位);标题 / 链接收集(markdownSourceParser)与源码模式
 * (SOURCE_MODE_MARKDOWN_EXTENSIONS:高亮 / 折叠)共用,三者一致:
 * - GFM 表格的表体行照 micromark gfm-table:紧接一行 `---` 不是 setext 下划线(lezer 把整张表当标题)→ 表格到此结束,`---`
 *   随后成分隔线;`===` 是表格行;相对缩进 ≥ 4 的行先成缩进代码(markdown-it 同)、懒续行不收作表格行 → 表格到此结束;
 * - `$$` 公式块(remark-math 的 mathFlow:开栏至少两个 `$`、meta 不含 `$`,可打断段落;闭栏 `$` 不少于开栏、其后只有空白,
 *   缩进 < 4;未闭合到容器末尾)里的 `# x` 不是标题;
 * - GFM 脚注定义(remark-gfm 的 micromark-extension-gfm-footnote;Milkdown footnote_definition 的 block+)是容器块:`[^x]:`
 *   后同行内容与比所在容器多缩进 4 列的续行(空行不结束)属于定义,其中的 `# x` / setext 是标题;未缩进的下一行是懒续行
 *  (不能当 setext 下划线,同引用)或另起块;可打断段落。lezer 把它当段落(`[^1]: x` + `---` 成 setext 标题、`[^1]: # x`
 *   不是标题)。
 */
// 同 lezer space():空格 / 制表符 / 换行(CRLF 文档的行文本带 \r)
const isSpaceOrTab = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;

/** 本行是 `#`×1–6 + 制表符开头的 ATX 标题 → 级别;否则 -1(`#` 后是空格 / 行尾的由 lezer 自己认)。 */
function atxTabHeadingSize(line: { readonly next: number; readonly pos: number; readonly text: string }): number {
  if (line.next !== 35) return -1;
  let pos = line.pos + 1;
  while (pos < line.text.length && line.text.charCodeAt(pos) === 35) pos++;
  const size = pos - line.pos;
  return size <= 6 && line.text.charCodeAt(pos) === 9 ? size : -1;
}

const SOURCE_EXTENSIONS: MarkdownExtension = {
  defineNodes: [
    { name: 'MathBlock', block: true },
    { name: 'FootnoteLabel', style: tags.labelName }, // 同 LinkReference 的标签
    {
      name: 'FootnoteDefinition',
      block: true,
      // 续行:空行,或比所在容器多缩进 4 列(只吃 4 列;micromark tokenizeDefinitionContinuation / tokenizeIndent)
      composite(_cx, line) {
        if (line.next === -1) return true;
        if (line.indent < line.baseIndent + 4) return false;
        line.moveBaseColumn(line.baseIndent + 4);
        return true;
      },
    },
  ],
  parseInline: [
    {
      // lezer Entity 只看 `&` 后 30 个字符,HTML5 最长的实体名(`&CounterClockwiseContourIntegral;`,31 字符)成不了 Entity 节点,
      // 标题文字 / slug 里不解码(micromark 解码为 ∳)。只补 30–31 字符的名字,短的照旧由 lezer 认
      name: 'LongEntity',
      before: 'Entity',
      parse(cx, next, start) {
        if (next !== 38) return -1;
        const m = /^[A-Za-z][A-Za-z0-9]{29,30};/.exec(cx.slice(start + 1, start + 33));
        return m ? cx.addElement(cx.elt('Entity', start, start + 1 + m[0].length)) : -1;
      },
    },
  ],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      before: 'Blockquote',
      parse(cx, line) {
        if (line.indent - line.baseIndent >= 4) return false;
        const end = footnoteDefinitionStart(line.text, line.pos);
        if (end < 0) return false;
        cx.startComposite('FootnoteDefinition', line.pos);
        cx.addElement(cx.elt('FootnoteLabel', cx.lineStart + line.pos, cx.lineStart + end));
        // 冒号后的空白一并吃掉(同行内容不会成缩进代码;micromark labelAfter)
        const content = line.skipSpace(end);
        if (content < line.text.length) {
          line.moveBase(content);
          return null;
        }
        // 同行为空:本行到此为止(否则 lezer 以空内容起一个段落,下一行续行 `===` / 未缩进的行被接成它的 setext 下划线 / 懒续行;
        // micromark 里定义内没有打开的段落,未缩进的下一行结束定义)
        cx.nextLine();
        return true;
      },
      // 可打断段落(micromark 的文档级容器起始不看 interrupt)
      endLeaf: (_cx, line) => line.indent - line.baseIndent < 4 && footnoteDefinitionStart(line.text, line.pos) >= 0,
    },
    {
      // `#` 后紧跟制表符的 ATX 标题(`#\ta`):CommonMark / micromark / markdown-it 都认,lezer isAtxHeading 只认空格 —— 不补则
      // 源码侧少一个标题,大纲与编辑模式的标题序列对不上、整篇锚点 / 跳转失效。建节点同 lezer ATXHeading。
      name: 'ATXHeadingTab',
      before: 'ATXHeading',
      parse(cx, line) {
        const size = atxTabHeadingSize(line);
        if (size < 0) return false;
        const { text } = line;
        const off = line.pos;
        const from = cx.lineStart + off;
        let endOfSpace = text.length;
        while (endOfSpace > off && isSpaceOrTab(text.charCodeAt(endOfSpace - 1))) endOfSpace--;
        let after = endOfSpace;
        while (after > off && text.charCodeAt(after - 1) === 35) after--;
        if (after === endOfSpace || after === off || !isSpaceOrTab(text.charCodeAt(after - 1))) after = text.length;
        const children = [
          cx.elt('HeaderMark', from, from + size),
          ...cx.parser.parseInline(text.slice(off + size + 1, after), from + size + 1),
        ];
        if (after < text.length) children.push(cx.elt('HeaderMark', cx.lineStart + after, cx.lineStart + endOfSpace));
        const heading = cx.elt(`ATXHeading${size}`, from, cx.lineStart + text.length, children);
        cx.nextLine();
        cx.addElement(heading);
        return true;
      },
      endLeaf: (_cx, line) => line.indent - line.baseIndent < 4 && atxTabHeadingSize(line) >= 0,
    },
    {
      name: 'MathBlock',
      before: 'FencedCode',
      parse(cx, line) {
        if (line.indent - line.baseIndent >= 4) return false;
        const open = mathFenceOpen(line.text, line.pos);
        if (open < 0) return false;
        const from = cx.lineStart + line.pos;
        // 本行仍在当前容器(引用 / 列表项)里;同 lezer FencedCode
        while (cx.nextLine() && lineDepth(line) >= cx.depth) {
          let i = line.pos;
          if (line.indent - line.baseIndent < 4) while (line.text.charCodeAt(i) === 36) i++;
          if (i - line.pos >= open && line.skipSpace(i) === line.text.length) {
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt('MathBlock', from, cx.prevLineEnd()));
        return true;
      },
      endLeaf: (_cx, line) => line.indent - line.baseIndent < 4 && mathFenceOpen(line.text, line.pos) >= 0,
    },
    {
      name: 'TableBody',
      before: 'Table', // 先于 TableParser 收下本行
      leaf: (_cx, leaf) =>
        leaf.content.includes('|')
          ? {
              nextLine(cx, line, leaf) {
                const at = leaf.parsers.findIndex(isTableParser);
                if (at < 0) return false;
                // 表格之后的叶块解析器(setext 标题等)不再参与:`===` 是表格行,不是标题下划线
                leaf.parsers.length = at + 1;
                // 相对缩进 ≥ 4 的行(lezer 对它不问 endLeaf)、懒续行(不在当前容器里;micromark 不收懒表格行)→ 在这里收尾
                // (同 lezer finishLeaf),本行不吃掉,另起块
                if (line.indent - line.baseIndent < 4 && lineDepth(line) >= cx.depth) return false;
                for (const p of leaf.parsers) if (p.finish(cx, leaf)) break;
                return true;
              },
              finish: () => false,
            }
          : null,
      endLeaf: (_cx, line, leaf) => /^-+[ \t]*$/.test(line.text.slice(line.pos)) && leaf.parsers.some(isTableParser),
    },
  ],
};

// commonmark / GFM 解析器的内部表(未公开):源码模式取 GFM 的表格解析器而不取其高亮
interface ParserTables {
  readonly inlineNames: readonly string[];
  readonly inlineParsers: readonly unknown[];
  readonly blockNames: readonly string[];
  readonly leafBlockParsers: readonly unknown[];
  readonly endLeafBlock: readonly unknown[];
}
type MarkdownConfig = Exclude<MarkdownExtension, readonly unknown[]>;
type BlockSpec = NonNullable<MarkdownConfig['parseBlock']>[number];
type InlineSpec = NonNullable<MarkdownConfig['parseInline']>[number];
const gfmTables = markdownLanguage.parser as unknown as ParserTables;

/**
 * 源码模式(CodeEditor)的 Markdown 解析扩展(基底 CommonMark,同此前):GFM 表格只认结构、不加高亮(表头不按标题、`|` 不着色,
 * 与此前按段落显示、VSCode 内置 Markdown 一致;表格按块折叠、公式块不折叠,同 VSCode)+ SOURCE_EXTENSIONS —— 表格后的
 * `---`、`$$` 块里的 `# x` 不再高亮成标题、没有「标题节」折叠(lang-markdown headerIndent 按语法树的标题)。
 */
export const SOURCE_MODE_MARKDOWN_EXTENSIONS: MarkdownExtension = [
  // GFM 裸链接(`https://…` / `www.…` / 裸邮箱,同编辑 / 预览模式的 remark-gfm):语法树里有 URL 节点,⌘ 单击才能打开(VSCode 源码编辑器
  // 里识别出的网址可点)。此前 CommonMark 基底没有,只有 `<…>` 尖括号链接可点
  {
    parseInline: [
      {
        name: 'Autolink',
        parse: gfmTables.inlineParsers[gfmTables.inlineNames.indexOf('Autolink')] as InlineSpec['parse'],
        after: 'LinkEnd',
      },
    ],
  },
  {
    defineNodes: [{ name: 'Table', block: true }, 'TableHeader', 'TableRow', 'TableCell', 'TableDelimiter'],
    parseBlock: [
      {
        name: 'Table',
        before: 'SetextHeading',
        leaf: gfmTables.leafBlockParsers[gfmTables.blockNames.indexOf('Table')] as BlockSpec['leaf'],
        // GFM 表格可打断段落(GFM 解析器在 CommonMark 的 endLeaf 之后只加了这一个)
        endLeaf: gfmTables.endLeafBlock[(commonmarkLanguage.parser as unknown as ParserTables).endLeafBlock.length] as BlockSpec['endLeaf'],
      },
    ],
  },
  SOURCE_EXTENSIONS,
  {
    props: [
      foldNodeProp.add({
        Table: (tree, state) => ({ from: state.doc.lineAt(tree.from).to, to: tree.to }),
        // 多行段落、缩进代码块、链接引用定义、`$$` 公式块不折叠(lang-markdown 给所有块都加折叠;VSCode markdown 折叠只认标题节、fence、列表项、表格、引用、
        // 多行 HTML 块与 #region —— ⌥⌘[ 在节里的段落上折起包住它的标题节,全部折叠不把每个段落折起来)
        'Paragraph CodeBlock LinkReference MathBlock': () => null,
      }),
    ],
  },
];

// markdownLanguage.parser 实为 lezer MarkdownParser(类型声明为通用 Parser;@lezer/markdown 非直接依赖,类型经 lang-markdown 取)
type MarkdownExtension = NonNullable<NonNullable<Parameters<typeof markdown>[0]>['extensions']>;
type SourceParser = typeof markdownLanguage.parser & { configure(extension: MarkdownExtension): SourceParser };

export const markdownSourceParser = (markdownLanguage.parser as SourceParser).configure(SOURCE_EXTENSIONS);

/**
 * 源码里的标题,按文档顺序,带 slug(重复加 -1 / -2;空标题不收 —— keepEmpty 时也收,slug 为空且不参与重复编号:大纲 / 转到符号
 * 按文档顺序与渲染出的标题节点一一对应,BDD: src/__tests__/markdown-outline/)。
 */
export function markdownHeadings(source: string, opts?: { readonly keepEmpty?: boolean }): MarkdownHeading[] {
  return headingsOf(parseMarkdownSource(source), opts);
}

/** 解析过的 Markdown 源码(frontmatter 已抹成空白;行号与原文一致):标题与链接收集(markdown-document-links)共用一次解析。 */
export interface ParsedMarkdown {
  readonly text: string;
  readonly tree: ReturnType<typeof markdownSourceParser.parse>;
  /** 偏移 → 行号(1 起)。 */
  readonly lineAt: (pos: number) => number;
  /** 各行起始偏移。 */
  readonly lineStarts: readonly number[];
}

/**
 * previous = 同一文档上次的解析结果(大纲编辑中重解析):按两份文本的公共前缀 / 后缀得出改动范围,复用旧树未改动的部分
 * (lezer 增量解析,同 CodeMirror 编辑时的做法;结果与整篇重新解析一致),大文档每次只重读改动附近。
 */
export function parseMarkdownSource(source: string, previous?: ParsedMarkdown): ParsedMarkdown {
  // 单独的 `\r` 换成 `\n`(等长,偏移 / 列号不变):lezer 与下面的行首只认 `\n`,而编辑器把单独的 `\r` 也当换行 ——
  // 只用 CR 的老文件整篇被当成一行(只出一个标题)、混合换行的文件行号错位
  const text = blankFrontmatter(source.includes('\r') ? source.replace(/\r(?!\n)/g, '\n') : source);
  const tree = markdownSourceParser.parse(text, previous ? reusableFragments(previous, text) : undefined);
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const lineAt = (pos: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  return { text, tree, lineAt, lineStarts };
}

/** 旧树里仍可复用的片段:新旧文本的差异视为一处替换(公共前缀之后、公共后缀之前)。 */
function reusableFragments(previous: ParsedMarkdown, text: string): readonly TreeFragment[] {
  const old = previous.text;
  const max = Math.min(old.length, text.length);
  let common = 0;
  // 先按块比较(整段字符串比较比逐字符快得多),再逐字符
  while (common + 4096 <= max && old.slice(common, common + 4096) === text.slice(common, common + 4096)) common += 4096;
  while (common < max && old.charCodeAt(common) === text.charCodeAt(common)) common++;
  let endOld = old.length;
  let endNew = text.length;
  while (
    endOld - 4096 >= common &&
    endNew - 4096 >= common &&
    old.slice(endOld - 4096, endOld) === text.slice(endNew - 4096, endNew)
  ) {
    endOld -= 4096;
    endNew -= 4096;
  }
  while (endOld > common && endNew > common && old.charCodeAt(endOld - 1) === text.charCodeAt(endNew - 1)) {
    endOld--;
    endNew--;
  }
  // 从改动所在顶层块的前一个块起重解析:前一个块在哪结束可能取决于后两行(段落后接 GFM 表格:下一行是否表格头要看再下一行的
  // 分隔行),超出 lezer 自身留的一行余量;只按改动位置切片会把它原样复用,与整篇解析不一致
  const block = previous.tree.topNode.childBefore(common);
  const start = Math.min(common, (block?.prevSibling ?? block)?.from ?? 0);
  // 改动止于某个顶层块中间、或止于它所在行的行首缩进里时重解析到它的结尾:块的类型由它开头几列决定(删掉 `    # A` 的缩进 →
  // 代码块变标题;缩进不算在块内),只切到改动处会把旧块原样复用
  const tail = previous.tree.topNode.childAfter(endOld);
  const extra =
    tail !== null && (tail.from < endOld || !old.slice(endOld, tail.from).includes('\n'))
      ? Math.min(tail.to, endOld + (text.length - endNew)) - endOld
      : 0;
  return TreeFragment.applyChanges(TreeFragment.addTree(previous.tree), [
    { fromA: start, toA: endOld + extra, fromB: start, toB: endNew + extra },
  ]);
}

const MATH_HEADING_MAX = 1000;

/** 已解析源码里的标题(同 markdownHeadings)。 */
export function headingsOf(parsed: ParsedMarkdown, opts?: { readonly keepEmpty?: boolean }): MarkdownHeading[] {
  const { text, tree, lineAt } = parsed;
  const slugOf = createSlugBuilder();
  const out: MarkdownHeading[] = [];
  // 各标题里的行内公式(一次解析全部含 `$` 的标题)。超长标题(> MATH_HEADING_MAX)不找:大量配不上的 `$`(`$0 $1 $2 …`)时
  // 行内公式分词对每个开头 `$` 扫到行尾,平方级;这种标题 slug 照旧含 `$…$` 原文
  const spans: { from: number; to: number }[] = [];
  tree.iterate({
    enter: (node) => {
      if (!HEADING_LEVEL.has(node.name)) return HEADING_CONTAINERS.has(node.name);
      if (node.to - node.from <= MATH_HEADING_MAX && text.slice(node.from, node.to).includes('$')) spans.push({ from: node.from, to: node.to });
      return false;
    },
  });
  const mathOf = new Map<number, [number, number][]>();
  if (spans.length > 0) {
    inlineMathRangesOf(spans.map((h) => text.slice(h.from, h.to))).forEach((ranges, i) => {
      if (ranges.length > 0) mathOf.set(spans[i]!.from, ranges.map(([a, b]) => [a + spans[i]!.from, b + spans[i]!.from]));
    });
  }
  tree.iterate({
    enter: (node) => {
      const level = HEADING_LEVEL.get(node.name);
      if (level === undefined) return HEADING_CONTAINERS.has(node.name);
      // 标题范围内的文字:跳过标记节点;转义只留被转义的字符;实体解码;链接目标的 URL 不算文字
      let raw = '';
      // slug 用的文字另不含行内公式 `$…$`(编辑 / 预览的标题 id 取文字内容,公式节点不计;VSCode tokenToPlainText 也只取
      // text / emoji / code_inline。此前算进公式原文,按渲染 id 写的 `#片段` 跳不过去)
      let slugRaw = '';
      const math = mathOf.get(node.from) ?? [];
      // 位置只增不减(take / put 依次向后):指针前移,不每字符扫全部区间
      let mi = 0;
      const inMath = (i: number): boolean => {
        while (mi < math.length && math[mi]![1] <= i) mi++;
        return mi < math.length && math[mi]![0] <= i;
      };
      const put = (at: number, s: string): void => {
        raw += s;
        if (!inMath(at)) slugRaw += s;
      };
      let pos = node.from;
      const take = (to: number): void => {
        for (let i = pos; i < to; i++) put(i, text[i]!);
        pos = Math.max(pos, to);
      };
      node.node.cursor().iterate((child) => {
        // 标题本身(按名称判:空标题 `##` 的标记与标题同范围,不能当成标题本身下钻,否则标记被算成文字)
        if (child.name === node.name && child.from === node.from && child.to === node.to) return true;
        const name = child.name;
        // setext 下划线行:lezer 不给该行的容器标记(`>` 等)建节点 → 文字只取到上一行行末(各续行的容器标记有节点,照常跳过)
        if (name === 'HeaderMark' && node.name.startsWith('Setext')) {
          take(text.lastIndexOf('\n', child.from));
          pos = node.to;
          return false;
        }
        // URL 只跳过链接目标(`[文字](地址)`:紧跟在 `(` 之后);GFM 裸链接(https / www / 邮箱 —— 标题里、链接文字里)与自动链接是文字
        if (SKIP.has(name) || (name === 'URL' && isLinkDestination(child.node, (i) => text.charAt(i)))) {
          take(child.from);
          pos = Math.max(pos, child.to);
          return false;
        }
        if (name === 'Escape') {
          take(child.from);
          put(child.from, text.slice(child.from + 1, child.to));
          pos = child.to;
          return false;
        }
        if (name === 'Entity') {
          take(child.from);
          put(child.from, decodeEntity(text.slice(child.from, child.to)));
          pos = child.to;
          return false;
        }
        return true;
      });
      take(node.to);
      // setext 多行:续行行首缩进不算文字
      const lines = (s: string): string => s.replace(/[ \t]*\r?\n[ \t]*/g, '\n').trim();
      const plain = lines(raw);
      if (plain !== '') out.push({ line: lineAt(node.from), text: plain, slug: slugOf(math.length > 0 ? lines(slugRaw) : plain), level });
      else if (opts?.keepEmpty) out.push({ line: lineAt(node.from), text: '', slug: '', level });
      return false;
    },
  });
  return out;
}

const LINE_FRAGMENT = /^L?(\d+)(?:,(\d+))?(?:-L?(\d+)(?:,(\d+))?)?$/i;

/**
 * `#片段` → 源码里的目标位置:先按标题 slug(headings = false 时不找标题:非 Markdown 文件),再按行号片段;都不是 → null。
 */
export function resolveMarkdownFragment(
  source: string,
  fragment: string,
  headings = true,
): { line: number; column?: number } | null {
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    /* 非法 percent 序列:按原样比较 */
  }
  if (decoded === '') return null;
  const wanted = decoded.toLowerCase();
  const all = headings ? markdownHeadings(source) : [];
  // 片段里有空白只可能来自尖括号写法(`[b](<#Hello World>)`;普通写法得写 %20):VSCode lookByLink 对尖括号写法按标题文字找
  //(先 slugify 再比),普通写法只按片段小写比
  const bySlug = (slug: string) => all.find((h) => h.slug !== '' && h.slug === slug);
  const heading = bySlug(wanted) ?? (/\s/.test(fragment) ? bySlug(githubSlug(decoded)) : undefined);
  if (heading) return { line: heading.line };
  const m = LINE_FRAGMENT.exec(decoded);
  if (!m) return null;
  const line = Number(m[1]);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  const column = m[2] === undefined ? undefined : Number(m[2]);
  return column !== undefined && Number.isSafeInteger(column) && column >= 1 ? { line, column } : { line };
}
