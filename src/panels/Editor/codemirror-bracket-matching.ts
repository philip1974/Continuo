// 光标贴着括号时高亮它与配对括号(VSCode editor.matchBrackets;CodeMirror basicSetup 的 bracketMatching())。
// 与 CodeMirror 原版逐条相同(默认配置:光标两侧都看、括号 ()[]{}、纯文本扫描上限 10000 字符、类名 cm-matchingBracket /
// cm-nonmatchingBracket、输入法组字期间只映射不重算),只改一处性能:语法树括号(JSON / JS 的括号节点、HTML 标签等带
// openedBy / closedBy 的节点)向左找配对时,CodeMirror 逐个 prevSibling —— @lezer/common 在节点缓冲区内每次 prevSibling 都从
// 父节点开头重扫,长列表里平方级(2MB 扁平 JSON 光标贴末尾 `]` 一次约 0.6s,每次选区变化 / 输入都重算)。这里改为从父节点开头
// 向右走一遍(nextSibling 为常数时间)记下有括号角色的子节点,再按原规则从 token 往左 / 往右配对:结果与原版相同,线性时间;
// 语法树未变时光标在同一父节点的括号间移动沿用上次记下的子节点(2MB 扁平数组重扫一次约 10–20ms,沿用 < 1ms)。
// (VSCode 用括号对 AST 查询,旧式路径给 20ms 时间上限;这里不设上限,远端括号照常高亮。)
// 光标处取哪对另按 VSCode matchBracket(bracketPairsImpl.ts):字符串 / 注释 / 正则等非代码区间里贴着的括号不高亮(CodeMirror 会在
// 同类记号内配对);左右都贴着括号时取右边(CodeMirror 先看左边),只取配上的,都配不上才退回配不上的。
// Ported from codemirror/language src/matchbrackets.ts(bracketMatching、bracketDeco、matchBrackets、matchMarkedBrackets、
// matchPlainBrackets、matchingNodes、findHandle、defaultRenderMatch),MIT License,© Marijn Haverbeke and others
//(见 LICENSE-3RD-PARTY.md)。baseTheme 未搬:codeEditorTheme 已给 .cm-focused 下两种类名配色。
// BDD: src/__tests__/editor-bracket-matching/

import { bracketMatchingHandle, syntaxTree } from '@codemirror/language';
import type { EditorState, Extension, Range } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { NodeProp, type NodeType, type SyntaxNode, type Tree } from '@lezer/common';
import { isNonCodeAt } from './codemirror-non-code';

const BRACKETS = '()[]{}';
const MAX_SCAN_DISTANCE = 10000;

interface Span {
  from: number;
  to: number;
}

export interface BracketMatch {
  start: Span;
  end?: Span;
  matched: boolean;
}

const matchingMark = Decoration.mark({ class: 'cm-matchingBracket' });
const nonmatchingMark = Decoration.mark({ class: 'cm-nonmatchingBracket' });

function renderMatch(match: BracketMatch): Range<Decoration>[] {
  const mark = match.matched ? matchingMark : nonmatchingMark;
  const out = [mark.range(match.start.from, match.start.to)];
  if (match.end) out.push(mark.range(match.end.from, match.end.to));
  return out;
}

/**
 * 光标处要高亮的括号对。与 VSCode matchBracket(bracketPairsImpl.ts)一致:非代码区间里的括号不算;左右都贴着括号时取右边
 *(按贴着的括号起点取最大,findLastMaxBy),只取配上的,都配不上才退回配不上的(样式透明)。
 */
function matchAtCursor(state: EditorState, head: number): BracketMatch | null {
  const right = matchBrackets(state, head, 1) || (head < state.doc.length && matchBrackets(state, head + 1, -1)) || null;
  const left = matchBrackets(state, head, -1) || (head > 0 && matchBrackets(state, head - 1, 1)) || null;
  const found = [right, left].filter((m): m is BracketMatch => m !== null && !isNonCodeAt(state, m.start.from));
  return found.find((m) => m.matched) ?? found[0] ?? null;
}

function bracketDeco(state: EditorState): DecorationSet {
  let decorations: Range<Decoration>[] = [];
  for (const range of state.selection.ranges) {
    if (!range.empty) continue;
    const match = matchAtCursor(state, range.head);
    if (match) decorations = decorations.concat(renderMatch(match));
  }
  return Decoration.set(decorations, true);
}

const bracketMatcher = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    paused = false;
    constructor(view: { state: EditorState }) {
      this.decorations = bracketDeco(view.state);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.selectionSet || this.paused) {
        if (update.view.composing) {
          this.decorations = this.decorations.map(update.changes);
          this.paused = true;
        } else {
          this.decorations = bracketDeco(update.state);
          this.paused = false;
        }
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** 替换 basicSetup 里的 bracketMatching()。 */
export const bracketMatchingHighlight: Extension = bracketMatcher;

function matchingNodes(node: NodeType, dir: -1 | 1): readonly string[] | null {
  const byProp = node.prop(dir < 0 ? NodeProp.openedBy : NodeProp.closedBy);
  if (byProp) return byProp;
  if (node.name.length === 1) {
    const index = BRACKETS.indexOf(node.name);
    if (index > -1 && index % 2 === (dir < 0 ? 1 : 0)) return [BRACKETS[index + dir]!];
  }
  return null;
}

function findHandle(node: SyntaxNode): Span | null {
  const hasHandle = node.type.prop(bracketMatchingHandle);
  return hasHandle ? hasHandle(node) : node;
}

/** 同 @codemirror/language matchBrackets(默认配置)。 */
export function matchBrackets(state: EditorState, pos: number, dir: -1 | 1): BracketMatch | null {
  const tree = syntaxTree(state);
  const node = tree.resolveInner(pos, dir);
  for (let cur: SyntaxNode | null = node; cur; cur = cur.parent) {
    const matches = matchingNodes(cur.type, dir);
    if (matches && cur.from < cur.to) {
      const handle = findHandle(cur);
      if (handle && (dir > 0 ? pos >= handle.from && pos < handle.to : pos > handle.from && pos <= handle.to))
        return matchMarkedBrackets(tree, dir, cur, handle, matches);
    }
  }
  return matchPlainBrackets(state, pos, dir, tree, node.type);
}

// 节点类型在同层兄弟里扮演的括号角色(位标记;与 matchMarkedBrackets 的判断次序一致)
const MATCHES = 1; // 正是要找的配对括号(另须非空)
const SAME_DIR = 2; // 与起点同向的括号(嵌套加一层)
const OTHER_DIR = 4; // 反向括号(配对或不配)

interface Sibling {
  node: SyntaxNode;
  from: number;
  to: number;
  role: number;
}

/**
 * 父节点下有括号角色的子节点(按顺序)。同一棵语法树(解析一更新就是新对象)、同一父节点与方向时沿用上次的结果:光标在同一对大括号
 * 附近移动不再重扫(一次约 2MB 扁平数组 10–20ms)。
 */
let lastSiblings: { tree: Tree; from: number; to: number; type: NodeType; key: string; list: Sibling[] } | null = null;

function bracketSiblings(tree: Tree, parent: SyntaxNode, dir: -1 | 1, matching: readonly string[]): Sibling[] {
  const key = `${dir}\n${matching.join('\n')}`;
  const c = lastSiblings;
  if (c && c.tree === tree && c.from === parent.from && c.to === parent.to && c.type === parent.type && c.key === key) return c.list;
  // 角色按节点类型缓存(长列表里绝大多数兄弟是同几种非括号类型;嵌入语言的节点类型 id 可能与外层重复,另核对类型本身)
  const roleTypes: NodeType[] = [];
  const roles: number[] = [];
  const list: Sibling[] = [];
  const cursor = parent.cursor();
  if (cursor.firstChild())
    do {
      const { type } = cursor;
      let role: number;
      if (roleTypes[type.id] === type) {
        role = roles[type.id]!;
      } else {
        role =
          (matching.indexOf(type.name) > -1 ? MATCHES : 0) |
          (matchingNodes(type, dir) ? SAME_DIR : 0) |
          (matchingNodes(type, dir === 1 ? -1 : 1) ? OTHER_DIR : 0);
        roleTypes[type.id] = type;
        roles[type.id] = role;
      }
      if (role === 0) continue;
      if (role & MATCHES && cursor.from >= cursor.to) role &= ~MATCHES;
      if (role) list.push({ node: cursor.node, from: cursor.from, to: cursor.to, role });
    } while (cursor.nextSibling());
  lastSiblings = { tree, from: parent.from, to: parent.to, type: parent.type, key, list };
  return list;
}

function matchMarkedBrackets(
  tree: Tree,
  dir: -1 | 1,
  token: SyntaxNode,
  handle: Span,
  matching: readonly string[],
): BracketMatch {
  const parent = token.parent;
  const firstToken = { from: handle.from, to: handle.to };
  let depth = 0;
  // 依次判断 token 一侧的兄弟;返回非 undefined 即得出结果
  const step = (s: Sibling): BracketMatch | undefined => {
    if (depth === 0 && s.role & MATCHES) {
      const endHandle = findHandle(s.node);
      return { start: firstToken, end: endHandle ? { from: endHandle.from, to: endHandle.to } : undefined, matched: true };
    } else if (s.role & SAME_DIR) {
      depth++;
    } else if (s.role & OTHER_DIR) {
      if (depth === 0) {
        const endHandle = findHandle(s.node);
        return {
          start: firstToken,
          end: endHandle && endHandle.from < endHandle.to ? { from: endHandle.from, to: endHandle.to } : undefined,
          matched: false,
        };
      }
      depth--;
    }
    return undefined;
  };
  if (!parent) return { start: firstToken, matched: false };
  // token 本身是同向括号,必在列表里(沿用的列表里找不到 = 不是同一父节点,重扫)
  const indexOfToken = (list: Sibling[]): number =>
    list.findIndex((s) => s.from === token.from && s.to === token.to && s.node.type === token.type);
  let list = bracketSiblings(tree, parent, dir, matching);
  let i = indexOfToken(list);
  if (i < 0) {
    lastSiblings = null;
    list = bracketSiblings(tree, parent, dir, matching);
    i = indexOfToken(list);
    if (i < 0) return { start: firstToken, matched: false };
  }
  // 原版向右从 childAfter(token.to)(终点越过 token 终点的第一个子节点)起逐个 nextSibling、只看起点不在 token 终点前的;
  // 向左从 childBefore(token.from)(起点在 token 起点前的最后一个)起逐个 prevSibling、只看终点不越过 token 起点的。
  // 兄弟不重叠,两者都只是跳过贴着 token 的零宽节点
  if (dir > 0) {
    for (let k = i + 1; k < list.length; k++) {
      const s = list[k]!;
      if (s.to <= token.to) continue;
      const r = step(s);
      if (r) return r;
    }
  } else {
    for (let k = i - 1; k >= 0; k--) {
      const s = list[k]!;
      if (s.from >= token.from) continue;
      const r = step(s);
      if (r) return r;
    }
  }
  return { start: firstToken, matched: false };
}

function matchPlainBrackets(state: EditorState, pos: number, dir: -1 | 1, tree: Tree, tokenType: NodeType): BracketMatch | null {
  if (dir < 0 ? !pos : pos === state.doc.length) return null;
  const startCh = dir < 0 ? state.sliceDoc(pos - 1, pos) : state.sliceDoc(pos, pos + 1);
  const bracket = BRACKETS.indexOf(startCh);
  if (bracket < 0 || (bracket % 2 === 0) !== dir > 0) return null;
  const startToken = { from: dir < 0 ? pos - 1 : pos, to: dir > 0 ? pos + 1 : pos };
  const iter = state.doc.iterRange(pos, dir > 0 ? state.doc.length : 0);
  let depth = 0;
  for (let distance = 0; !iter.next().done && distance <= MAX_SCAN_DISTANCE; ) {
    const text = iter.value;
    if (dir < 0) distance += text.length;
    const basePos = pos + distance * dir;
    for (let p = dir > 0 ? 0 : text.length - 1, end = dir > 0 ? text.length : -1; p !== end; p += dir) {
      const found = BRACKETS.indexOf(text[p]!);
      if (found < 0 || tree.resolveInner(basePos + p, 1).type !== tokenType) continue;
      if ((found % 2 === 0) === dir > 0) {
        depth++;
      } else if (depth === 1) {
        return { start: startToken, end: { from: basePos + p, to: basePos + p + 1 }, matched: found >> 1 === bracket >> 1 };
      } else {
        depth--;
      }
    }
    if (dir > 0) distance += text.length;
  }
  return iter.done ? { start: startToken, matched: false } : null;
}
