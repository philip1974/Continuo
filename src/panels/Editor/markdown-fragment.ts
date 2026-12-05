// `#片段` → 源码里的目标位置(VSCode markdown 语言服务:先找标题,再认行号片段)。BDD: src/__tests__/markdown-anchor-links/
// - 标题:按源码模式同一个 Markdown 解析器(@codemirror/lang-markdown 的 lezer,CommonMark + GFM)收集全文标题(ATX / setext,
//   含引用 / 列表项里的;代码块里的 `#` 不是标题;文首 YAML frontmatter 先抹成空白、保留行号),取渲染后的文字(去掉强调 /
//   删除线 / 链接地址 / 图片 / 行内 HTML 等标记,行内代码留内容)按文档顺序算 slug(markdown-heading-slug,与渲染出的标题 id
//   同一规则)。片段按 URL 解码后与 slug 不区分大小写比较(VSCode fromFragment / GithubSlug.equals)。
// - 行号:`#L10`、`#L10,5`、`#10`、`#L10-L20`(取起点;VSCode getSelectionFromLocationFragment)。
// 本模块静态引入 lezer 解析器:调用方(markdown-link-follow)动态加载。

import { markdownLanguage, type markdown } from '@codemirror/lang-markdown';
import { TreeFragment } from '@lezer/common';
import { createSlugBuilder } from './markdown-heading-slug';
import { findYamlFrontmatter } from './milkdown-roundtrip-safety';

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
]);

/** 标题节点 → 级别(ATXHeading1–6、SetextHeading1–2)。 */
const HEADING_LEVEL = new Map<string, number>(
  [1, 2, 3, 4, 5, 6].flatMap((n) => [[`ATXHeading${n}`, n] as const, [`SetextHeading${n}`, n] as const]),
);

/** 能包含标题的块(其余块里不会有标题,收集时不下钻:大文档少走全部行内节点)。 */
const HEADING_CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem']);

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntity(raw: string): string {
  const body = raw.slice(1, -1);
  if (body.startsWith('#')) {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  }
  return ENTITIES[body] ?? raw;
}

/**
 * 文首 YAML frontmatter 抹成空白(换行保留,行号不变)。判定与预览(toPreviewMarkdown)/ 编辑模式安全检查同一个
 * findYamlFrontmatter:两处不一致时(如栏行末带空格)预览里多出「分隔线 + setext 标题」,标题序号与源码对不上。
 */
function blankFrontmatter(source: string): string {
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
 * 标题 / 链接收集用的解析器:源码模式的 lezer(CommonMark + GFM)补上与编辑 / 预览(micromark + remark-math)、VSCode
 * (markdown-it + 内置 markdown-math)一致而 lezer 不同的两处,使源码标题与 Milkdown 标题节点一一对应(大纲按序号定位):
 * - GFM 表格紧接一行 `---` / `===`:lezer 当 setext 标题的下划线(整张表成了标题);其余三者是「表格 + 分隔线」/「表格行」
 *   → 表格在这一行之前结束(`---` 随后解析成分隔线);
 * - `$$` 公式块(remark-math 的 mathFlow:开栏至少两个 `$`、meta 不含 `$`,可打断段落;闭栏 `$` 不少于开栏、其后只有空白,
 *   缩进 < 4;未闭合到容器末尾)里的 `# x` 不是标题。
 * 只用于收集标题 / 链接(源码模式的高亮仍用 markdownLanguage)。
 */
const SOURCE_EXTENSIONS: MarkdownExtension = {
  defineNodes: [{ name: 'MathBlock', block: true }],
  parseBlock: [
    {
      name: 'MathBlock',
      before: 'FencedCode',
      parse(cx, line) {
        if (line.indent - line.baseIndent >= 4) return false;
        const open = mathFenceOpen(line.text, line.pos);
        if (open < 0) return false;
        const from = cx.lineStart + line.pos;
        // line.depth(未公开):本行仍在当前容器(引用 / 列表项)里;同 lezer FencedCode
        const depth = (): number => (line as unknown as { readonly depth: number }).depth;
        while (cx.nextLine() && depth() >= cx.depth) {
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
      name: 'TableBeforeSetext',
      before: 'SetextHeading',
      // 已成表格的叶块(lezer TableParser 认出分隔行后 rows 为数组,未公开)遇到 setext 下划线形状的行 → 结束
      endLeaf: (_cx, line, leaf) =>
        /^(?:=+|-+)[ \t]*$/.test(line.text.slice(line.pos)) &&
        leaf.parsers.some((p) => Array.isArray((p as { readonly rows?: unknown }).rows)),
    },
  ],
};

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
  const text = blankFrontmatter(source);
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
  return TreeFragment.applyChanges(TreeFragment.addTree(previous.tree), [
    { fromA: start, toA: endOld, fromB: start, toB: endNew },
  ]);
}

/** 已解析源码里的标题(同 markdownHeadings)。 */
export function headingsOf(parsed: ParsedMarkdown, opts?: { readonly keepEmpty?: boolean }): MarkdownHeading[] {
  const { text, tree, lineAt } = parsed;
  const slugOf = createSlugBuilder();
  const out: MarkdownHeading[] = [];
  tree.iterate({
    enter: (node) => {
      const level = HEADING_LEVEL.get(node.name);
      if (level === undefined) return HEADING_CONTAINERS.has(node.name);
      // 标题范围内的文字:跳过标记节点;转义只留被转义的字符;实体解码;URL 只在自动链接里算文字
      let raw = '';
      let pos = node.from;
      const take = (to: number): void => {
        if (to > pos) raw += text.slice(pos, to);
        pos = Math.max(pos, to);
      };
      node.node.cursor().iterate((child) => {
        // 标题本身(按名称判:空标题 `##` 的标记与标题同范围,不能当成标题本身下钻,否则标记被算成文字)
        if (child.name === node.name && child.from === node.from && child.to === node.to) return true;
        const name = child.name;
        if (SKIP.has(name) || (name === 'URL' && child.node.parent?.name !== 'Autolink')) {
          take(child.from);
          pos = Math.max(pos, child.to);
          return false;
        }
        if (name === 'Escape') {
          take(child.from);
          raw += text.slice(child.from + 1, child.to);
          pos = child.to;
          return false;
        }
        if (name === 'Entity') {
          take(child.from);
          raw += decodeEntity(text.slice(child.from, child.to));
          pos = child.to;
          return false;
        }
        return true;
      });
      take(node.to);
      // setext 多行:续行行首缩进不算文字
      const plain = raw.replace(/[ \t]*\r?\n[ \t]*/g, '\n').trim();
      if (plain !== '') out.push({ line: lineAt(node.from), text: plain, slug: slugOf(plain), level });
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
  const heading = headings ? markdownHeadings(source).find((h) => h.slug !== '' && h.slug === wanted) : undefined;
  if (heading) return { line: heading.line };
  const m = LINE_FRAGMENT.exec(decoded);
  if (!m) return null;
  const line = Number(m[1]);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  const column = m[2] === undefined ? undefined : Number(m[2]);
  return column !== undefined && Number.isSafeInteger(column) && column >= 1 ? { line, column } : { line };
}
