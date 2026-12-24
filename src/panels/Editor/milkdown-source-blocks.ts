// Milkdown 编辑模式:未改动的块原样写回,行尾跟随原文件(BDD: src/__tests__/editor-milkdown-roundtrip-verbatim/)。
//
// Milkdown 每次保存都把整篇 ProseMirror 文档经 remark-stringify 重写:改一处,别处的常见写法(`|---|`、无首尾竖线的表格、
// `1. 1. 1.`、裸链接、行尾两空格硬换行、文末空行……)被改成 remark 的写法。这里包一层序列化器:
//  - 挂载时(随 Milkdown 对初始内容的那次解析,不另解析)记下每个顶层块的 ProseMirror 节点、mdast 节点与源码区间,以及块间原文
//   (空行数、文首文末)。外部内容同步(另一编辑器组 / 状态栏改行尾)后按新内容重建。
//  - 序列化时逐个顶层块找原文块:同一节点(ProseMirror 节点不可变,未改的块在事务间保持同一对象;拖动 / 撤销也还原同一对象),
//   否则内容相同(忽略不写进 Markdown 的属性:标题 id、列表项 label)。找到 → 原文切片;相邻且在原文里也相邻 → 原样块间原文。
//  - 没找到的块(被改动 / 新建)走 remark。夹在两个原文块之间、与原文一一对应(块数、类型相同 = 只改了块内容)时:块间原文照旧,
//   每块按其原文块自己的写法序列化(列表符号、编号、标题、围栏……);列表逐项、表格逐行再找原文(未改的项 / 行原样,改动的
//   项按原列表的符号与编号写、改动的行按原表格的竖线 / 空格 / 对齐写,分隔行列数与对齐未变则原样),拼好后用同一解析器
//   试解析,结构与当前块不同就退回 remark。其余情形(拆分 / 合并 / 插入)整段走 remark,块间写一个空行。
//  - 所有写法试解析都与当前块不同时,只取与当前块等价(递归比较结构、属性与文字,只放过 Markdown 写不出的差别,见 equivalentBlock)
//   的写法;都不等价 → 写回该块原文(不写出拆断表格行、改了列表结构 / 链接地址的源码;整段走 remark 的块写不出 → 整篇写回原文:
//   移动 / 复制 / 删除后那一段与原文对不上号,分段写回会丢块或重复块;按位置对上、却不是原文块原地改出来的块(按编辑事务映射认,
//   见 Anchor)写不出同样整篇写回;「原文」取最近一次视图文档的序列化结果(含写不出时按块写出的),先写出的改动不被退回),
//   并报告「有改动没能写出」(lossy(),MilkdownEditor 据此保持未保存并提示)。分隔行沿用原文
//   (`---` 不变成 `-`):列数与对齐未变 → 整行;插入 / 删除列 → 未变的列逐列沿用(按表头配列),新列 `---`。整段走 remark 的块里
//   的表格(表格改动 + 前后有块移动 / 插入)同样对上原文里的表格按其写法写。
//  - 两个会合并的列表(同种符号)变成相邻而原文不相邻时并入 remark 那一段(原样拼接会让它们合并成一个列表;符号不同的列表原样);
//   缩进代码块变成紧跟列表 / 脚注定义 / 缩进代码块时(会并进前者)该代码块走 remark、写成围栏(围栏代码块原样)。原文最后一块是
//   没闭合的围栏代码块且后面又有块时也不原样写(它会吞掉后面的内容);没闭合的 HTML 块(写不出闭合)后面又有块 → 写不出。
//  - 嵌套更深的结构(列表项里的子列表、引用里的块)不再逐层原样:所在列表项 / 引用被改动时按风格推断重写(见 milkdown-markdown-style)。
//    其中的表格例外:与原文块里的表格按顺序对上,同顶层表格按原文写法写(分隔行沿用、未改的行原样;见 nestedTableTexts)。
//  - 行尾:原文件所有换行都是 CRLF → 输出统一成 CRLF;LF / 混合行尾(含只含 CR)不改行尾(未改的块原样)。CodeEditor 对混合换行
//    按多数统一(VSCode),这里保持原样写回,见 sourceEol。

import type { Crepe } from '@milkdown/crepe';
import {
  EditorStateReady,
  SerializerReady,
  editorStateCtx,
  editorViewCtx,
  parserCtx,
  remarkCtx,
  remarkStringifyOptionsCtx,
  serializerCtx,
} from '@milkdown/kit/core';
import type { Ctx, MilkdownPlugin } from '@milkdown/kit/ctx';
import { Fragment, type Mark, type Node as PmNode, type Schema } from '@milkdown/kit/prose/model';
import { Plugin, type Transaction } from '@milkdown/kit/prose/state';
import { Mapping, ReplaceStep } from '@milkdown/kit/prose/transform';
import { $prose, $remark } from '@milkdown/kit/utils';
import { convertLineEndings, lineEndingStyle } from './editor-encoding';

/** 输出行尾:全部换行都是 CRLF 才是 CRLF(混合 / 只含 CR → LF,未改的块原样带着各自的换行)。 */
function sourceEol(text: string): '\r\n' | '\n' {
  const style = lineEndingStyle(text);
  return style.eol === '\r\n' && !style.mixed ? '\r\n' : '\n';
}
import {
  blockOnlyHtml,
  htmlBlockInParagraph,
  inferMarkdownStyleParts,
  writesIndentedCode,
  type MarkdownStyle,
} from './milkdown-markdown-style';
import { splitTableRow } from './milkdown-roundtrip-safety';
import { documentChanges } from './minimal-change';

interface MdNode {
  readonly type: string;
  readonly position?: { readonly start: { readonly offset?: number }; readonly end: { readonly offset?: number } };
  readonly children?: readonly MdNode[];
}

/** 一个原文块:挂载(或外部内容同步)时的 ProseMirror 节点、对应 mdast 节点与源码区间。 */
interface SourceBlock {
  readonly node: PmNode;
  readonly md: MdNode;
  readonly from: number;
  readonly to: number;
  /** 子块(列表项 / 表格行),用到时才配对;null = 配不上。 */
  children?: SourceLevel | null;
  /** 该块自己的写法(用到时才推断)。 */
  style?: Partial<MarkdownStyle>;
}

/** 同一容器里的原文块与块间原文:gaps[i] = 第 i 块之前的原文,gaps[n] = 最后一块之后。 */
interface SourceLevel {
  readonly blocks: readonly SourceBlock[];
  readonly gaps: readonly string[];
  identity?: Map<PmNode, number>;
  /** 类型 + 文字 → 写法相同的原文块组(每组下标升序;同一写法只有一组,按引用区分)。 */
  byKey?: Map<string, number[][]>;
  memo?: WeakMap<PmNode, readonly number[]>;
}

interface Bound {
  readonly source: string;
  readonly level: SourceLevel;
}

/** Milkdown 不为其建 ProseMirror 节点的 mdast 块(链接引用定义)。 */
const UNMAPPED_MD = new Set(['definition']);

/** mdast 类型 → 可能对应的 ProseMirror 节点类型(表里没有的不检查)。 */
const COMPATIBLE: Readonly<Record<string, readonly string[]>> = {
  paragraph: ['paragraph'],
  heading: ['heading'],
  thematicBreak: ['hr'],
  blockquote: ['blockquote'],
  list: ['bullet_list', 'ordered_list'],
  listItem: ['list_item'],
  code: ['code_block'],
  html: ['html', 'paragraph'],
  table: ['table'],
  tableRow: ['table_header_row', 'table_row'],
};

/**
 * 空段落:序列化时丢弃(见 milkdown-markdown-style),不算块。只含硬换行的段落(选中段落文字按 ⇧Enter)同样写不出任何内容
 *(段首 / 段末硬换行不写),也不算块:否则它两侧的块看似不相邻,同符号的两个列表原样拼接并成一个(第一百三十六轮)。
 */
function isEmptyParagraph(node: PmNode): boolean {
  if (node.type.name !== 'paragraph') return false;
  let empty = true;
  node.forEach((child) => {
    if (child.type.name !== 'hardbreak') empty = false;
  });
  return empty;
}

function blockChildren(node: PmNode): PmNode[] {
  const out: PmNode[] = [];
  node.forEach((child) => {
    if (!isEmptyParagraph(child)) out.push(child);
  });
  return out;
}

/** 容器的子块与 mdast 子节点按序配对(数目、类型对不上或缺位置 → null)。 */
function pairLevel(pm: PmNode, md: MdNode, source: string, from: number, to: number): SourceLevel | null {
  const pmKids = blockChildren(pm);
  const mdKids = (md.children ?? []).filter((c) => !UNMAPPED_MD.has(c.type));
  if (pmKids.length !== mdKids.length) return null;
  const blocks: SourceBlock[] = [];
  const gaps: string[] = [];
  let cursor = from;
  for (let i = 0; i < mdKids.length; i += 1) {
    const m = mdKids[i]!;
    const start = m.position?.start.offset;
    const end = m.position?.end.offset;
    if (start === undefined || end === undefined || start < cursor || end < start || end > to) return null;
    const ok = COMPATIBLE[m.type];
    if (ok && !ok.includes(pmKids[i]!.type.name)) return null;
    gaps.push(source.slice(cursor, start));
    blocks.push({ node: pmKids[i]!, md: m, from: start, to: end });
    cursor = end;
  }
  gaps.push(source.slice(cursor, to));
  return { blocks, gaps };
}

// 不写进 Markdown 的属性(挂载后 / 编辑后由插件改写:标题 id、有序列表项 label)
const IGNORED_ATTRS: Readonly<Record<string, readonly string[]>> = {
  heading: ['id'],
  list_item: ['label', 'listType'],
};

function attrEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 两个块写成 Markdown 是否相同:同一节点,或类型 / 属性(忽略上表)/ 标记 / 文字 / 子节点都相同。 */
export function sameBlock(a: PmNode, b: PmNode): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.childCount !== b.childCount || a.isText !== b.isText) return false;
  if (a.isText && a.text !== b.text) return false;
  if (a.marks.length !== b.marks.length || a.marks.some((m, i) => !m.eq(b.marks[i]!))) return false;
  const ignored = IGNORED_ATTRS[a.type.name];
  for (const key of Object.keys(a.attrs)) {
    if (!ignored?.includes(key) && !attrEqual(a.attrs[key], b.attrs[key])) return false;
  }
  for (let i = 0; i < a.childCount; i += 1) if (!sameBlock(a.child(i), b.child(i))) return false;
  return true;
}

function identityOf(level: SourceLevel): Map<PmNode, number> {
  return (level.identity ??= new Map(level.blocks.map((b, i) => [b.node, i])));
}

/**
 * 事务把顶层某块原地换成写法相同的新节点(标题 id 同步 / 改写:setNodeMarkup,块数与位置不变)→ 新节点继承原文块身份:同名标题
 * 编辑器补写了 id 后仍按身份对位,不靠写法猜(第 293 轮 A1 复审:`Heading one\n===` 移到代码块后、紧跟的 `# Heading one #` 改了字,
 * 按写法认成后一个原文标题,未触及的 setext 标题写成 `# … #`)。旧节点仍在新文档里(移动 / 对调)或新节点已有身份的不算。
 */
function carryIdentity(level: SourceLevel, before: PmNode, after: PmNode): void {
  if (before.childCount !== after.childCount) return;
  const identity = identityOf(level);
  let kept: Set<PmNode> | null = null;
  for (let j = 0; j < before.childCount; j += 1) {
    const a = before.child(j);
    const b = after.child(j);
    if (a === b) continue;
    const i = identity.get(a);
    if (i === undefined || identity.has(b) || !sameBlock(a, b)) continue;
    if (!kept) {
      kept = new Set();
      after.forEach((child) => kept!.add(child));
    }
    if (!kept.has(a)) identity.set(b, i);
  }
}

const NO_CANDIDATES: readonly number[] = [];

/**
 * 与节点写法相同的原文块下标(同一节点直接命中;否则按类型 + 文字找到写法相同的那组,结果按节点记住)。写法相同是等价关系:原文块
 * 预先分组,每个节点只与各组的第一块比较,写法相同的节点拿到同一个数组(第 294 轮 A1 复审:逐个筛全表是 O(n²))。
 */
function candidatesIn(level: SourceLevel, node: PmNode): readonly number[] {
  const id = identityOf(level).get(node);
  if (id !== undefined) return [id];
  level.memo ??= new WeakMap();
  const memo = level.memo.get(node);
  if (memo) return memo;
  if (!level.byKey) {
    const byKey = new Map<string, number[][]>();
    level.blocks.forEach((b, i) => {
      const key = `${b.node.type.name}\u0000${b.node.textContent}`;
      const groups = byKey.get(key);
      const group = groups?.find((g) => sameBlock(b.node, level.blocks[g[0]!]!.node));
      if (group) group.push(i);
      else if (groups) groups.push([i]);
      else byKey.set(key, [[i]]);
    });
    level.byKey = byKey;
  }
  const groups = level.byKey.get(`${node.type.name}\u0000${node.textContent}`);
  const found = groups?.find((g) => sameBlock(node, level.blocks[g[0]!]!.node)) ?? NO_CANDIDATES;
  level.memo.set(node, found);
  return found;
}

/** 升序数组里第一个 ≥ x 的位置。 */
function lowerBound(list: readonly number[], x: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 一组候选在一次配对里的状态:已按出现次序用到第几个;`next` 跳过已用候选的并查集(位置 → 不早于它的第一个未用位置)。 */
interface GroupCursor {
  k: number;
  readonly next: Int32Array;
}

/** 组内不早于位置 `from` 的第一个未用候选的位置(没有 = 组长);已用的顺手链到下一个并压缩路径,摊还近 O(1)。 */
function firstFree(c: readonly number[], g: GroupCursor, used: ReadonlySet<number>, from: number): number {
  const { next } = g;
  let r = from;
  for (;;) {
    while (next[r] !== r) r = next[r]!;
    if (r < c.length && used.has(c[r]!)) next[r] = r + 1;
    else break;
  }
  for (let p = from; p !== r; ) {
    const q = next[p]!;
    next[p] = r;
    p = q;
  }
  return r;
}

/**
 * 逐个子块找原文块(-1 = 没有)。有多个候选(写法相同、没有身份的块,如写不出时按最近写出的内容重建的原文块是解析出的节点)时只在
 * 没用过的里选:先接着上一个原文块的那个;再按出现次序(同一组候选里的第 k 个块对第 k 个原文块,第 293 轮 A1 复审:别的块移到前面
 * 后,第一个标题不对上后一个写法不同的原文标题);再上一个之后的第一个(中间改了一块,后一个不对上前一个原文块,第 292 轮 A1);
 * 再任一个。都用过了(复制出的块)→ 第一个。每个块摊还近 O(1)(组按引用、每组计数器与跳过已用的游标;第 294 轮 A1 复审)。导出供测试。
 */
export function matchLevel(level: SourceLevel, nodes: readonly PmNode[]): number[] {
  const out: number[] = [];
  const used = new Set<number>();
  const cursors = new Map<readonly number[], GroupCursor>();
  let prev = -1;
  for (const node of nodes) {
    const c = candidatesIn(level, node);
    let i = -1;
    if (c.length === 1) i = c[0]!;
    else if (c.length > 1) {
      let g = cursors.get(c);
      if (!g) {
        g = { k: 0, next: Int32Array.from({ length: c.length + 1 }, (_, j) => j) };
        cursors.set(c, g);
      }
      const nth = c[g.k];
      g.k += 1;
      const after = lowerBound(c, prev + 1);
      if (c[after] === prev + 1 && !used.has(prev + 1)) i = prev + 1;
      else if (nth !== undefined && !used.has(nth)) i = nth;
      else {
        const a = firstFree(c, g, used, after);
        const b = a < c.length ? a : firstFree(c, g, used, 0);
        i = c[b] ?? c[0]!;
      }
    }
    out.push(i);
    if (i >= 0) {
      used.add(i);
      prev = i;
    }
  }
  return out;
}

/** 块本身与其中的各级子块(文字块里的行内内容不算;空段落不算)。 */
function blocksOf(node: PmNode): PmNode[] {
  const out = [node];
  node.descendants((n) => {
    if (n.isBlock && !isEmptyParagraph(n)) out.push(n);
    return !n.isTextblock;
  });
  return out;
}

function isList(node: PmNode): boolean {
  return node.type.name === 'bullet_list' || node.type.name === 'ordered_list';
}

/** 列表源码的首项符号(`-` / `*` / `+` / 有序的 `.` / `)`):相同符号的两个列表相邻即合并成一个(CommonMark 5.3)。 */
function listMarker(text: string): string {
  const m = /^[ \t]*(?:([-*+])|\d{1,9}([.)]))/.exec(text);
  return m ? (m[1] ?? `1${m[2]}`) : '';
}

// 开始条件 1–5 的 HTML 块(CommonMark 4.6)与各自的结束条件:不是空行,没有结束标记就延伸到文末
const HTML_BLOCK_ENDS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[ \t>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^ {0,3}<!--/, /^ {0,3}<!--(?:-?>|[\s\S]*?-->)/],
  [/^ {0,3}<\?/, /^ {0,3}<\?[\s\S]*?\?>/],
  [/^ {0,3}<![A-Za-z]/, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
];

/**
 * 段落以没有结束标记的开始条件 1–5 的 HTML 块结尾(原文最后一块是没闭合的 `<!--` / `<script>` …):它延伸到文末,后面的块都会
 * 并进去,且怎么写都闭合不了(HTML 原样写出)。
 */
function endsWithOpenHtml(node: PmNode): boolean {
  const last = node.type.name === 'paragraph' ? node.lastChild : null;
  if (last?.type.name !== 'html') return false;
  const value = String(last.attrs.value ?? '');
  const kind = HTML_BLOCK_ENDS.find(([start]) => start.test(value));
  return kind !== undefined && !kind[1].test(value) && htmlBlockInParagraph(value, node.childCount - 1);
}

/** 没闭合的围栏代码块 / `$$` 公式块(延伸到文末):后面再接块时不能原样写。 */
function isOpenEnded(source: string, block: SourceBlock): boolean {
  if (block.md.type !== 'code') return false;
  const text = source.slice(block.from, block.to);
  const fence = /^(`{3,}|~{3,}|\${2,})/.exec(text)?.[1];
  if (!fence) return false;
  const nl = text.lastIndexOf('\n');
  if (nl < 0) return true;
  const last = text.slice(nl + 1).trim();
  return !(last.length >= fence.length && last === fence[0]!.repeat(last.length));
}

interface Serializers {
  /**
   * 若干块按全文风格走 remark(无末尾换行);`avoid`:无序列表不用的符号(挨着的原样列表用着,同符号会合并);`fenceFirst`:第一块
   * 是缩进代码块时写成围栏(前面原样的块会吞掉它)。`afterList`:接在列表 / 脚注定义之后,写出的以空白开头(缩进的 HTML 块原文)
   * 会并进其最后一项,当作写不出。怎么写都与当前块不等价 → null。
   */
  run(nodes: readonly PmNode[], avoid?: ReadonlySet<string>, fenceFirst?: boolean, afterList?: boolean): string | null;
  /** 代码块走 remark 会写成缩进代码块(全文风格是缩进代码、没有语言):紧跟在列表后会并进列表项。 */
  indented(node: PmNode): boolean;
  /** `markdown` 单独解析回来与 `node` 写法相同(试解析)。 */
  fits(markdown: string, node: PmNode): boolean;
  /** 一个被改动的块,按其原文块的写法(无末尾换行);怎么写都与当前块不等价 → null(已报告,由调用方写回原文)。 */
  one(node: PmNode, counterpart: SourceBlock): string | null;
  /**
   * 整段走 remark 的段里的一张表格,按原文里一张被改动的表格的写法(未改的行原样、分隔行沿用);这样写不出 → null(交给 remark);
   * 原文是不规整表格且真被改了(也不能交给 remark,见 writeBlock)→ false(已报告写不出)。
   */
  table(node: PmNode, counterpart: SourceBlock): string | null | false;
}

/**
 * 整段走 remark 的块(拆分 / 合并 / 插入 / 移动):其中的表格依次对上原文里没有原样写出的表格(`tables`,按原文顺序,取用即移出),
 * 按其写法写(分隔行 `---` 不变成 `-`、未改的行原样);其余块照旧整段走 remark,块间一个空行(表格与前后的块之间本就是空行)。
 * 有一部分写不出 → null(已报告)。
 */
function serializeRun(
  run: readonly PmNode[],
  tables: SourceBlock[],
  ser: Serializers,
  avoid: ReadonlySet<string>,
  fenceFirst: boolean,
  afterList: boolean,
): string | null {
  if (tables.length === 0 || !run.some((node) => node.type.name === 'table')) return ser.run(run, avoid, fenceFirst, afterList);
  const pieces: Array<string | null> = [];
  let seg: PmNode[] = [];
  for (const node of run) {
    const cp = node.type.name === 'table' ? tables.shift() : undefined;
    const out = cp ? ser.table(node, cp) : null;
    if (out === false) return null;
    if (out === null) {
      seg.push(node);
      continue;
    }
    if (seg.length > 0) pieces.push(ser.run(seg, avoid, fenceFirst && pieces.length === 0, afterList && pieces.length === 0));
    seg = [];
    pieces.push(out);
  }
  if (seg.length > 0) pieces.push(ser.run(seg, avoid, fenceFirst && pieces.length === 0, afterList && pieces.length === 0));
  return pieces.includes(null) ? null : pieces.join('\n\n');
}

/**
 * 整体缩进 `n` 格的围栏代码块(原文,首行不含块前缩进)从 0 列写:其余各行按列去掉至多 `n` 列行首空白。CommonMark 4.5:内容行本就
 * 去掉至多开栏缩进的列数、闭合围栏可缩进 0–3 格 → 读回内容不变,info 串 / 围栏写法原样(调用方仍试解析,见 assemble 的 merges)。
 */
function dedent(text: string, n: number): string {
  if (n === 0) return text;
  // 按列去(第一百六十六轮 A1):tab 按 4 列制表位展开(CommonMark 2.2),只去掉一部分时剩下的列 micromark 按空格读进内容 → 写成空格
  return text.replace(/\n([ \t]*)/g, (_m, ws: string) => {
    let col = 0;
    let i = 0;
    for (; i < ws.length && col < n; i += 1) {
      const next = ws[i] === '\t' ? col + 4 - (col % 4) : col + 1;
      if (next > n) return `\n${' '.repeat(next - n)}${ws.slice(i + 1)}`;
      col = next;
    }
    return `\n${ws.slice(i)}`;
  });
}

/**
 * 围栏代码块原文 `block`(首行不含块前缩进)沿用开栏 / 闭栏行、内容换成 `node` 的(各非空行补块前缩进 `lead`;改了语言只换 info 串
 * 的第一个词)。原文不是围栏 / 没闭合 → `out` 为 null。`meta`:原文 info 串在语言之后还有内容(Milkdown 不存,只有沿用开栏行才写得出)。
 */
function keptFence(block: string, node: PmNode, lead: string): { out: string | null; meta: boolean } {
  const lines = block.split(/\r?\n/);
  const open = /^(`{3,}|~{3,}|\${2,})([ \t]*)(\S*)(.*)$/.exec(lines[0]!);
  if (!open) return { out: null, meta: false };
  const [, fence, space, word, rest] = open as unknown as [string, string, string, string, string];
  const math = fence[0] === '$';
  const meta = !math && /\S/.test(rest);
  const close = lines.length > 1 ? lines[lines.length - 1]! : '';
  if (!new RegExp(`^ {0,3}${math ? '\\$' : fence[0]}{${fence.length},}[ \\t]*$`).test(close)) return { out: null, meta };
  const language = String(node.attrs.language ?? '');
  if (!math && language === '' && word !== '') return { out: null, meta };
  const first = math || language === word ? lines[0]! : fence + space + language + rest;
  const content = node.textContent;
  // 空行不补(CRLF 文件里代码块内容的行尾带 \r)
  const body = content === '' ? [] : content.split('\n').map((line) => (/^\r?$/.test(line) ? line : lead + line));
  return { out: [first, ...body, close].join('\n'), meta };
}

/**
 * 顶层:原文块原样、块间原文照旧,其余走 remark(见文件头注释)。`inPlace(k, i)`:第 k 块是不是原文第 i 块原地改出来的(没被
 * 移走 / 剪切 / 删除过,见 Anchor);只在写不出时问。
 */
function assemble(
  bound: Bound,
  kids: readonly PmNode[],
  ser: Serializers,
  inPlace: (k: number, i: number) => boolean,
  onWhole: () => void,
): string {
  const { source, level } = bound;
  const { blocks, gaps } = level;
  const n = blocks.length;
  if (kids.length === 0) return n === 0 ? source : '';
  const orig = matchLevel(level, kids);
  // 后面还有块的没闭合 HTML 块:连同后面的块整段走 remark(试解析必定不等价 → 报告写不出、整篇写回原文,不静默并进 HTML)
  const openHtml = kids.findIndex((node, k) => k < kids.length - 1 && endsWithOpenHtml(node));
  if (openHtml >= 0) orig.fill(-1, openHtml);
  for (let k = 0; k < kids.length - 1; k += 1) {
    if (orig[k] === n - 1 && isOpenEnded(source, blocks[n - 1]!)) orig[k] = -1;
  }
  // 原文不相邻、原样拼接会合并的两个列表(同种同符号):并入 remark 那一段(由它决定换用列表符号等)。原样的无序列表挨着整段走
  // remark 的无序列表:不并入,那一段改用别的符号(avoid);符号不同的列表原样。
  // 列表 / 脚注定义 / 缩进代码块之后的缩进代码块(会并进前者):该代码块走 remark、写成围栏(fenceAt;围栏代码块原样)
  const sourceOf = (i: number): string => source.slice(blocks[i]!.from, blocks[i]!.to);
  // 原文块前的缩进(块可整体缩进 0–3 格;只认纯空格):原样写出的块不接在原文的块间空白之后时补上,否则缩进的围栏代码内容行、
  // 列表的续行 / 后续项相对开栏 / 首项错位(第一百六十四轮 A2 #1)
  const leadOf = (i: number): string => {
    const from = blocks[i]!.from;
    const lead = source.slice(source.lastIndexOf('\n', from - 1) + 1, from);
    return /^ *$/.test(lead) ? lead : '';
  };
  // 去掉块前缩进会变样的块:围栏代码(内容行相对开栏)、列表(续行 / 后续项相对首项);段落 / 标题 / 引用 / 表格等去掉无妨
  const leadMatters = (node: PmNode, i: number): boolean =>
    leadOf(i) !== '' && (node.type.name === 'code_block' || isList(node));
  // 列表 / 脚注定义:后面隔空行以空格开头的块可能并进其最后一项
  const swallows = (node: PmNode): boolean => isList(node) || node.type.name === 'footnote_definition';
  const indentedCode = (node: PmNode, i: number): boolean =>
    node.type.name === 'code_block' && (i < 0 ? ser.indented(node) : !/^ {0,3}(?:`{3,}|~{3,}|\${2,})/.test(sourceOf(i)));
  /**
   * 第 k-1、k 块原样拼接会合并:true;不会:false;`'fence'`:第 k 块须写成围栏;`'indent'`:第 k 块须走 remark(以空格开头,接在
   * 列表 / 脚注定义之后会并进其最后一项);其余字符串 = 改写的一侧须避开的符号(另一侧是原样的无序列表)。
   */
  const merges = (k: number): boolean | string => {
    const a = orig[k - 1]!;
    const b = orig[k]!;
    const left = kids[k - 1]!;
    const right = kids[k]!;
    const swallowsIndented = swallows(left);
    // 围栏代码(含 `$$`)不在此列:不接在原文块间空白之后时去掉块前缩进原样写(见 dedent),info 串 meta / 围栏写法不经 remark 丢失
    //(第一百六十五轮 A1 #1)。整体缩进的列表同样先去掉块前缩进原样写(续行 / 后续项相对首项不变),试解析不同才走 remark
    //(第 292 轮:此前一律 remark 重写,未触及的列表里 `\_`、`&copy;` 等写法被改)
    if (
      b >= 0 &&
      swallowsIndented &&
      right.type.name !== 'code_block' &&
      (/^ /.test(sourceOf(b)) || (leadMatters(right, b) && !ser.fits(dedent(sourceOf(b), leadOf(b).length), right)))
    ) {
      return 'indent';
    }
    if (right.type.name === 'code_block') {
      // 原样写的围栏紧跟列表 / 脚注定义(去掉块前缩进,见 dedent):试解析与当前块不同 → 走 remark(安全网,第一百六十六轮 A1)
      if (b >= 0 && swallowsIndented && !indentedCode(right, b) && !ser.fits(dedent(sourceOf(b), leadOf(b).length), right)) {
        return 'indent';
      }
      const swallows = swallowsIndented || indentedCode(left, a);
      return swallows && indentedCode(right, b) ? 'fence' : false;
    }
    if (!isList(left) || !isList(right) || left.type !== right.type) return false;
    if (a >= 0 && b >= 0) return listMarker(sourceOf(a)) === listMarker(sourceOf(b));
    return left.type.name === 'bullet_list' ? listMarker(sourceOf(a >= 0 ? a : b)) : true;
  };
  let avoid = new Map<number, Set<string>>();
  let fenceAt = new Set<number>();
  for (let changed = true; changed; ) {
    changed = false;
    avoid = new Map();
    fenceAt = new Set();
    for (let k = 1; k < kids.length; k += 1) {
      const a = orig[k - 1]!;
      const b = orig[k]!;
      if ((a >= 0 && b === a + 1) || (a < 0 && b < 0)) continue;
      const m = merges(k);
      if (m === 'fence') {
        // 前一块原样:该代码块所在那一段(以它开头)第一块写成围栏;前一块在 remark 那一段里:并入,由那一段一起写
        if (a >= 0 && b < 0) fenceAt.add(k);
        else {
          orig[k] = -1;
          changed = true;
        }
      } else if (m === 'indent') {
        orig[k] = -1;
        changed = true;
      } else if (m === true) {
        orig[k - 1] = -1;
        orig[k] = -1;
        changed = true;
      } else if (typeof m === 'string') {
        const r = a < 0 ? k - 1 : k;
        avoid.set(r, (avoid.get(r) ?? new Set()).add(m));
      }
    }
    // 一段两头都挨着符号不同的原样无序列表:剩不下 bullet 与 bulletOther 两个可用符号 → 照旧并入
    for (let s = 0; !changed && s < kids.length; s += 1) {
      if (orig[s]! >= 0 || (s > 0 && orig[s - 1]! < 0)) continue;
      let e = s;
      const union = new Set<string>();
      for (; e < kids.length && orig[e]! < 0; e += 1) avoid.get(e)?.forEach((m) => union.add(m));
      if (union.size < 2) continue;
      if (s > 0 && isList(kids[s - 1]!)) orig[s - 1] = -1;
      if (e < kids.length && isList(kids[e]!)) orig[e] = -1;
      changed = true;
    }
  }
  // 原文里没有原样写出的表格(被改动 / 删除):整段走 remark 的表格按它们的写法写(见 serializeRun)
  const used = new Set(orig);
  const spareTables = blocks.filter((block, i) => !used.has(i) && block.node.type.name === 'table');
  /** 原文块 `orig`(或其中的子块)与第 `at` 块以外的某块(或其中的子块)写法相同。只在写不出时用。 */
  const elsewhere = (orig: PmNode, at: number): boolean => {
    const mine = blocksOf(orig);
    return kids.some((kid, k) => k !== at && blocksOf(kid).some((n) => mine.some((m) => sameBlock(m, n))));
  };
  let out = '';
  // 已定整篇写回原文:仍把后面的块写一遍,让它们写不出的改动照样报告(lossyKind 按全部写不出的改动定文案)
  let whole = false;
  let a = -1; // 上一个原样写出的原文块
  for (let k = 0; k <= kids.length; ) {
    let r = k;
    while (r < kids.length && orig[r]! < 0) r += 1;
    const b = r < kids.length ? orig[r]! : n;
    const run = kids.slice(k, r);
    // 第 b 块前接的是它原文的块间空白(含块前缩进)
    let inGap = true;
    if (run.length === 0) {
      inGap = b === a + 1;
      out += inGap ? gaps[b]! : a < 0 ? '' : b === n ? gaps[n]! : '\n\n';
    } else if (
      !(openHtml >= k && openHtml < r) &&
      b - a - 1 === run.length &&
      run.every((node, j) => node.type === blocks[a + 1 + j]!.node.type)
    ) {
      // 与原文一一对应(只改了块内容):块间原文照旧,每块按原文块的写法;写不出 → 写回该块原文。只是按位置对上、并不是原文块
      // 原地改出来的(原文块被移走 / 剪切过去再改了,这里是别的块;第九十八轮审计 A 组)→ 整篇写回原文:只写回这一块会让它在
      // 磁盘上旧版、新版各一份。对上的原文块(或其中的子块)在编辑器别处也有写法相同的(如块里的文字被剪切成别处的一块)→ 同样
      for (let j = 0; j < run.length; j += 1) {
        const cp = blocks[a + 1 + j]!;
        const text = ser.one(run[j]!, cp);
        if (text === null && (!inPlace(k + j, a + 1 + j) || elsewhere(cp.node, k + j))) whole = true;
        out += gaps[a + 1 + j]!;
        out += text ?? source.slice(cp.from, cp.to);
      }
      out += gaps[b]!;
    } else {
      const marks = new Set<string>();
      for (let j = k; j < r; j += 1) avoid.get(j)?.forEach((m) => marks.add(m));
      const afterList = k > 0 && swallows(kids[k - 1]!);
      const text = serializeRun(run, spareTables, ser, marks, fenceAt.has(k), afterList);
      // 写不出(已报告,见 Serializers.run):整篇写回原文,不把写不出的结果写盘。不只写回这一段的原文:移动 / 复制 / 删除后
      // 这一段的块与原文第 a、b 块之间的原文块对不上号,分段写回会丢块(移进来的块两头都没写)或重复块
      if (text === null) {
        onWhole();
        return source;
      }
      out += a < 0 ? '' : '\n\n';
      out += text;
      // 原文没有块(空文件)→ 按 remark 以换行结尾;否则文末沿用原文(含「没有末尾换行」)
      out += b === n ? (n === 0 ? '\n' : gaps[n]!) : '\n\n';
      inGap = false;
    }
    if (r < kids.length) {
      // 不接在原文块间空白之后:补块前缩进;紧跟列表 / 脚注定义时不补(去掉缩进会变样的块已改走 remark,见 merges 的 'indent';
      // 围栏代码与列表各行去掉块前缩进,见 dedent)
      const text = source.slice(blocks[b]!.from, blocks[b]!.to);
      if (inGap) out += text;
      else if (r > 0 && swallows(kids[r - 1]!)) out += leadMatters(kids[r]!, b) ? dedent(text, leadOf(b).length) : text;
      else out += leadOf(b) + text;
    }
    a = b;
    k = r + 1;
  }
  // 原文最后一块是没闭合的围栏(它的区间吞掉了文末换行,gaps[n] 为空)且没有原样写在末尾(被改动 / 后面接了块 / 被删):
  // 原文以换行结尾 → 输出也以换行结尾,否则文末换行丢失
  if (n > 0 && gaps[n] === '' && !out.endsWith('\n') && isOpenEnded(source, blocks[n - 1]!)) {
    if (source.endsWith('\n')) out += source.endsWith('\r\n') ? '\r\n' : '\n';
  }
  if (whole) onWhole();
  return whole ? source : out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 表格:逐行

type Align = '' | 'l' | 'r' | 'c';

// 表格行拆格与「不规整表格锁源码模式」同一实现(见 milkdown-roundtrip-safety)
export { splitTableRow };

/** 表格有行的格数与表头不同(GFM:多的格忽略、缺的补空;Milkdown 编辑时把各行补齐到最宽一行)。 */
function isIrregularTable(table: PmNode): boolean {
  const columns = table.firstChild?.childCount ?? 0;
  for (let i = 1; i < table.childCount; i += 1) if (table.child(i).childCount !== columns) return true;
  return false;
}

/**
 * `node` 是不是不规整表格 `orig` 只被补了空格的样子(Milkdown 的表格规整在表格被事务碰到时补齐,如移动、改了又改回):
 * 行数相同,每行去掉若干空格后与原行逐格内容相同。
 */
function samePadded(node: PmNode, orig: PmNode): boolean {
  if (node.childCount !== orig.childCount) return false;
  for (let i = 0; i < node.childCount; i += 1) {
    const row = node.child(i);
    const before = orig.child(i);
    let j = 0;
    for (let c = 0; c < row.childCount; c += 1) {
      const cell = row.child(c);
      // 只比格的内容:规整时 Milkdown 会改格的对齐属性(按所在列),对齐只由分隔行决定,原文分隔行照旧
      if (j < before.childCount && cell.content.eq(before.child(j).content)) j += 1;
      else if (cell.textContent !== '' || cell.childCount > 1) return false;
    }
    if (j !== before.childCount) return false;
  }
  return true;
}

function alignOf(delimiterCell: string): Align {
  const l = delimiterCell.startsWith(':');
  const r = delimiterCell.endsWith(':') && delimiterCell.length > 1;
  return l && r ? 'c' : l ? 'l' : r ? 'r' : '';
}

interface TableStyle {
  readonly outer: boolean;
  readonly padding: boolean;
}

/** 按原表格的竖线 / 空格写一行(首尾单元格为空或只有一列时补首尾竖线,否则解析不成同一行)。 */
function joinTableRow(cells: readonly string[], style: TableStyle): string {
  const body = cells.join(style.padding ? ' | ' : '|');
  const outer = style.outer || cells.length < 2 || cells[0]!.trim() === '' || cells[cells.length - 1]!.trim() === '';
  if (!outer) return body;
  return style.padding ? `| ${body} |` : `|${body}|`;
}

function padCell(cell: string, width: number, align: Align): string {
  const gap = Math.max(0, width - cell.length);
  if (align === 'r') return ' '.repeat(gap) + cell;
  if (align === 'c') return ' '.repeat(Math.floor(gap / 2)) + cell + ' '.repeat(Math.ceil(gap / 2));
  return cell + ' '.repeat(gap);
}

function delimiterCell(align: Align, width: number): string {
  const left = align === 'l' || align === 'c' ? ':' : '';
  const right = align === 'r' || align === 'c' ? ':' : '';
  return left + '-'.repeat(Math.max(1, width - left.length - right.length)) + right;
}

/**
 * 新表格各列对应原表格的哪一列(-1 = 新插入的列):列数相同按位置;否则按表头各格文字取最长公共子序列(插入 / 删除列后,
 * 未变的列沿用原文的分隔行写法)。
 */
export function columnMap(orig: PmNode, node: PmNode): number[] {
  const heads = (table: PmNode): string[] => {
    const out: string[] = [];
    table.firstChild?.forEach((cell) => out.push(cell.textContent));
    return out;
  };
  const a = heads(orig);
  const b = heads(node);
  if (a.length === b.length) return b.map((_, i) => i);
  // LCS 表:lcs[i][j] = a[i..] 与 b[j..] 的最长公共子序列长度
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out = new Array<number>(b.length).fill(-1);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      out[j] = i;
      i += 1;
      j += 1;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return out;
}

/**
 * 分隔行各格:对应原表格某列且对齐未变 → 沿用原文那格(`---` 不变成 `-`);新列无对齐 → `---`;其余 → `fallback`。
 */
function delimiterCells(
  aligns: readonly Align[],
  origDelim: readonly string[],
  map: readonly number[],
  fallback: (al: Align, c: number) => string,
): string[] {
  return aligns.map((al, c) => {
    const m = map[c] ?? -1;
    if (m >= 0 && m < origDelim.length && alignOf(origDelim[m]!) === al) return origDelim[m]!;
    return m < 0 && al === '' ? '---' : fallback(al, c);
  });
}

/**
 * 去掉一行开头的容器前缀(列表项的缩进、引用的 `>`,可多层)。只用于表格的续行:表格行 / 分隔行本身不以 `>` 开头
 *(那样就是引用),行首空白在表格行里不算内容。
 */
function withoutContainerPrefix(line: string): string {
  return line.replace(/^[ \t>]*/, '');
}

function trimmedWidth(line: string): number {
  return line.trim().length;
}

/**
 * 被改动的表格:未改的行原样;改动的行按原表格的写法(竖线 / 空格;原表格按列对齐则重新对齐,列宽未变时未改的行仍原样);
 * 分隔行列数与对齐未变(对齐的表格还要列宽未变)则原样。拼不出 → null。
 */
function serializeTable(
  source: string,
  level: SourceLevel,
  node: PmNode,
  remarkOut: string,
  map: readonly number[],
): string | null {
  const rows = blockChildren(node);
  const lines = remarkOut.split('\n');
  if (lines.length !== rows.length + 1 || level.blocks.length < 1) return null;
  const parsed = lines.map(splitTableRow);
  const aligns = parsed[1]!.map(alignOf);
  const slice = (b: SourceBlock): string => source.slice(b.from, b.to);
  const origRows = level.blocks.map(slice);
  const orig = matchLevel(level, rows);
  // 改动的行逐格:与原文同一位置(行数未变时同一行、按 map 对应的列)那格相同的格沿用原文写法(remark 重写会改掉别的格里
  // `$`、转义等写法;第七十四轮审计 A3),其余按 remark
  const sameRows = rows.length === level.blocks.length;
  const cells = [parsed[0]!, ...parsed.slice(2)].map((row, j) => {
    if (orig[j]! >= 0 || !sameRows) return row;
    const before = level.blocks[j]!.node;
    const origCells = splitTableRow(origRows[j]!);
    if (origCells.length !== before.childCount || row.length !== rows[j]!.childCount) return row;
    return row.map((text, c) => {
      const m = map[c] ?? -1;
      return m >= 0 && m < before.childCount && sameBlock(rows[j]!.child(c), before.child(m)) ? origCells[m]! : text;
    });
  });
  // 列表项 / 引用里的表格:分隔行前有容器前缀(缩进、`>`),行区间(mdast 位置)本就不含
  const delimLine = level.gaps[1]!
    .split(/\r?\n/)
    .map(withoutContainerPrefix)
    .find((l) => l.trim() !== '')
    ?.trim();
  if (!delimLine) return null;
  const origDelim = splitTableRow(delimLine);
  const header = origRows[0]!.trim();
  const padded = (line: string): boolean => /[ \t]\||\|[ \t]/.test(line);
  const style: TableStyle = { outer: header.startsWith('|'), padding: padded(header) };
  // 按列对齐(Prettier):各行等宽,且分隔行与表头同样带空格(`| a | b |` + `|---|---|` 只是碰巧等宽)
  const aligned =
    padded(delimLine) === style.padding && [...origRows, delimLine].every((l) => trimmedWidth(l) === trimmedWidth(header));
  const sameShape = origDelim.length === aligns.length && origDelim.every((c, i) => alignOf(c) === aligns[i]);
  let widths: number[] = [];
  let widthsSame = true;
  if (aligned) {
    const min = origDelim.every((c) => c.length >= 3) ? 3 : 1;
    // 列没变时原文列宽(分隔行那格)也是下限:原文补白比最长内容宽时,改一格不缩列、不重排未改的行。「列没变」以原样保留的行为证:
    // 有一行原样保留、且其各格都非空又两两不同(移列 / 删一列再加一列必然改变这样的行;各格相同 / 有空格的行移列后可能看起来没变,
    // 改动的行又会被 remark 改写、行数也可能变,都不能作证)
    // 作证行还须在原文里没有别的行是它的列置换(同样几格、顺序不同):否则移列后它会对上那一行,看起来原样保留
    const origCellsOf = origRows.map(splitTableRow);
    const sortedKey = (row: readonly string[]): string => [...row].sort().join('\0');
    const witness = (o: number): boolean => {
      const row = origCellsOf[o]!;
      if (!row.every((text) => text !== '') || new Set(row).size !== row.length) return false;
      const key = sortedKey(row);
      const seq = row.join('\0');
      return !origCellsOf.some((other, k) => k !== o && other.join('\0') !== seq && sortedKey(other) === key);
    };
    const keepWidths = sameShape && orig.some((o) => o >= 0 && witness(o));
    widths = aligns.map((al, c) =>
      cells.reduce((max, row) => Math.max(max, (row[c] ?? '').length), Math.max(min, al === 'c' ? 3 : al ? 2 : 1, keepWidths ? origDelim[c]!.length : 0)),
    );
    widthsSame = sameShape && origDelim.every((c, i) => c.length === widths[i]);
  }
  const keep = (j: number): boolean => orig[j]! >= 0 && widthsSame;
  const format = (row: readonly string[]): string =>
    joinTableRow(aligned ? aligns.map((al, c) => padCell(row[c] ?? '', widths[c]!, al)) : row, style);
  const out: string[] = [];
  cells.forEach((row, j) => {
    out.push(keep(j) ? origRows[orig[j]!]! : format(row));
    if (j === 0) {
      if (sameShape && widthsSame) out.push(delimLine);
      else if (aligned) out.push(joinTableRow(aligns.map((al, c) => delimiterCell(al, widths[c]!)), style));
      else {
        // 列数 / 对齐变了:未变的列沿用原文那格,新列 `---`,改了对齐的列按原文首格的横线数写
        const dash = origDelim[0]?.replace(/:/g, '').length || 3;
        const fallback = (al: Align): string => delimiterCell(al, dash + (al === 'c' ? 2 : al ? 1 : 0));
        out.push(joinTableRow(delimiterCells(aligns, origDelim, map, fallback), style));
      }
    }
  });
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// 列表:逐项

/** 有序列表项原文开头的编号(`12.` / `3)` 的数字部分)。 */
const ORDERED_ITEM_NUMBER = /^([ \t]*)(\d+)(?=[.)])/;

/**
 * 有序项原文 `text`(原文里所在行编号前占 `column` 个字符,写出后占 `outColumn` 个)把编号换成 `n`:只换数字;编号位数或项的起始列
 * 变了,内容列随之变,按旧内容列缩进的续行(第二段、围栏代码、子列表……)在 `column` 处同步增减行首对齐空格(第一百六十二轮 A1),
 * 项内原文不动。只有空白的行同样处理:长度达到旧内容列的,超出部分属于代码块内容(围栏 / 缩进代码里的空白行),须同步(第一百
 * 六十三轮 A1);更短的(空行)不动。没缩进到旧内容列的行(懒续行、用制表符缩进的行)不动 —— 对不齐时读回不同,由调用方退回
 * 不重排编号的写法。
 */
function renumberItem(text: string, column: number, outColumn: number, n: number): string {
  const m = /^([ \t]*)(\d+)[.)]( *)(.?)/.exec(text)!;
  const delta = outColumn - column + String(n).length - m[2]!.length;
  const head = text.replace(ORDERED_ITEM_NUMBER, `$1${n}`);
  if (delta === 0) return head;
  // 旧内容列:编号 + 分隔符 + 其后空格(没有内容 / 5 格及以上 → 1 格,CommonMark 列表项规则)
  const spaces = m[3]!.length;
  const pad = spaces === 0 || spaces >= 5 || /^[\r\n]?$/.test(m[4]!) ? 1 : spaces;
  const width = m[1]!.length + m[2]!.length + 1 + pad;
  const lines = head.split('\n');
  for (let k = 1; k < lines.length; k += 1) {
    const line = lines[k]!;
    if (line.length < column + width || !/^ *$/.test(line.slice(column, column + width))) continue;
    lines[k] = line.slice(0, column) + (delta > 0 ? ' '.repeat(delta) : '') + line.slice(column + Math.max(0, -delta));
  }
  return lines.join('\n');
}

/**
 * 被改动的列表:未改的项原样(顺序编号的列表只按位置改编号,`renumber` 为 false 时不改),改动的项按原列表的符号 / 编号单独写。
 * 拼不出 / 没有能原样的项 → null。
 */
function serializeList(
  cp: SourceBlock,
  level: SourceLevel,
  node: PmNode,
  source: string,
  writeItem: (list: PmNode) => string,
  allowRenumber: boolean,
): string | null {
  const items = blockChildren(node);
  const orig = matchLevel(level, items);
  if (orig.every((i) => i < 0)) return null;
  const ordered = node.type.name === 'ordered_list';
  const start = Number(node.attrs.order ?? 1);
  const increment = inferMarkdownStyleParts(cp.md, source).incrementListMarker !== false;
  const between = level.blocks.length > 1 ? level.gaps[1]!.replace(/[ \t]+$/, '') : node.attrs.spread ? '\n\n' : '\n';
  const origText = level.blocks.map((b) => source.slice(b.from, b.to));
  // 原文编号顺序递增(n, n+1, …):增删项 / 缩进后未改的项也按位置重排编号(只换数字,项内原文不动),否则编号重复或跳号
  const numbers = origText.map((t) => Number(ORDERED_ITEM_NUMBER.exec(t)?.[2] ?? NaN));
  const renumber = allowRenumber && ordered && increment && numbers.every((n, k) => n === numbers[0]! + k);
  let out = '';
  // 原文某处所在行在它之前的缩进(顶层列表项可缩进 0–3 格;只认纯空格)
  const indentAt = (from: number): string => {
    const lead = source.slice(source.lastIndexOf('\n', from - 1) + 1, from);
    return /^ *$/.test(lead) ? lead : '';
  };
  // 改动的项按相邻未改项(前一项,没有则后一项)的项前缩进写(第一百六十三轮 A1 #2:此前从行首写,整体缩进的列表里新项后面的
  // 未改项 `  - b` 会成为新项的子项;第一百六十四轮 A2 #2:各项缩进不一(`- a\n - b\n  - c`)时按首项缩进写,后面缩进更多的未改项
  // 同样成为子项)。首项接在块前缩进之后(项前缩进算在块外)
  const listIndent = indentAt(cp.from);
  const own = orig.map((b) => (b >= 0 ? indentAt(level.blocks[b]!.from) : null));
  const indentOf = (j: number): string => {
    if (j === 0) return listIndent;
    for (let k = j - 1; k >= 0; k -= 1) if (own[k] !== null) return own[k]!;
    for (let k = j + 1; k < own.length; k += 1) if (own[k] !== null) return own[k]!;
    return listIndent;
  };
  items.forEach((item, j) => {
    const b = orig[j]!;
    if (j > 0) {
      const a = orig[j - 1]!;
      // 不与前一项原文相邻:项间空白统一写,项前缩进照原文(未改项)/ 相邻未改项(改动的项)—— 此前被去掉,未改的行变了样
      out += a >= 0 && b === a + 1 ? level.gaps[b]! : between + (b >= 0 ? own[j]! : indentOf(j));
    }
    if (b >= 0) {
      // 项在原文 / 写出后所在行的起始列(列表块本身从 cp.from 起;项前的缩进算在项间空白里)
      const column = (at: number): number => at - source.lastIndexOf('\n', at - 1) - 1;
      const nl = out.lastIndexOf('\n');
      const outColumn = nl < 0 ? column(cp.from) + out.length : out.length - nl - 1;
      out += renumber ? renumberItem(origText[b]!, column(level.blocks[b]!.from), outColumn, start + j) : origText[b]!;
      return;
    }
    const attrs = ordered ? { ...node.attrs, order: increment ? start + j : start } : node.attrs;
    // 写出的项从 0 列起算:续行(非空)同样加列表缩进
    out += writeItem(node.type.create(attrs, [item])).replace(/\n(?=[^\n])/g, `\n${indentOf(j)}`);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 块内文字:就地改原文

interface MdLeaf extends MdNode {
  readonly value?: string;
  readonly data?: { readonly isInline?: unknown };
}

/** 行内叶子(公式、硬换行、图片、行内 HTML……)在扁平文字里的占位。 */
const LEAF = '\uFFFC';
/** 扁平文字里按原文逐字对应的 mdast 节点。 */
const SPLICEABLE = new Set(['text', 'inlineCode']);

/** ProseMirror 块的扁平文字:文字逐字,其余叶子各一个占位。 */
function pmFlat(node: PmNode): string {
  let out = '';
  node.descendants((n) => {
    if (n.isText) out += n.text;
    else if (n.isLeaf) out += LEAF;
    return true;
  });
  return out;
}

interface FlatLeaf {
  readonly md: MdLeaf;
  readonly at: number;
}

/** Milkdown 把文字里的换行拆成 isInline 的 break(软换行),拆出的文字 / break 没有位置。 */
function isSplitPiece(node: MdLeaf): boolean {
  return node.position === undefined && (node.type === 'text' || (node.type === 'break' && node.data?.isInline === true));
}

interface FlatMd {
  readonly text: string;
  readonly leaves: readonly FlatLeaf[];
  /** 节点边界:扁平文字下标 → 原文偏移(节点之间插字的候选处)。 */
  readonly edges: ReadonlyArray<{ readonly at: number; readonly offset: number }>;
}

/** mdast 块的扁平文字(与 pmFlat 同口径)、可就地改的叶子与节点边界。 */
function mdFlat(md: MdLeaf): FlatMd {
  let text = '';
  const leaves: FlatLeaf[] = [];
  const edges: Array<{ at: number; offset: number }> = [];
  const edge = (offset: number | undefined): void => {
    if (offset !== undefined) edges.push({ at: text.length, offset });
  };
  const walk = (parent: MdLeaf): void => {
    const kids = (parent.children ?? []) as readonly MdLeaf[];
    for (let i = 0; i < kids.length; i += 1) {
      const node = kids[i]!;
      edge(node.position?.start.offset);
      if (isSplitPiece(node)) {
        // 被拆开的一段文字合回一个叶子(软换行记作 `\n`,扁平文字里仍是一个占位),区间取前后有位置的兄弟之间
        let j = i;
        let value = '';
        const at = text.length;
        for (; j < kids.length && isSplitPiece(kids[j]!); j += 1) {
          const piece = kids[j]!;
          value += piece.type === 'text' ? (piece.value ?? '') : '\n';
          text += piece.type === 'text' ? (piece.value ?? '') : LEAF;
        }
        const from = i > 0 ? kids[i - 1]!.position?.end.offset : parent.position?.start.offset;
        const to = j < kids.length ? kids[j]!.position?.start.offset : parent.position?.end.offset;
        if (from !== undefined && to !== undefined) {
          leaves.push({ md: { type: 'text', value, position: { start: { offset: from }, end: { offset: to } } }, at });
        }
        i = j - 1;
      } else if (typeof node.value === 'string' && (SPLICEABLE.has(node.type) || node.type === 'code')) {
        if (SPLICEABLE.has(node.type)) leaves.push({ md: node, at: text.length });
        // 代码块在文档里按 LF 存(milkdown-math codeBlockMathSchema):同口径,CRLF 文件里两边才对得上
        text += node.type === 'code' ? node.value.replace(/\r\n?/g, '\n') : node.value;
      } else if (node.children) walk(node);
      else text += LEAF;
      edge(node.position?.end.offset);
    }
  };
  walk(md);
  return { text, leaves, edges };
}

/** 原文 `at` 处是解析出的 `text`:原文的 NUL 解析成 U+FFFD(CommonMark 2.3),两者算同一字符(第 290 轮 B 组)。 */
function sourceHas(source: string, text: string, at: number): boolean {
  if (source.startsWith(text, at)) return true;
  if (!text.includes('�') || at + text.length > source.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    const c = source[at + i];
    if (c !== text[i] && !(c === '\0' && text[i] === '�')) return false;
  }
  return true;
}

/** CommonMark 可反斜杠转义的 ASCII 标点(2.4)。 */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/**
 * 内容的一行在原文 at 处的逐字对位:第 i 个字符在原文里的起点(末项 = 行尾之后)。文字节点里原文可在 ASCII 标点前多一个 `\`
 *(转义,CommonMark 2.4:解析值去掉了它);NUL 读成 U+FFFD。对不上 → null。
 */
function lineOffsets(source: string, text: string, at: number, escapes: boolean): number[] | null {
  const offsets: number[] = [];
  let c = at;
  for (let i = 0; i < text.length; i += 1) {
    const ch = source[c];
    offsets.push(c);
    if (escapes && ch === '\\' && source[c + 1] === text[i] && ESCAPABLE.test(text[i]!)) c += 2;
    else if (ch === text[i] || (ch === '\0' && text[i] === '\uFFFD')) c += 1;
    else return null;
  }
  offsets.push(c);
  return offsets;
}

/**
 * 叶子内容第 a..b 个字符在原文里的区间:内容按行切开,逐行在原文里找(行内代码先跳过开头的反引号,`skipPad` 时再跳过补的一个空格 / 换行;行与行之间
 * 只能是行尾空白、换行与容器前缀 `>` / 缩进;文字里的反斜杠转义见 lineOffsets)。对不上(实体……)→ null。
 */
function leafRange(source: string, leaf: MdLeaf, a: number, b: number, skipPad: boolean): readonly [number, number] | null {
  const start = leaf.position?.start.offset;
  const end = leaf.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  const value = leaf.value ?? '';
  const lines = value.split(/\r\n|\n|\r/);
  let cursor = start;
  if (leaf.type === 'inlineCode') {
    cursor += /^`*/.exec(source.slice(start, end))![0].length;
    // 两端补的一个空格(或换行,续行带容器前缀)
    const pad = / |(?:\r\n|\n|\r)[ \t>]*/y;
    pad.lastIndex = cursor;
    if (skipPad && pad.exec(source)) cursor = pad.lastIndex;
    else if (skipPad) return null;
  }
  // 叶子从行首起(如紧跟硬换行的软换行段,区间从硬换行之后起算):跳过该行的容器前缀 `>` / 缩进
  if (/[\r\n]/.test(source.charAt(cursor - 1)) && !sourceHas(source, lines[0]!, cursor)) {
    const prefix = /[ \t>]*/y;
    prefix.lastIndex = cursor;
    prefix.exec(source);
    cursor = prefix.lastIndex;
  }
  let offset = 0; // 当前行在 value 里的起点
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (i > 0) {
      const gap = /[ \t]*(?:\r\n|\n|\r)[ \t>]*/y;
      gap.lastIndex = cursor;
      if (!gap.exec(source)) return null;
      cursor = gap.lastIndex;
    }
    // 文字里的反斜杠转义按对位跳过(此前对不上就整块交给 remark 重写,同一段里其余的 `\_` `\*` `\[` 被去掉)
    const at = lineOffsets(source, line, cursor, leaf.type === 'text');
    if (!at || at[line.length]! > end) return null;
    if (a >= offset && b <= offset + line.length) return [at[a - offset]!, at[b - offset]!];
    offset += line.length + (/^\r\n/.test(value.slice(offset + line.length)) ? 2 : 1);
    cursor = at[line.length]!;
    if (a < offset) return null; // 改动跨行
  }
  return null;
}

/**
 * 只改了块里一处文字(打字 / 删字,标记与结构不变):在原文里就地替换那几个字 —— 块里其余字节不变(remark 重写整块会改掉
 * 跨行行内代码里的换行、两端空格等)。替换后用同一解析器解析回来须与当前块相同,否则 null。
 */
function spliceText(source: string, cp: SourceBlock, node: PmNode, roundTrips: (md: string, node: PmNode) => boolean): string | null {
  const before = pmFlat(cp.node);
  const after = pmFlat(node);
  const flat = mdFlat(cp.md as MdLeaf);
  if (flat.text !== before || before === after) return null;
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p += 1;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q += 1;
  const e = before.length - q;
  const insert = after.slice(p, after.length - q);
  if (before.slice(p, e).includes(LEAF) || insert.includes(LEAF)) return null;
  // 候选处:含改动处的文字 / 行内代码叶子;纯插入还可以在两个节点之间(如行内代码与公式之间)
  const ranges: Array<readonly [number, number]> = [];
  for (const leaf of flat.leaves) {
    if (p < leaf.at || e > leaf.at + leaf.md.value!.length) continue;
    // 行内代码两端可能补了一个空格(内容本身也可能以空格开头):两种对齐都试
    for (const skipPad of leaf.md.type === 'inlineCode' ? [false, true] : [false]) {
      const range = leafRange(source, leaf.md, p - leaf.at, e - leaf.at, skipPad);
      if (range) ranges.push(range);
    }
  }
  if (p === e) for (const { at, offset } of flat.edges) if (at === p) ranges.push([offset, offset]);
  const block = source.slice(cp.from, cp.to);
  const tried = new Set<string>();
  for (const [from, to] of ranges) {
    const key = `${from}:${to}`;
    if (from < cp.from || to > cp.to || tried.has(key)) continue;
    tried.add(key);
    const out = block.slice(0, from - cp.from) + insert + block.slice(to - cp.from);
    if (roundTrips(out, node)) return out;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// 字符引用:整块重写时未改动文字里的照原写法

/** 实体 / 数字字符引用(CommonMark 2.5);是否有效、解码成什么由解析器定。NUL 同样换回(解析成 U+FFFD,CommonMark 2.3)。 */
const CHAR_REF = /&(?:#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});|\0/g;

/** mdast 块里文字节点在原文里的区间(其中的字符引用读成了字符;拆开的软换行段取前后有位置的兄弟之间,同 mdFlat)。 */
function textRanges(md: MdLeaf, out: Array<readonly [number, number]> = []): Array<readonly [number, number]> {
  const kids = (md.children ?? []) as readonly MdLeaf[];
  kids.forEach((node, i) => {
    const from = isSplitPiece(node) ? (i > 0 ? kids[i - 1]!.position?.end.offset : md.position?.start.offset) : node.position?.start.offset;
    const next = kids.slice(i + 1).find((k) => !isSplitPiece(k));
    const to = isSplitPiece(node) ? (next ? next.position?.start.offset : md.position?.end.offset) : node.position?.end.offset;
    if (node.type === 'text' && from !== undefined && to !== undefined) out.push([from, to]);
    else if (node.children) textRanges(node, out);
  });
  return out;
}

/**
 * 被改动的块整块按 remark 重写(加标记、改结构)时,mdast 没有字符引用节点,未改动文字里的 `&nbsp;` / `&#8203;` / `&amp;` /
 * `&lt;`… 被写成字符本身(看不见的空白、`\<`)。原文块(字符引用换成其解码值)与写出结果按字符求差异,字符引用落在公共段里
 * (写出的仍是同一字符)→ 换回原写法(remark 为它加的反斜杠一并去掉)。`decode`:字符引用的值(无效 → null)。调用方试解析确认不变。
 */
function keepCharRefs(
  block: string,
  base: number,
  ranges: ReadonlyArray<readonly [number, number]>,
  out: string,
  decode: (ref: string) => string | null,
): string {
  const refs: Array<{ at: number; len: number; text: string }> = [];
  let decoded = '';
  let last = 0;
  for (const m of block.matchAll(CHAR_REF)) {
    const at = m.index;
    // NUL 在哪都读成 U+FFFD(行内代码 / 代码块里也是,第 290 轮 B 组);字符引用只在文字里解码
    const nul = m[0] === '\0';
    if (!nul && !ranges.some(([f, t]) => base + at >= f && base + at + m[0].length <= t)) continue;
    const value = nul ? '�' : decode(m[0]);
    if (!value) continue;
    decoded += block.slice(last, at);
    refs.push({ at: decoded.length, len: value.length, text: m[0] });
    decoded += value;
    last = at + m[0].length;
  }
  if (refs.length === 0) return out;
  decoded += block.slice(last);
  // 写出结果同样读成解析值来对位(原地改的结果含原文的 NUL / 字符引用,remark 也会写 `&#x20;` 等):落在这类写法上的不换 —— 它已是
  // 原文写法(或同值的另一写法)。NUL、解析成 U+FFFD 的字符引用、真 U+FFFD 解析后同形,按值对位分不清谁是谁,只换写成字符本身的
  //(第 291 / 292 轮 A1:此前 `x\0�y` 打字得 `x\0\0Zy`、`A &#xFFFD;\0 bend` 打字得 `A &#xFFFD;&#xFFFD; bendZ`)
  let values = '';
  const rawAt: number[] = []; // values 第 i 个字符在 out 里的位置;-1 = 属于字符引用 / NUL 写法
  let prev = 0;
  for (const m of out.matchAll(CHAR_REF)) {
    const value = m[0] === '\0' ? '�' : decode(m[0]);
    if (!value) continue;
    for (let i = prev; i < m.index; i += 1) rawAt.push(i);
    for (let i = 0; i < value.length; i += 1) rawAt.push(-1);
    values += out.slice(prev, m.index) + value;
    prev = m.index + m[0].length;
  }
  for (let i = prev; i < out.length; i += 1) rawAt.push(i);
  values += out.slice(prev);
  const changes = documentChanges(decoded, values);
  const edits: Array<readonly [number, number, string]> = [];
  let c = 0;
  let delta = 0;
  for (const ref of refs) {
    for (; c < changes.length && changes[c]!.to <= ref.at; c += 1) delta += changes[c]!.insert.length - (changes[c]!.to - changes[c]!.from);
    if (c < changes.length && changes[c]!.from < ref.at + ref.len) continue; // 改动处
    const q = ref.at + delta;
    const span = rawAt.slice(q, q + ref.len);
    if (span.some((at) => at < 0)) continue;
    const escaped = c > 0 && changes[c - 1]!.to === ref.at && changes[c - 1]!.insert.endsWith('\\');
    edits.push([escaped ? rawAt[q - 1]! : span[0]!, span[span.length - 1]! + 1, ref.text]);
  }
  let kept = out;
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const [from, to, text] = edits[i]!;
    kept = kept.slice(0, from) + text + kept.slice(to);
  }
  return kept;
}

// ---------------------------------------------------------------------------------------------------------------------

interface ProcessorLike {
  data(key: 'settings'): Record<string, unknown> | undefined;
  data(key: 'toMarkdownExtensions'): readonly ToMarkdownExtension[] | undefined;
  parse(markdown: string): unknown;
  runSync(tree: unknown, file?: string): unknown;
}

type NodeHandler = (node: unknown, parent: unknown, state: unknown, info: unknown) => string;

interface ToMarkdownExtension {
  readonly handlers?: Readonly<Record<string, unknown>>;
  readonly extensions?: readonly ToMarkdownExtension[];
}

/** mdast-util-to-markdown 扩展(含嵌套)里生效的表格处理器(remark-gfm 的 gfmTableToMarkdown;同 configure:后者覆盖前者)。 */
function tableHandlerOf(exts: readonly ToMarkdownExtension[] | undefined): NodeHandler | null {
  let found: NodeHandler | null = null;
  for (const ext of exts ?? []) {
    found = tableHandlerOf(ext.extensions) ?? found;
    const own = ext.handlers?.table;
    if (typeof own === 'function') found = own as NodeHandler;
  }
  return found;
}

/** 各块里(不含块本身)的表格,按文档顺序;表格里不再找。 */
function tablesIn(nodes: readonly PmNode[]): PmNode[] {
  const out: PmNode[] = [];
  for (const node of nodes) {
    node.descendants((n) => {
      if (n.type.name !== 'table') return true;
      out.push(n);
      return false;
    });
  }
  return out;
}

/** mdast 块里(不含块本身)的表格,按文档顺序。 */
function mdTablesIn(md: MdNode, out: MdNode[] = []): MdNode[] {
  for (const child of md.children ?? []) {
    if (child.type === 'table') out.push(child);
    else mdTablesIn(child, out);
  }
  return out;
}
type Serializer = (doc: PmNode) => string;

/** 原文 `from` 处块前的缩进(只认纯空格;否则空串)。 */
function leadBefore(source: string, from: number): string {
  return /^ *$/.exec(source.slice(source.lastIndexOf('\n', from - 1) + 1, from))?.[0] ?? '';
}

function stripNewline(s: string): string {
  return s.endsWith('\n') ? s.slice(0, -1) : s;
}

/** 保守写法:地址同文的链接写 `<url>`,文字里的 `$` 与反引号一律转义(continuoSafeEscapes 见 milkdown-math / milkdown-markdown-style)。 */
const SAFE_STYLE: Readonly<Record<string, unknown>> = { continuoAutolink: 'angle', continuoSafeEscapes: true };

/** 整段走 remark 的块解析回来不同时依次试的写法。 */
const RUN_FALLBACKS: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { continuoInlineCodeEol: 'keep' },
  SAFE_STYLE,
  { ...SAFE_STYLE, continuoInlineCodeEol: 'keep' },
];

/**
 * 同一文字节点上新开的几个标记的嵌套顺序(@milkdown/transformer 按 `spec.priority` 排,同优先级延续更远的在外):
 * `upstream` 照上游;`link-outer` 链接在最外;`priority` 只按优先级(同优先级按 schema 顺序,即 7.23.0 及更早的上游写法)。
 * 上游写法写不出时依次退回后两种(第九十五轮审计 A 组):链接紧贴前面的字母 / 汉字、标记从链接延续到其后的文字时,
 * `参见~~[文档](u)第三节~~` 的 `~~` 前是字母、后是标点,按 CommonMark / GFM flanking 规则开不了;链接在外写成
 * `参见[~~文档~~](u)~~第三节~~`。最后一种保证上游任一写法能写出的这里也写得出。导出供差分测试换用。
 */
export type MarkOrder = 'upstream' | 'link-outer' | 'priority';
export const MARK_ORDERS: MarkOrder[] = ['upstream', 'link-outer', 'priority'];

/** 按 `order` 临时改各标记类型的 `spec.priority`(序列化是同步的,写完即还原)。 */
function withMarkOrder<T>(schema: Schema, order: MarkOrder, fn: () => T): T {
  if (order === 'upstream') return fn();
  const specs = Object.values(schema.marks).map((type) => type.spec as { priority?: number });
  const saved = specs.map((spec) => spec.priority);
  specs.forEach((spec, rank) => {
    if (order === 'link-outer') {
      if (spec === schema.marks.link?.spec) spec.priority = 0;
    } else spec.priority ??= 50 + rank / 1000;
  });
  try {
    return fn();
  } finally {
    specs.forEach((spec, i) => {
      if (saved[i] === undefined) delete spec.priority;
      else spec.priority = saved[i];
    });
  }
}

/** 段落首尾的空格 / 制表符去掉(去空的文字节点一并去掉);没有可去的 → 原节点。 */
function trimEdges(para: PmNode): PmNode {
  const kids: PmNode[] = [];
  para.forEach((child) => kids.push(child));
  const trim = (i: number, re: RegExp): boolean => {
    const child = kids[i]!;
    if (!child.isText) return false;
    const text = child.text!.replace(re, '');
    if (text === child.text) return false;
    if (text === '') kids.splice(i, 1);
    else kids[i] = child.type.schema.text(text, child.marks);
    return true;
  };
  let changed = false;
  while (kids.length > 0 && trim(0, /^[ \t]+/)) changed = true;
  while (kids.length > 0 && trim(kids.length - 1, /[ \t]+$/)) changed = true;
  return changed ? para.copy(Fragment.fromArray(kids)) : para;
}

/**
 * 表格各格首尾的空格 / 制表符去掉:GFM 解析时忽略格首尾空白(Typora、GitHub 同),格内打的首尾空格(如 `a|b `)写不进 Markdown,
 * 比较写法时不算差别 —— 否则任何写法解析回来都「不同」,整张表的改动被当作写不出(第七十四轮审计 A1)。不是表格 / 没有可去的 → 原节点。
 */
export function withTrimmedCells(node: PmNode): PmNode {
  if (node.type.name !== 'table') return node;
  let changed = false;
  const rows: PmNode[] = [];
  node.forEach((row) => {
    const cells: PmNode[] = [];
    row.forEach((cell) => {
      const paras: PmNode[] = [];
      cell.forEach((p) => paras.push(p.isTextblock ? trimEdges(p) : p));
      const same = paras.every((p, i) => p === cell.child(i));
      cells.push(same ? cell : cell.copy(Fragment.fromArray(paras)));
    });
    const same = cells.every((c, i) => c === row.child(i));
    if (!same) changed = true;
    rows.push(same ? row : row.copy(Fragment.fromArray(cells)));
  });
  return changed ? node.copy(Fragment.fromArray(rows)) : node;
}

// ---------------------------------------------------------------------------------------------------------------------
// 等价:写不进 Markdown 的差别之外完全相同

/** 写不进 Markdown 的属性:列表 / 列表项松紧(紧凑项里的两块之间必须空行,见 milkdown-markdown-style joinTightItem)等。 */
const UNWRITABLE_ATTRS: Readonly<Record<string, readonly string[]>> = {
  heading: ['id'],
  bullet_list: ['spread'],
  ordered_list: ['spread'],
  list_item: ['label', 'listType', 'spread'],
  code_block: ['math'], // 另按 codeMathKey 比
  math_inline: ['raw'], // 公式原文(未改的公式按原文写),不是内容
  table_cell: ['alignment'], // 对齐只由分隔行(按表头格)决定,数据格各自的对齐写不出
};

/**
 * 列表项的任务框写不出:GFM 的 `[ ]` 只能在项的首段开头(项为空 / 首块不是有内容的段落时无处可写);有序列表的任务项 Milkdown
 * 序列化本就丢勾选框(见 editor-milkdown-roundtrip-verbatim README「退回风格推断的结构」)。
 */
function checkedUnwritable(item: PmNode, ordered: boolean): boolean {
  const first = item.firstChild;
  return ordered || !first || first.type.name !== 'paragraph' || inlineKids(first).length === 0;
}

/** 代码块写成 `$$` 公式块还是代码块(math:null = 编辑器里新建,按语言)与公式块开栏行之后的文字。 */
function codeMathKey(node: PmNode): string {
  const math = node.attrs.math as { meta?: string | null } | false | null;
  const isMath = String(node.attrs.language ?? '').toLowerCase() === 'latex' && math !== false;
  return isMath ? `math:${math?.meta ?? ''}` : 'code';
}

/**
 * 段落里须独占成块的 HTML(段首的 HTML 块、段中原是 HTML 块的内容)前后还有行内内容:写出时之间空行(见 milkdown-markdown-style
 * htmlMarkdown),比较时按几段看。
 */
function splitHtmlBlockParagraph(node: PmNode): PmNode[] {
  if (node.type.name !== 'paragraph' || node.childCount < 2) return [node];
  const out: PmNode[] = [];
  let seg: PmNode[] = [];
  node.forEach((child, _offset, i) => {
    if (child.type.name !== 'html' || !htmlBlockInParagraph(String(child.attrs.value ?? ''), i)) {
      seg.push(child);
      return;
    }
    if (seg.length > 0) out.push(node.copy(Fragment.fromArray(seg)));
    out.push(node.copy(Fragment.from(child)));
    seg = [];
  });
  if (seg.length > 0) out.push(node.copy(Fragment.fromArray(seg)));
  return out.length > 1 ? out : [node];
}

/** 容器的子块(拆开段落里独占成块的 HTML、去掉空段落 —— 含只剩空白 / 硬换行的)。 */
export function flowKids(nodes: readonly PmNode[]): PmNode[] {
  return nodes.flatMap(splitHtmlBlockParagraph).filter((n) => !(n.type.name === 'paragraph' && inlineKids(n).length === 0));
}

/**
 * 文字块的行内内容:脚注引用按其写法 `[^label]` 当文字(被比较的块单独解析时没有文档里的脚注定义,引用读回成文字),相邻同标记的
 * 文字合并;去掉首尾硬换行与首尾空白(Markdown 写不出:段首空白被解析器去掉、段末 `\` 是字面反斜杠)。`flat`:不能换行的结构
 *(表格单元格、标题)里换行 / 硬换行写成空格(见 withSingleLineCells、milkdown-markdown-style hardBreak),按空格比。
 */
function inlineKids(node: PmNode, flat = false): PmNode[] {
  const schema = node.type.schema;
  const kids: PmNode[] = [];
  const push = (n: PmNode): void => {
    const prev = kids[kids.length - 1];
    if (prev?.isText && n.isText && prev.sameMarkup(n)) kids[kids.length - 1] = schema.text(prev.text! + n.text!, n.marks);
    else kids.push(n);
  };
  const inParagraph = node.type.name === 'paragraph' && !flat;
  node.forEach((original) => {
    const c = withoutUnwritableMarks(original, inParagraph);
    if (c.type.name === 'footnote_reference') push(schema.text(`[^${String(c.attrs.label ?? '')}]`, c.marks));
    else if (flat && c.type.name === 'hardbreak') push(schema.text(' ', c.marks));
    else if (!c.isText || !/[\r\n]/.test(c.text!)) push(c);
    else if (flat) push(schema.text(c.text!.replace(/[ \t]*(?:\r\n|\r|\n)[ \t]*/g, ' '), c.marks));
    else {
      // 文字里的换行写出来是软换行(Milkdown 解析成 isInline 的 hardbreak)
      c.text!.split(/\r\n|\r|\n/).forEach((piece, i) => {
        if (i > 0) push(schema.nodes.hardbreak!.create({ isInline: true }));
        if (piece !== '') push(schema.text(piece, c.marks));
      });
    }
  });
  unmarkSpaces(kids);
  trimAroundSoftBreaks(kids);
  const trim = (i: number, re: RegExp): void => {
    const c = kids[i]!;
    const text = c.text!.replace(re, '');
    if (text === '') kids.splice(i, 1);
    else kids[i] = schema.text(text, c.marks);
  };
  for (let changed = true; changed && kids.length > 0; ) {
    changed = false;
    if (kids[0]!.type.name === 'hardbreak') {
      kids.shift();
      changed = true;
    } else if (kids[0]!.isText && /^[ \t]/.test(kids[0]!.text!)) {
      trim(0, /^[ \t]+/);
      changed = true;
    }
  }
  for (let changed = true; changed && kids.length > 0; ) {
    changed = false;
    const l = kids.length - 1;
    if (kids[l]!.type.name === 'hardbreak') {
      kids.pop();
      changed = true;
    } else if (kids[l]!.isText && /[ \t]$/.test(kids[l]!.text!)) {
      trim(l, /[ \t]+$/);
      changed = true;
    }
  }
  return kids;
}

/**
 * 行内节点上写不出的标记(第九十六轮审计 B 组):
 *  - 软换行 / 硬换行上的任何标记(看不见;选区边缘落在换行上时带上,写出时换行在标记外);
 *  - 非文字节点上的行内代码(只包文字,图片 / 行内 HTML / 公式 / 换行处断开,见 milkdown-markdown-style inlineCodeTextOnlySchema);
 *  - 段落里只能独占成块的 HTML 上的任何标记(写在标记外成块,见 milkdown-markdown-style splitAtBlockHtml);
 *  - 文字与地址同文的链接(GFM 自动链接形状):去掉链接后的网址写出来仍被 GFM 读成链接(连 `https\://…` 也是),纯文字网址写不出。
 */
function withoutUnwritableMarks(c: PmNode, inParagraph: boolean): PmNode {
  if (c.marks.length === 0) return c;
  let marks: readonly Mark[];
  if (c.isText) marks = c.marks.filter((m) => !(m.type.name === 'link' && autolinkShaped(String(m.attrs.href ?? ''), c.text!)));
  else if (c.type.name === 'hardbreak' || (inParagraph && c.type.name === 'html' && blockOnlyHtml(String(c.attrs.value ?? '')))) marks = [];
  else marks = c.marks.filter((m) => !m.type.spec.code);
  return marks.length === c.marks.length ? c : c.mark(marks);
}

/** 链接地址就是文字(GFM 自动链接:网址、`www.` 补 `http://`、邮箱补 `mailto:`)。 */
function autolinkShaped(href: string, text: string): boolean {
  return href === text || href === `mailto:${text}` || (text.startsWith('www.') && href === `http://${text}`);
}

/**
 * 空白上的加粗 / 斜体 / 删除线 / 链接写不出:标记首尾的空白 Milkdown 序列化时移到标记外(@milkdown/transformer SerializerState
 * moveSpaces;CommonMark 6.2 `** x**` 也不是加粗),嵌套标记里的空白随内层标记一起移出,读回在标记外;显示上没有差别。比较时
 * 空白不带这些标记(行内代码里的空白是内容,照旧),再合并相邻同标记的文字。就地改 `kids`。
 */
function unmarkSpaces(kids: PmNode[]): void {
  const plain = (k: PmNode): boolean => k.isText && k.marks.length > 0 && !k.marks.some((m) => m.type.spec.code);
  if (!kids.some((k) => plain(k) && /\s/.test(k.text!))) return;
  const schema = kids[0]!.type.schema;
  const out: PmNode[] = [];
  const push = (n: PmNode): void => {
    const prev = out[out.length - 1];
    if (prev?.isText && n.isText && prev.sameMarkup(n)) out[out.length - 1] = schema.text(prev.text! + n.text!, n.marks);
    else out.push(n);
  };
  for (const k of kids) {
    if (!plain(k)) push(k);
    else for (const s of k.text!.split(/(\s+)/)) if (s !== '') push(schema.text(s, /^\s/.test(s) ? [] : k.marks));
  }
  kids.length = 0; // 逐个放回(不展开成实参:一段里十几万个片段会栈溢出)
  for (const o of out) kids.push(o);
}

/**
 * 软换行(文字里的换行)两侧的空格 / 制表符写不出:行尾空白被解析器去掉(两个以上则成硬换行,另由属性比出),下一行行首的空白
 * 也被去掉(同段首空白;remark 只在部分情形写成 `&#x20;`)。就地改 `kids`。
 */
function trimAroundSoftBreaks(kids: PmNode[]): void {
  const trim = (i: number, re: RegExp): void => {
    const c = kids[i];
    if (!c?.isText) return;
    const text = c.text!.replace(re, '');
    if (text === '') kids.splice(i, 1);
    else if (text !== c.text) kids[i] = c.type.schema.text(text, c.marks);
  };
  for (let i = kids.length - 1; i >= 0; i -= 1) {
    if (kids[i]!.type.name !== 'hardbreak' || kids[i]!.attrs.isInline !== true) continue;
    trim(i + 1, /^[ \t]+/);
    trim(i - 1, /[ \t]+$/);
  }
  // 紧跟硬换行 / 软换行的软换行写不出(行首的软换行原样写出是空行,把段落拆开;见 milkdown-markdown-style 的 text 处理器)
  for (let i = kids.length - 1; i > 0; i -= 1) {
    if (kids[i]!.type.name === 'hardbreak' && kids[i]!.attrs.isInline === true && kids[i - 1]!.type.name === 'hardbreak') {
      kids.splice(i, 1);
    }
  }
}

/**
 * 两个块写成 Markdown 等价:递归比较类型、属性(含链接 href、有序列表起始号、表头对齐、HTML 内容……)、标记与文字,只放过
 * Markdown 写不出的差别(UNWRITABLE_ATTRS、写不出的任务框、文字块首尾空白 / 硬换行、空段落、段落里独占成块的 HTML 前后的内容
 * 另成一段、文字里的换行 = 软换行、格内 / 标题里的换行 = 空格、脚注引用 = `[^label]`、空白上的加粗 / 斜体 / 删除线 / 链接、
 * 软换行两侧空白、紧跟换行的软换行、非文字节点上写不出的标记与去掉链接的网址,见 withoutUnwritableMarks);代码块内容与 HTML 原文
 * 逐字比较。安全网:被改动的块按各写法试解析,都不完全相同时只取与此等价的写法,否则当作写不出(不静默采用结构 / 文字变了的写法)。
 */
export function equivalentBlock(a: PmNode, b: PmNode): boolean {
  return equivalentIn(a, b, false, false);
}

/** `inOrdered`:a / b 是有序列表的项;`inCell`:在表格单元格里。 */
function equivalentIn(a: PmNode, b: PmNode, inOrdered: boolean, inCell: boolean): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.isText !== b.isText) return false;
  if (a.isText) return a.text === b.text && a.marks.length === b.marks.length && a.marks.every((m, i) => m.eq(b.marks[i]!));
  if (a.marks.length !== b.marks.length || a.marks.some((m, i) => !m.eq(b.marks[i]!))) return false;
  const name = a.type.name;
  const skip = UNWRITABLE_ATTRS[name];
  for (const key of Object.keys(a.attrs)) {
    if (skip?.includes(key)) continue;
    if (name === 'list_item' && key === 'checked' && checkedUnwritable(a, inOrdered) && checkedUnwritable(b, inOrdered)) continue;
    if (!attrEqual(a.attrs[key], b.attrs[key])) return false;
  }
  // 代码块(含 `$$` 公式、mermaid)的内容对空白敏感:逐字比较,不走文字块去首尾空白 / 换行两侧空白的口径(第一百六十四轮 A2 #1:
  // 此前缩进的围栏代码写出后代码行少了缩进也算等价)
  if (name === 'code_block') return codeMathKey(a) === codeMathKey(b) && a.textContent === b.textContent;
  const cell = inCell || name === 'table_cell' || name === 'table_header';
  const flat = cell || name === 'heading';
  const ka = a.isTextblock ? inlineKids(a, flat) : flowKids(childrenOf(a));
  const kb = b.isTextblock ? inlineKids(b, flat) : flowKids(childrenOf(b));
  const ordered = name === 'ordered_list';
  return ka.length === kb.length && ka.every((k, i) => equivalentIn(k, kb[i]!, ordered, cell));
}

function childrenOf(node: PmNode): PmNode[] {
  const out: PmNode[] = [];
  node.forEach((c) => out.push(c));
  return out;
}

/**
 * 写出的表格 `out` 的分隔行沿用原文表格 `orig` 的写法:列数、各列对齐都相同 → 换回原文那行;否则(插入 / 删除列、改了对齐)逐列:
 * 对应原文某列(`map`,见 columnMap)且对齐未变的格沿用原文那格,新列 `---`,其余照 remark(竖线 / 空格照 remark 写的这行)。
 * 原表格按列对齐(各行等宽)时列数变了不动(换格会破坏对齐;由 serializeTable 整表重排)。
 */
function keepDelimiterLine(out: string, source: string, map: readonly number[]): string {
  const lines = out.split('\n');
  // 列表项 / 引用里的表格:第二行起带容器前缀(缩进、`>`)
  const orig = source.split(/\r?\n/).map((l, i) => (i === 0 ? l : withoutContainerPrefix(l))).join('\n');
  const origDelim = orig.split('\n')[1]?.trimEnd();
  if (lines.length < 2 || !origDelim) return out;
  const mine = splitTableRow(lines[1]!);
  const a = mine.map(alignOf);
  const theirs = splitTableRow(origDelim);
  const b = theirs.map(alignOf);
  if (a.length === b.length && a.every((al, i) => al === b[i])) {
    lines[1] = origDelim;
    return lines.join('\n');
  }
  // 原表格按列对齐(Prettier:各行等宽且带空格)→ 由 serializeTable 整表重排,这里不逐格换
  const origLines = orig.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (/[ \t]\|/.test(origLines[0]!) && origLines.every((l) => trimmedWidth(l) === trimmedWidth(origLines[0]!))) return out;
  const cells = delimiterCells(a, theirs, map, (_al, c) => mine[c]!);
  const delim = lines[1]!.trim();
  const style: TableStyle = { outer: delim.startsWith('|'), padding: /[ \t]\||\|[ \t]/.test(delim) };
  lines[1] = joinTableRow(cells, style);
  return lines.join('\n');
}

/** `onLoss(nodes)`:这些块(其中的改动)没能写出。 */
function createSerializers(ctx: Ctx, bound: Bound, base: Serializer, onLoss: (nodes: readonly PmNode[]) => void): Serializers {
  const remark = ctx.get(remarkCtx) as unknown as ProcessorLike;
  const docOf = (nodes: readonly PmNode[]): PmNode => nodes[0]!.type.schema.topNodeType.create(null, nodes);
  const write = (nodes: readonly PmNode[]): string => stripNewline(base(docOf(nodes)));
  // 按块的原文写法临时覆盖 remark-stringify 设置(序列化是同步的,写完即还原)
  const withStyle = <T,>(style: Readonly<Record<string, unknown>>, fn: () => T): T => {
    const settings = remark.data('settings');
    if (!settings) return fn();
    const saved: Record<string, unknown> = {};
    for (const key of Object.keys(style)) {
      saved[key] = settings[key];
      settings[key] = style[key];
    }
    try {
      return fn();
    } finally {
      Object.assign(settings, saved);
    }
  };
  const parseKids = (markdown: string): PmNode[] | null => {
    try {
      return blockChildren(ctx.get(parserCtx)(markdown) as PmNode);
    } catch {
      return null;
    }
  };
  // 拼出的块按同一解析器解析回来须与当前块(们)写法相同(表格各格首尾空白不算,见 withTrimmedCells)
  const roundTripsAll = (markdown: string, nodes: readonly PmNode[]): boolean => {
    const kids = parseKids(markdown);
    return !!kids && kids.length === nodes.length && kids.every((kid, i) => sameBlock(kid, withTrimmedCells(nodes[i]!)));
  };
  // 退一步:只差 Markdown 写不出的东西(见 equivalentBlock;如紧凑列表项里两块之间必须空行 → 该项成松散)
  const equivalentAll = (markdown: string, nodes: readonly PmNode[]): boolean => {
    const kids = parseKids(markdown);
    if (!kids) return false;
    const a = flowKids(kids);
    const b = flowKids(nodes.map(withTrimmedCells));
    return a.length === b.length && a.every((kid, i) => equivalentBlock(kid, b[i]!));
  };
  const roundTrips = (markdown: string, node: PmNode): boolean => roundTripsAll(markdown, [node]);
  /**
   * 按 remark 写若干块,其中(列表项 / 引用里的)表格换成 `tables` 里给的写法(第一百三十五轮审计 B3):临时换掉表格处理器,
   * 按文档顺序逐张取;没给写法的表格照 remark。容器前缀(缩进、`>`)由列表项 / 引用的处理器加。处理器放在 remark-stringify
   * 的选项(remarkStringifyOptionsCtx,同一对象;选项里的 handlers 整个盖过 settings 里的)。
   */
  const writeWithTables = (nodes: readonly PmNode[], tables: ReadonlyMap<PmNode, string> | null): string => {
    if (!tables || tables.size === 0) return write(nodes);
    const texts = tablesIn(nodes).map((table) => tables.get(table) ?? null);
    if (texts.every((text) => text === null)) return write(nodes);
    const options = ctx.get(remarkStringifyOptionsCtx) as { handlers?: Readonly<Record<string, unknown>> };
    const saved = options.handlers;
    const fallback = (saved?.table as NodeHandler | undefined) ?? tableHandlerOf(remark.data('toMarkdownExtensions'));
    if (!fallback && texts.includes(null)) return write(nodes);
    let next = 0;
    const table: NodeHandler = (...args) => texts[next++] ?? fallback?.(...args) ?? '';
    options.handlers = { ...saved, table };
    try {
      return write(nodes);
    } finally {
      if (saved === undefined) delete options.handlers;
      else options.handlers = saved;
    }
  };
  /**
   * 列表项 / 引用里的表格按原文写法(分隔行沿用、未改的行原样;同顶层表格,见 writeBlock):与原文块 `cp` 里的表格按顺序对上
   *(张数相同才对),逐张写成不带容器前缀的文字;写不出同样的表格(试解析不同)的不给,照 remark。没有表格 / 对不上 → null。
   */
  const nestedTableTexts = (node: PmNode, cp: SourceBlock): Map<PmNode, string> | null => {
    const mine = tablesIn([node]);
    if (mine.length === 0) return null;
    const theirs = tablesIn([cp.node]);
    const mds = mdTablesIn(cp.md);
    if (theirs.length !== mine.length || mds.length !== mine.length) return null;
    const out = new Map<PmNode, string>();
    mine.forEach((table, i) => {
      const orig = theirs[i]!;
      const md = mds[i]!;
      const from = md.position?.start.offset;
      const to = md.position?.end.offset;
      if (from === undefined || to === undefined || isIrregularTable(orig)) return;
      const map = columnMap(orig, table);
      const plain = keepDelimiterLine(write([table]), source.slice(from, to), map);
      const level = pairLevel(orig, md, source, from, to);
      const custom = level ? serializeTable(source, level, table, plain, map) : null;
      const text = [custom, plain].find((t): t is string => t !== null && roundTrips(t, table));
      if (text !== undefined) out.set(table, text);
    });
    return out;
  };
  // 无序列表不用 avoid 里的符号:bullet 与 bulletOther(同段相邻列表交替用)都从其余符号里取,全文风格的符号优先
  const bulletsAvoiding = (avoid: ReadonlySet<string> | undefined): Readonly<Record<string, unknown>> => {
    if (!avoid || avoid.size === 0) return {};
    const current = remark.data('settings')?.bullet;
    const free = ['-', '*', '+'].filter((m) => !avoid.has(m)).sort((x, y) => Number(y === current) - Number(x === current));
    return free.length >= 2 ? { bullet: free[0], bulletOther: free[1] } : {};
  };
  const { source } = bound;
  const refValues = new Map<string, string | null>();
  const decodeRef = (ref: string): string | null => {
    if (!refValues.has(ref)) {
      const para = ((remark.parse(ref) as MdLeaf).children ?? [])[0] as MdLeaf | undefined;
      const kids = (para?.type === 'paragraph' ? para.children ?? [] : []) as readonly MdLeaf[];
      refValues.set(ref, kids.length === 1 && kids[0]!.type === 'text' ? (kids[0]!.value ?? null) : null);
    }
    return refValues.get(ref)!;
  };
  /** 改动块的写出结果:未改动文字里的字符引用照原写法(见 keepCharRefs);换回后读回与换回前不同 → 不换。 */
  const withCharRefs = (out: string, cp: SourceBlock): string => {
    const block = source.slice(cp.from, cp.to);
    if (out === block || !/[&\0]/.test(block)) return out;
    const kept = keepCharRefs(block, cp.from, textRanges(cp.md as MdLeaf), out, decodeRef);
    if (kept === out) return out;
    const lead = leadBefore(source, cp.from);
    const a = parseKids(lead + kept);
    const b = parseKids(lead + out);
    return a && b && a.length === b.length && a.every((kid, i) => sameBlock(kid, b[i]!)) ? kept : out;
  };
  return {
    // 拆分 / 合并 / 新建的块整段走 remark:同样试解析,不同则依次退回保留行内代码换行、保守写法(与 one 的安全网同口径;
    // 如拆段后新段里跨行的行内代码,remark 默认把其中的换行换成空格,行内代码的内容就变了)
    run: (nodes, avoid, fenceFirst = false, afterList = false) => withStyle({ ...bulletsAvoiding(avoid), continuoFenceFirst: fenceFirst }, () => {
      const out = anyMarkOrder(nodes[0]!.type.schema, () => writeRun(nodes));
      // 接在列表 / 脚注定义之后以空白开头(缩进的 HTML 块原文,缩进是 HTML 的一部分去不掉)会并进其最后一项(第一百六十四轮)
      if (out !== null && !(afterList && /^[ \t]/.test(out))) return out;
      // 没有等价的写法 → 报告写不出(MilkdownEditor 保持未保存并提示),由调用方写回原文(不写盘写不出的结果,
      // 如 `<!---->`、读回结构变了的 Markdown)
      onLoss(nodes);
      return null;
    }),
    // `$$` 公式块不是代码块写法
    indented: (node) =>
      codeMathKey(node) === 'code' && writesIndentedCode(node.textContent, node.attrs.language, remark.data('settings') ?? {}),
    fits: roundTrips,
    one:(node, cp) => {
      const out = anyMarkOrder(node.type.schema, () => writeBlock(node, cp));
      if (out !== null) return withCharRefs(out, cp);
      // 被改动的块怎么写都与编辑器里不等价(如表格行被拆断 / 并错、列表结构变了):由调用方写回原文(见 assemble)—— 编辑器里的
      // 这次改动没能落盘,报告出去(MilkdownEditor 据此保持未保存并提示,不把文档当作已保存)
      onLoss([node]);
      return null;
    },
    // 原文是不规整表格且被改动:不交给 remark(会按补齐后的样子换列写出),报告写不出(所在的段写不出,见 assemble)
    table: (node, cp) => {
      const out = anyMarkOrder(node.type.schema, () => writeBlock(node, cp));
      if (out !== null) return withCharRefs(out, cp);
      if (!isIrregularTable(cp.node)) return null;
      onLoss([node]);
      return false;
    },
  };

  /** 各种标记嵌套顺序依次试(见 MARK_ORDERS),取第一个写得出的;都写不出 → null。 */
  function anyMarkOrder(schema: Schema, attempt: () => string | null): string | null {
    for (const order of MARK_ORDERS) {
      const out = withMarkOrder(schema, order, attempt);
      if (out !== null) return out;
    }
    return null;
  }

  /** 整段走 remark 的块:试解析不同则依次退回保留行内代码换行、保守写法;都不完全相同取等价的写法;没有 → null。 */
  function writeRun(nodes: readonly PmNode[]): string | null {
    const plain = write(nodes);
    if (roundTripsAll(plain, nodes)) return plain;
    const tried = [plain];
    for (const fallback of RUN_FALLBACKS) {
      const out = withStyle(fallback, () => write(nodes));
      if (roundTripsAll(out, nodes)) return out;
      tried.push(out);
    }
    return tried.find((out) => equivalentAll(out, nodes)) ?? null;
  }

  /** 被改动的块按原文块的写法(见 one);没有与当前块等价的写法 → null。 */
  function writeBlock(node: PmNode, cp: SourceBlock): string | null {
    // 原文是不规整表格(某行格数 ≠ 表头;这类文档默认锁在源码模式,见 milkdown-roundtrip-safety):Milkdown 已把各行补齐到最宽
    // 一行,补的格不一定在行尾 —— 照写会让未改的行整行换列。只是被补了空格 → 原文;真改了 → 写不出,由调用方写回原文并报告
    if (node.type.name === 'table' && isIrregularTable(cp.node)) {
      return samePadded(node, cp.node) ? source.slice(cp.from, cp.to) : null;
    }
    // 写出的块接在原文块前的缩进(块可整体缩进 0–3 格)之后:带上它读回(`  - a\n  - b` 单独解析时第二项会成为子项;缩进 2 格的
    // 围栏代码,内容行少于 2 格就少了缩进;第一百六十四轮 A2 #1 / #3)
    const lead = leadBefore(source, cp.from);
    const fitsAs = (out: string, n: PmNode): boolean => roundTrips(lead + out, n);
    // 从 0 列写出的块(remark)各非空行补上块前缩进:围栏代码内容行(CommonMark 4.5 去掉至多开栏缩进的空格)、列表项的续行
    //(内容列随项一起右移)照原样读回;只有空白的行同样补(代码里的空白行是内容)
    const indented = (out: string): string => (lead === '' ? out : out.replace(/\n(?=[^\r\n])/g, `\n${lead}`));
    // 表格不就地改:对齐的表格改了列宽要整表重排(serializeTable)
    const spliced = node.type.name === 'table' ? null : spliceText(source, cp, node, fitsAs);
    if (spliced !== null) return spliced;
    // 围栏代码(含 `$$`)块内拼不成(未改行有行尾空白等):沿用原文开栏 / 闭栏行(info 串 meta、`~~~~` 等写法)只换内容,内容行补
    // 块前缩进(第一百六十五轮 A1 #1 / #2)。Milkdown 的 code_block 不存 info 串里语言之后的部分(meta):这样写不出(如内容里
    // 出现了闭合围栏、清空了语言)→ 写不出,不交给 remark(会静默丢掉 meta)
    if (node.type.name === 'code_block') {
      const fence = keptFence(source.slice(cp.from, cp.to), node, lead);
      if (fence.out !== null && fitsAs(fence.out, node)) return fence.out;
      if (fence.meta) return null;
    }
    cp.style ??= inferMarkdownStyleParts(cp.md, source);
    const style = cp.style;
    const isTable = node.type.name === 'table';
    // 表格:分隔行沿用原文(remark 写 `-`,原文 `---`;插入 / 删除列时未变的列逐列沿用,见 keepDelimiterLine)
    const map = isTable ? columnMap(cp.node, node) : [];
    // 列表项 / 引用里的表格同样按原文写法(见 nestedTableTexts);按 remark 写的(bare)留作退路
    let nested: ReadonlyMap<PmNode, string> | null = null;
    const writeOne = (): string =>
      isTable ? keepDelimiterLine(write([node]), source.slice(cp.from, cp.to), map) : writeWithTables([node], nested);
    const bare = (): string | null => (nested && nested.size > 0 ? write([node]) : null);
    const distinct = (outs: ReadonlyArray<string | null>): string[] =>
      outs.filter((out, i): out is string => out !== null && outs.indexOf(out) === i);
    // 按原文块写法:列表逐项 / 表格逐行沿用原文的写法(custom),与整块按块风格的写法(plain)
    const tried = withStyle(style, () => {
      if (!isTable) nested = nestedTableTexts(node, cp);
      const plain = writeOne();
      const deep = isTable || isList(node);
      if (!deep) return distinct([plain, bare()]);
      if (cp.children === undefined) cp.children = pairLevel(cp.node, cp.md, source, cp.from, cp.to);
      const level = cp.children;
      if (!level) return distinct([plain, bare()]);
      if (isTable) return distinct([serializeTable(source, level, node, plain, map), plain, bare()]);
      const list = (renumber: boolean): string | null =>
        serializeList(cp, level, node, source, (l) => writeWithTables([l], nested), renumber);
      // 重排编号的写法读回不同(续行对不齐新内容列)→ 不重排编号的原文:宁可编号重复也不整表 remark 重写(第一百六十二轮 A1)
      return distinct([list(true), list(false), plain, bare()]);
    });
    const fits = (out: string): boolean => fitsAs(out, node);
    // 列表:逐项沿用原文的写法已带缩进,原样优先、再试补缩进的;其余块补缩进的优先(从 0 列写的读回往往也相同,但未改的行会被
    // 左移到 0 列,第一百六十五轮 A1 #2)
    const withLead = (outs: readonly string[]): string[] =>
      isList(node) ? [...outs, ...outs.map(indented)] : [...outs.map(indented), ...outs];
    const exact = withLead(tried).find(fits);
    if (exact !== undefined) return exact;
    // 安全网:按原文写法(块风格推断、裸链接、`$` 不转义……)写出的块解析回来与当前块不同 → 依次退回:同写法但保留行内代码里的
    // 换行、全文风格的 remark 默认写法、保守写法(`<url>`、`$` 与反引号一律转义;再加保留换行);都不完全相同 → 取第一个与当前块
    // 等价的写法(只差 Markdown 写不出的东西,见 equivalentBlock);都不等价 → null(由调用方写回原文并报告写不出)
    const fallbacks: ReadonlyArray<Readonly<Record<string, unknown>>> = [
      { ...style, continuoInlineCodeEol: 'keep' },
      {},
      SAFE_STYLE,
      { ...SAFE_STYLE, continuoInlineCodeEol: 'keep' },
    ];
    for (const fallback of fallbacks) {
      for (const out of withStyle(fallback, () => distinct([writeOne(), bare()]))) {
        const fit = withLead([out]).find(fits);
        if (fit !== undefined) return fit;
        tried.push(out);
      }
    }
    return withLead(tried).find((out) => equivalentAll(lead + out, [node])) ?? null;
  }
}

function bind(tree: MdNode, source: string, doc: PmNode): Bound | null {
  const level = pairLevel(doc, tree, source, 0, source.length);
  return level ? { source, level } : null;
}

/** 按 `markdown`(编辑器的 remark 解析)与其对应的文档 `doc` 建原文块。 */
function bindTo(ctx: Ctx, markdown: string, doc: PmNode): Bound | null {
  const remark = ctx.get(remarkCtx) as unknown as ProcessorLike;
  return bind(remark.runSync(remark.parse(markdown), markdown) as MdNode, markdown, doc);
}

/**
 * 原文块所对应的视图文档(挂载 / 外部同步 / 最近一次写出时的)与此后各事务的映射(第九十八轮审计 A 组):写不出时据此认一块是不是
 * 原文块原地改出来的 —— 原文块内容的起点没被整段删过、映射到这一块里(见 inPlaceOf)。块被移走(⌥↑↓ 整段替换)/ 剪切 / 删除都
 * 整段删过它;只按位置或内容认,会把移走再改过的块当成别的块。
 */
interface Anchor {
  readonly doc: PmNode;
  /** 已映射到的文档;跟丢了事务(下一个事务不是接着它的)→ null,之后都不算原地。 */
  cur: PmNode | null;
  readonly mapping: Mapping;
}

function anchorAt(doc: PmNode): Anchor {
  return { doc, cur: doc, mapping: new Mapping() };
}

function follow(anchor: Anchor, tr: Transaction): void {
  if (anchor.cur !== tr.before) {
    anchor.cur = null;
    return;
  }
  anchor.mapping.appendMapping(tr.mapping);
  anchor.cur = tr.doc;
}

/** 文字里的二元组(相邻两个不含空白的字符;CJK / emoji 同样按 UTF-16 码元成对,各处同一口径)。 */
function eachGram(text: string, fn: (gram: string) => void): void {
  for (let i = 0; i + 2 <= text.length; i += 1) {
    const gram = text.slice(i, i + 2);
    if (!/\s/.test(gram)) fn(gram);
  }
}

/**
 * 逐字打字新组成的二元组(插入单个字符的 step 与其前后的字;第一百零四轮):文字守护据此放过「这次在一处打出、另一处(写不出的块)
 * 删掉同样两字」的巧合 —— 只用来放过,认漏了某种 step 只会多整篇写回(安全侧),不会漏拦挪动。
 */
function recordTyped(typed: Set<string>, tr: Transaction): void {
  tr.steps.forEach((step, j) => {
    if (!(step instanceof ReplaceStep) || step.slice.size !== 1 || !step.slice.content.firstChild?.isText) return;
    const after = tr.docs[j + 1] ?? tr.doc;
    const $at = after.resolve(step.from);
    eachGram(after.textBetween(Math.max($at.start(), step.from - 1), Math.min($at.end(), step.from + 2)), (g) => typed.add(g));
  });
}

/**
 * `node`(含自身)各文字块里各二元组的个数。非文字的行内节点(脚注引用、图片、行内 HTML、公式、换行)隔开两侧的文字、不连成
 * 二元组:它们读回时可能成了文字(定义没了的脚注引用读回 `[^1]`),两侧之间就不再相邻(第一百零五轮审计 A 组 2)。
 */
function gramCounts(node: PmNode, into = new Map<string, number>()): Map<string, number> {
  const add = (g: string): void => {
    into.set(g, (into.get(g) ?? 0) + 1);
  };
  const visit = (block: PmNode): boolean => {
    if (!block.isTextblock) return true;
    let run = '';
    block.forEach((child) => {
      if (child.isText) run += child.text;
      else {
        eachGram(run, add);
        run = '';
      }
    });
    eachGram(run, add);
    return false;
  };
  if (visit(node)) node.descendants(visit);
  return into;
}

/**
 * 按块写回的输出有没有丢 / 重复文字(第一百零四轮审计 A 组;README I2)。各参数是文字的二元组个数:`out` = 输出读回、`last` =
 * 最近一次写出的内容读回、`now` = 编辑器、`prev` = 写出 `last` 时的编辑器。某个二元组 g 违反下面两条之一即算:
 *  - 丢:`out < min(last, now)`,且输出比 `last` 少掉的多于编辑器这期间少掉的(`out − last < min(0, now − prev)`);
 *  - 重复:`out > max(last, now)`,且输出比 `last` 多出的多于编辑器这期间多出的(`out − last > max(0, now − prev)`)。
 * 前一半即身份不变量本身(写不出的块写回原文、别处按编辑器,文字挪进 / 挪出写不出的块或块边界挪过它时恰好越界,不论是哪种
 * 事务造成的);后一半放过跨了一次写出的巧合:早先往写不出的块里打的字与这次别处删 / 打的字相同,这次输出的变化与编辑器的变化
 * 一致,不是挪动。`typed`(这期间逐字打字新组成的二元组,见 recordTyped)放过:同一期间在一处打字、在写不出的块里删掉同样两字
 * 与挪动个数上无从区分,而打字不是挪动 —— 只在 `last` / `prev` 就是上一次序列化时(比较只跨这一期间)才有;上一次整篇写回则
 * 比较跨了几期间,先前挪进写不出的块的字与这期间打的字相同不是巧合(第一百零五轮审计 A 组 1),传 null 不放过。
 * 只在输出读回里有、最近写出的内容与编辑器里都没有的二元组不算重复:那是读回才成了文字的语法(定义没了的脚注引用 `[^1]`、
 * 引用式链接 / 图片),不是用户的文字;真挪出写不出的块的文字在编辑器里也有(第一百零五轮审计 A 组 2)。
 */
function losesOrRepeats(
  out: ReadonlyMap<string, number>,
  last: ReadonlyMap<string, number>,
  now: ReadonlyMap<string, number>,
  prev: ReadonlyMap<string, number>,
  typed: ReadonlySet<string> | null,
): boolean {
  const n = (m: ReadonlyMap<string, number>, g: string): number => m.get(g) ?? 0;
  const bad = (g: string): boolean => {
    if (typed?.has(g)) return false;
    const [o, l, e, d] = [n(out, g), n(last, g), n(now, g), n(now, g) - n(prev, g)];
    return (o < l && o < e && o - l < d) || (o > l && o > e && o - l > d && l + e > 0);
  };
  for (const g of last.keys()) if (bad(g)) return true;
  for (const g of out.keys()) if (bad(g)) return true;
  return false;
}

/** 顶层块(同 blockChildren,不含空段落)的起点。 */
function blockStarts(doc: PmNode): number[] {
  const out: number[] = [];
  doc.forEach((child, pos) => {
    if (!isEmptyParagraph(child)) out.push(pos);
  });
  return out;
}

/**
 * `doc` 的第 k 块是不是原文第 i 块原地改出来的(锚定文档的块须与原文块一一对应,否则都不算)。每块映射其中每个文字块(引用 /
 * 列表项里嵌套的段落也各算一个;第一百零一轮审计 A 组 1)内容的两端:起点贴着开标记
 *(assoc -1,段首打字留在字前)、终点贴着闭标记(assoc 1,段末打字留在字后)。块里任何文字编辑(选区替换 / 删除 / 打字,含跨过
 * 先前段首插入的字;第一百轮审计 A 组)的删除区间都在两端之间、至多以端点为界,两端都不会被「越过」;换掉块的外壳(标题 id
 * 同步 / 改级别:setNodeMarkup / setBlockType)删的是开 / 闭标记本身,两端恰在其边界上,也不算越过(第九十九轮审计 A 组)。
 * 块被移走(⌥↑↓ 整段替换)/ 剪切 / 删除:删除区间包住整块,两端都被越过。并段(段首退格 / 段末 Delete / 跨块选区删除;第一百
 * 零一轮审计 A 组 1)删的区间从前一块里某个文字块的内容起、伸进后面的块:**越过前一块的结尾**(闭标记之后的位置;不论并进来的
 * 是后一块本身、嵌套在引用 / 列表项里的段落,还是先前被移动过的段落),而被并走的文字块的内容起点随文字落进前一块。据此:
 *  - 这一块的结尾没被越过(别的块并了进来;换外壳删的是闭标记本身,结尾恰在删除区间的边界上,不算。结尾 assoc -1:紧接着
 *    插进来的块(粘贴、撤销恢复的空段落)排在它后面,之后与那一块的并段不算越过这一块的结尾);
 *  - 两端里没被越过、且不在空段落里(段首 / 段末回车留下的空段落不写出)的,须都落在第 k 块里(段中回车拆成两块、这一块的
 *    (嵌套)段落并进了别的块 → 不算原地);
 *  - 第 k 块里没有排在前面的原文块的端点(段首退格并进上一段:算上一段的)。
 * 没有内容的叶子块仍按块的开头映射(开头没被删过、映射到的正是这一块)。容器块(引用 / 列表)另取它自身内容的两端:容器内
 * ⌥↑↓ 整段替换兄弟节点,里面的文字块端点全被越过,容器两端仍在,仍是原地改(第一百零二轮 A 组)。
 * 块里的文字与别处之间挪动(行内剪切粘贴 / 拖动 / 块边界挪过文字)不在这里认,由写出后的文字守护兜底(见 losesOrRepeats)。
 */
function inPlaceOf(anchor: Anchor | null, level: SourceLevel, doc: PmNode): (k: number, i: number) => boolean {
  let probes: number[][] | null = null; // 原文各块的端点映射到的位置(被越过的去掉)
  let joined: boolean[] | null = null; // 原文各块的结尾被删除区间越过(并段)
  return (k, i) => {
    if (!anchor || anchor.cur !== doc) return false;
    const ref = blockChildren(anchor.doc);
    if (ref.length !== level.blocks.length || ref.some((n, j) => n.type !== level.blocks[j]!.node.type)) return false;
    const at = blockStarts(doc)[k];
    if (at === undefined) return false;
    joined ??= blockStarts(anchor.doc).map(
      (start) => anchor.mapping.mapResult(start + anchor.doc.nodeAt(start)!.nodeSize, -1).deletedAcross,
    );
    if (joined[i]) return false;
    probes ??= blockStarts(anchor.doc).map((start) => {
      const block = anchor.doc.nodeAt(start)!;
      if (block.isLeaf) {
        const mapped = anchor.mapping.mapResult(start, 1);
        return mapped.deletedAfter ? [] : [mapped.pos];
      }
      // 块本身内容的两端,与块里每个文字块(引用 / 列表等容器里嵌套的段落)内容的两端。容器自身的两端:容器内 ⌥↑↓ 整段替换
      // 兄弟节点,里面的文字块端点全被越过,容器两端仍在(第一百零二轮 A 组:此前只取文字块端点 → 全被越过 → 判成移走)
      const texts: number[] = [start];
      if (!block.isTextblock) {
        block.descendants((n, p) => {
          if (n.isTextblock) texts.push(start + 1 + p);
          return !n.isTextblock;
        });
      }
      const ends = texts.flatMap((s): Array<readonly [number, number]> => [
        [s + 1, -1],
        [s + anchor.doc.nodeAt(s)!.nodeSize - 1, 1],
      ]);
      return ends.flatMap(([pos, assoc]) => {
        const mapped = anchor.mapping.mapResult(pos, assoc);
        if (mapped.deletedAcross) return [];
        const $pos = doc.resolve(mapped.pos);
        return $pos.depth > 0 && isEmptyParagraph($pos.node(1)) ? [] : [mapped.pos];
      });
    });
    const node = doc.nodeAt(at)!;
    const inside = (p: number): boolean => (node.isLeaf ? p === at : p > at && p < at + node.nodeSize);
    const own = probes[i]!;
    if (own.length === 0 || !own.every(inside)) return false;
    return probes.every((ps, j) => j >= i || !ps.some(inside));
  };
}

/** 视图当前的文档(视图未建好 → null)。 */
function viewDoc(ctx: Ctx): PmNode | null {
  try {
    return (ctx.get(editorViewCtx).state?.doc as unknown as PmNode | undefined) ?? null;
  } catch {
    return null;
  }
}

export interface MarkdownSourceBlocks {
  /** 用编辑器的解析器解析外部内容(顺带记下 mdast,供随后的 resync 用,不再解析一次)。 */
  parse(markdown: string): unknown;
  /** 编辑器内容同步后重建原文块与行尾(视图文档已是 `markdown` 的内容)。 */
  resync(markdown: string): void;
  /**
   * 最近一次序列化是否有改动没能写出:被改动的块怎么写都与编辑器里不等价(如表格行被拆断 / 并错)→ 写回了该块原文(编辑器里的
   * 改动不在输出里)。
   * 调用方据此不把文档当作已保存(MilkdownEditor 的 onUnsavedEdits)。
   */
  lossy(): boolean;
  /** 最近一次序列化没能写出的改动在哪:都在表格里 → `'table'`,否则 `'block'`(提示文案按此区分);都写出了 → null。 */
  lossyKind(): UnsavedEditsKind | null;
}

/** 没能写出的改动所在:表格 / 一般结构。 */
export type UnsavedEditsKind = 'table' | 'block';

/** 在 crepe.create() 之前调用(configureMarkdownStyle 之后):按初始内容 `source` 原样写回未改动的块、跟随其行尾。 */
export function configureSourceBlocks(crepe: Crepe, source: string): MarkdownSourceBlocks {
  const editor = crepe.editor;
  let captured: MdNode | null = null;
  let bound: Bound | null = null;
  let eol = sourceEol(source);
  let ctxRef: Ctx | null = null; // 插件装上即有(解析器在 ParserReady 后可用)
  let lossy: UnsavedEditsKind | null = null; // 最近一次序列化有被改动的块写不出来(写回了原文 / 照写)
  let ready: Ctx | null = null; // 挂载时的原文块已建好
  // 最近一次视图文档的序列化结果(上抛 / 写盘的就是它;写得出与否都算,含写不出时按块写回原文、别段照常写出的):写不出时按它重建
  // 原文块、整篇写回它,磁盘不退回比它更旧的内容(第一百轮审计 A 组:此前只记写得出的,写不出期间写出的别段改动在之后整篇写回时
  // 被退回)。挂载 / 外部同步时 = 该内容
  let lastOut = source;
  // lastOut 对应的视图文档与此后的映射(见 Anchor):与 lastOut 逐块对应(整篇写回时 lastOut 不变,锚定也不变)
  let anchor: Anchor | null = null;
  // 最近一次序列化是否整篇写回;上一次视图序列化之后逐字打字新组成的二元组(见 recordTyped)—— 上一次整篇写回时为 null(不放过,
  // 见 losesOrRepeats)
  let whole = false;
  let typed: Set<string> | null = new Set<string>();
  // 文字守护里 `last`(lastOut 读回)与 `prev`(锚定的文档)的二元组个数:只在写出时变,缓存(第一百零五轮审计 A 组 3)
  let lastGrams: { readonly key: string; readonly counts: Map<string, number> } | null = null;
  let prevGrams: { readonly key: PmNode; readonly counts: Map<string, number> } | null = null;
  // 文字守护读回过了守护的输出(即新的 lastOut)时的解析:下次写不出、按 lastOut 重建原文块时不再解析一次
  let outParse: { readonly markdown: string; readonly doc: unknown; readonly tree: MdNode | null } | null = null;
  // 要记下解析结果的内容:挂载时 = 初始内容(Milkdown 对它的那次解析);之后只在 parse() 期间设
  let capturing: string | null = source;
  editor.use(
    $prose(
      () =>
        new Plugin({
          state: {
            init: () => null,
            apply: (tr) => {
              if (anchor) follow(anchor, tr);
              if (bound && tr.docChanged) carryIdentity(bound.level, tr.before, tr.doc);
              if (typed) recordTyped(typed, tr);
              return null;
            },
          },
        }),
    ),
  );
  editor.use(
    $remark('continuoSourceBlocks', () => function continuoSourceBlocks() {
      return (tree: MdNode, file: { value?: unknown }) => {
        if (capturing !== null && file.value === capturing) {
          captured = tree;
          capturing = null;
        }
      };
    }),
  );
  /** 用编辑器的解析器解析 `markdown`,连同这次解析的 mdast(没记到 → null)。挂载后才用(不动挂载时那次记录)。 */
  const parseTracked = (ctx: Ctx, markdown: string): { doc: unknown; tree: MdNode | null } => {
    captured = null;
    capturing = markdown;
    try {
      const doc: unknown = ctx.get(parserCtx)(markdown);
      return { doc, tree: captured as MdNode | null };
    } finally {
      capturing = null;
      captured = null;
    }
  };
  const plugin: MilkdownPlugin = (ctx) => {
    ctxRef = ctx;
    return async () => {
      await ctx.wait(SerializerReady);
      const base = ctx.get(serializerCtx) as unknown as Serializer;
      const run = (doc: PmNode): string => {
        let out: string;
        lossy = null;
        whole = false;
        const onLoss = (nodes: readonly PmNode[]): void => {
          lossy = lossy !== 'block' && nodes.every((n) => n.type.name === 'table') ? 'table' : 'block';
        };
        try {
          out = bound
            ? assemble(
                bound,
                blockChildren(doc),
                createSerializers(ctx, bound, base, onLoss),
                inPlaceOf(anchor, bound.level, doc),
                () => {
                  whole = true;
                },
              )
            : base(doc);
        } catch {
          out = base(doc);
        }
        return eol === '\r\n' ? convertLineEndings(out, 'CRLF') : out;
      };
      const serialize: Serializer = (doc) => {
        let out = run(doc);
        // 只有视图里的文档才是整篇(复制等别处也调用序列化器,序列化的是片段)
        const isView = doc === viewDoc(ctx);
        // 写不出时写回的「原文」须是最近一次写出的内容,不是挂载时的:先前写出(上抛 / 已存盘)的改动不能被退回(第九十六轮审计)。
        // 按它重建原文块再写一次(只在写不出时付出这次解析)。原文块配对的是编辑器解析器对它的解析(与挂载时同一方式,块数必然
        // 对得上),不是当时的视图文档:写出时被允许的结构差异(只有硬换行的段落不写、段落里只能独占成块的 HTML 拆成块)让视图文档
        // 与它的块数对不上(第九十七轮审计)。仍建不成 → 整篇写回它,不退回更早的原文
        if (lossy !== null && bound && lastOut !== bound.source) {
          let rebound: Bound | null = null;
          try {
            const { tree, doc: parsedDoc } = outParse?.markdown === lastOut ? outParse : parseTracked(ctx, lastOut);
            rebound = tree ? bind(tree, lastOut, parsedDoc as PmNode) : null;
          } catch {
            // 解析失败:同建不成
          }
          if (rebound) {
            bound = rebound;
            out = run(doc);
          } else if (isView) {
            out = lastOut;
            whole = true;
          }
        }
        // 写不出、按块写出的:文字守护(见 losesOrRepeats)—— 相对最近一次写出的内容与编辑器丢了 / 重复了文字 → 整篇写回它。
        // 只在写不出时付出这次解析;读不回同样整篇写回
        if (isView && lossy !== null && !whole && bound?.source === lastOut) {
          let bad = true;
          try {
            if (lastGrams?.key !== lastOut) {
              const counts = bound.level.blocks.reduce((m, b) => gramCounts(b.node, m), new Map<string, number>());
              lastGrams = { key: lastOut, counts };
            }
            const prevDoc = anchor?.doc ?? doc;
            if (prevGrams?.key !== prevDoc) prevGrams = { key: prevDoc, counts: gramCounts(prevDoc) };
            const parsed = parseTracked(ctx, out);
            const [outCounts, nowCounts] = [gramCounts(parsed.doc as PmNode), gramCounts(doc)];
            bad = losesOrRepeats(outCounts, lastGrams.counts, nowCounts, prevGrams.counts, typed);
            // 过了守护:out / doc 即新的原文与锚定,个数已算好;下次写不出时按 out 重建原文块用这次的解析
            if (!bad) {
              [lastGrams, prevGrams] = [{ key: out, counts: outCounts }, { key: doc, counts: nowCounts }];
              outParse = { markdown: out, ...parsed };
            }
          } catch {
            // 读不回:同守护不过
          }
          if (bad) {
            out = lastOut;
            whole = true;
          }
        }
        // 没整篇写回(全都写出了,或按块写出、过了守护):它与此刻的文档逐块对应,换成新的原文与锚定;整篇写回:原文与锚定都不变,
        // 之后的比较跨了这一期间,不再按打字放过(见 losesOrRepeats)
        if (isView) typed = whole ? null : new Set();
        if (isView && !whole) {
          lastOut = out;
          anchor = anchorAt(doc);
        }
        return out;
      };
      ctx.set(serializerCtx, serialize as never);
      await ctx.wait(EditorStateReady);
      const tree = captured;
      captured = null;
      const doc = ctx.get(editorStateCtx).doc as unknown as PmNode;
      if (tree) bound = bind(tree, source, doc);
      anchor = anchorAt(doc);
      ready = ctx;
    };
  };
  editor.use(plugin);
  let parsed: { readonly markdown: string; readonly tree: MdNode } | null = null;
  return {
    parse: (markdown) => {
      if (!ctxRef) throw new Error('editor not created');
      if (!ready) return ctxRef.get(parserCtx)(markdown); // 挂载前:不动挂载时那次记录
      parsed = null;
      const { doc, tree } = parseTracked(ctxRef, markdown);
      parsed = tree ? { markdown, tree } : null;
      return doc;
    },
    lossy: () => lossy !== null,
    lossyKind: () => lossy,
    resync: (markdown) => {
      eol = sourceEol(markdown);
      const ctx = ready;
      if (!ctx) return;
      try {
        const doc = ctx.get(editorViewCtx).state.doc as unknown as PmNode;
        bound = parsed?.markdown === markdown ? bind(parsed.tree, markdown, doc) : bindTo(ctx, markdown, doc);
        anchor = anchorAt(doc);
      } catch {
        bound = null;
        anchor = null;
      }
      parsed = null;
      lastOut = markdown;
      typed = new Set();
    },
  };
}
