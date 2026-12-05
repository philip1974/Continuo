// 非代码区间:字符串 / 注释 / 正则里的括号不参与配对(VSCode ignoreBracketsInToken:StandardTokenType Comment | String | RegEx,
// src/vs/editor/common/languages/supports.ts)。转到括号、扩展选区、括号着色(旧式模式)共用。
// - 按节点实例判断:高亮规则可能看上下文(YAML `Key/QuotedLiteral` 是 propertyName,其余 QuotedLiteral 是 string),用
//   getStyleTags(node) 取命中的规则,只按规则对象缓存它的标签结论,不按节点类型缓存;
// - 字符串类:高亮标签 string(含 attributeValue / character / docString / special(string) 等子标签;旧式模式的记号名是小写
//   `string`,只能按标签认)、名称含 String,或首尾是同一引号的叶子记号且带非正文高亮标签(JSON 键 PropertyName、YAML 带引号的键:
//   VSCode 这些键的作用域含 string);普通文字(HTML Text、Markdown 段落)不算;
// - 非代码:字符串类、注释(标签 comment 或名称含 Comment)、正则(标签 regexp 或名称含 RegExp)、Markdown 行内代码 InlineCode
//  (VSCode markup.inline.raw.string)。非代码节点里有子结构的子节点(模板 / 格式化字符串的插值)是代码。

import type { EditorState, Text } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { IterMode, type NodeType, type SyntaxNode, type SyntaxNodeRef, type TreeCursor } from '@lezer/common';
import { getStyleTags, tags } from '@lezer/highlight';

const STRING = 1;
const NON_CODE = 2;
/** 有高亮标签且没有正文类(content 及其子标签)标签 */
const TOKEN = 4;

const ruleBits = new WeakMap<object, number>();
const typeBits = new WeakMap<NodeType, number>();

function bitsOf(node: SyntaxNodeRef): number {
  let byName = typeBits.get(node.type);
  if (byName === undefined) {
    const name = node.name;
    byName = /String/.test(name) ? STRING | NON_CODE : /Comment|RegExp|^InlineCode$/.test(name) ? NON_CODE : 0;
    typeBits.set(node.type, byName);
  }
  const rule = getStyleTags(node);
  if (!rule) return byName;
  let byTag = ruleBits.get(rule);
  if (byTag === undefined) {
    byTag = 0;
    let content = false;
    for (const tag of rule.tags) {
      if (tag.set.includes(tags.string)) byTag |= STRING | NON_CODE;
      if (tag.set.includes(tags.comment) || tag.set.includes(tags.regexp)) byTag |= NON_CODE;
      if (tag.set.includes(tags.content)) content = true;
    }
    if (!content && rule.tags.length > 0) byTag |= TOKEN;
    ruleBits.set(rule, byTag);
  }
  return byName | byTag;
}

const QUOTES = `'"\``;

/** 首尾是同一引号的叶子记号。 */
function isQuotedLeaf(doc: Text, node: SyntaxNodeRef): boolean {
  if (node.to - node.from < 2) return false;
  const open = doc.sliceString(node.from, node.from + 1);
  if (!QUOTES.includes(open) || doc.sliceString(node.to - 1, node.to) !== open) return false;
  return node.node.firstChild === null;
}

/** 字符串类节点(扩展选区的「引号内部」一级只给它们)。 */
export function isStringLikeNode(doc: Text, node: SyntaxNodeRef): boolean {
  const bits = bitsOf(node);
  return (bits & STRING) !== 0 || ((bits & TOKEN) !== 0 && isQuotedLeaf(doc, node));
}

/** 非代码节点:字符串类 / 注释 / 正则 / Markdown 行内代码。 */
export function isNonCodeNode(doc: Text, node: SyntaxNodeRef): boolean {
  const bits = bitsOf(node);
  return (bits & NON_CODE) !== 0 || ((bits & TOKEN) !== 0 && isQuotedLeaf(doc, node));
}

/**
 * pos 处的字符是否在非代码区间里(与 nonCodeRanges 同一口径:最外层非代码节点里,有子结构的子节点是代码、照常往里判断)。
 * 只沿 pos 所在的节点链往上走,不遍历兄弟(长扁平列表里也是常数级)。
 */
export function isNonCodeAt(state: EditorState, pos: number): boolean {
  const path: SyntaxNode[] = [];
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) path.push(n);
  for (let i = path.length - 1; i >= 0; i--) {
    if (!isNonCodeNode(state.doc, path[i]!)) continue;
    const child = path[i - 1];
    if (!child || !child.firstChild) return true;
  }
  return false;
}

/**
 * [from, to) 附近非代码节点占的区间,扁平成 [起, 止, 起, 止, …](按起点升序、互不重叠)。非代码节点里的非叶子子节点
 *(模板字符串的 `${}`、f-string 的 `{}` 等)是代码,从区间里挖掉并照常遍历;叶子子节点(转义等)仍算在内。一次遍历语法树
 *(含匿名分块:范围外的整块跳过;旧式模式是扁平记号,同样适用)。
 */
export function nonCodeRanges(state: EditorState, from: number, to: number): number[] {
  const { doc } = state;
  const out: [number, number][] = [];
  const holes: SyntaxNode[] = []; // 非代码节点里的代码子树,另行遍历
  const addNonCode = (c: TreeCursor): void => {
    let gap = c.from;
    const end = c.to;
    if (c.firstChild()) {
      do {
        if (!c.firstChild()) continue;
        c.parent();
        if (gap < c.from) out.push([gap, c.from]);
        gap = c.to;
        holes.push(c.node);
      } while (c.nextSibling());
      c.parent();
    }
    if (gap < end) out.push([gap, end]);
  };
  // 先序遍历子树,遇非代码节点不再往下
  const walk = (c: TreeCursor): void => {
    for (let depth = 0; ; ) {
      let descend = c.to >= from && c.from <= to;
      if (descend && isNonCodeNode(doc, c)) {
        addNonCode(c);
        descend = false;
      }
      if (descend && c.firstChild()) {
        depth++;
        continue;
      }
      for (;;) {
        if (depth === 0) return;
        if (c.nextSibling()) break;
        c.parent();
        depth--;
      }
    }
  };
  walk(syntaxTree(state).cursor(IterMode.IncludeAnonymous));
  while (holes.length > 0) walk(holes.pop()!.cursor(IterMode.IncludeAnonymous));
  return out.sort((a, b) => a[0] - b[0]).flat();
}
