// 缩进 / 减少缩进(⌘] / ⌘[,Tab / ⇧Tab):VSCode ShiftCommand(useTabStops 默认开)。CodeMirror 的 indentMore / indentLess 每行
// 固定加 / 减一级:不对齐 tab stop(3 空格 ⌘] → 7、6 空格 ⌘[ → 2)、多行选区里的空行也加缩进。
// Ported from microsoft/vscode src/vs/editor/common/commands/shiftCommand.ts(ShiftCommand.shiftIndent / unshiftIndent /
// getEditOperations / computeCursorState)与 src/vs/editor/common/core/cursorColumns.ts(next / prev tab stop),MIT License,
// © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
// 与 VSCode 的差异:错位行(内容起点不在 tab stop 上)按 getEnterAction 判断「多出的空格是否属于上一行回车规则追加的前缀」——
// 这里只认块注释续行(以 `*` 开头、`*` 落在上一行已开始的块注释里、语言块注释为 `/*`):VSCode 内置语言的 onEnterRules 在
// `/**` / ` * ` 后都追加一个空格,照此把一个空格当内容;其余错位行对齐到 tab stop(VSCode 无回车规则时同)。
// 缩进只认空格与 tab(VSCode strings.firstNonWhitespaceIndex):行首的全角空格 / NBSP / U+FEFF 是内容。
// BDD: src/__tests__/editor-indentation/、src/__tests__/editor-text-commands/

import { EditorSelection, countColumn, type ChangeSpec, type EditorState, type Line } from '@codemirror/state';
import { getIndentUnit, indentUnit, syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import type { Command } from '@codemirror/view';

/** 下一个 tab stop(0 起的可见列;VSCode CursorColumns.nextRenderTabStop / nextIndentTabStop)。 */
const nextTabStop = (col: number, size: number): number => col + size - (col % size);
/** 上一个 tab stop(VSCode CursorColumns.prevRenderTabStop / prevIndentTabStop)。 */
const prevTabStop = (col: number, size: number): number => Math.max(0, col - 1 - ((col - 1) % size));

interface ShiftOptions {
  readonly tabSize: number;
  readonly indentSize: number;
  readonly insertSpaces: boolean;
}

/** 内容起点可见列为 contentCol 的行缩进一级 / 减一级后的缩进文本(VSCode ShiftCommand.shiftIndent / unshiftIndent)。 */
function shiftedIndent(contentCol: number, opts: ShiftOptions, unshift: boolean): string {
  if (opts.insertSpaces) {
    const stop = unshift ? prevTabStop(contentCol, opts.indentSize) : nextTabStop(contentCol, opts.indentSize);
    return ' '.repeat(stop);
  }
  const stop = unshift ? prevTabStop(contentCol, opts.tabSize) : nextTabStop(contentCol, opts.tabSize);
  return '\t'.repeat(stop / opts.tabSize);
}

/**
 * 错位行里属于内容的前导空格数(见文件头「与 VSCode 的差异」):只认块注释续行 —— 行首 `*` 后是空白 / `/` / 行尾,该 `*` 落在
 * 上一行就已开始的块注释里(语法树;VSCode 取上一行的回车规则,上一行不在块注释里则没有多出的空格),语言块注释为 `/*`。
 */
function contentSpaces(state: EditorState, line: Line, indentEnd: number, contentCol: number, indentSize: number): number {
  if (line.number === 1 || contentCol % indentSize === 0) return 0;
  const { text } = line;
  if (text.charCodeAt(indentEnd) !== 42 /* * */ || text.charCodeAt(indentEnd - 1) !== 32 /* 空格 */) return 0;
  if (indentEnd + 1 < text.length && !/[ \t/]/.test(text[indentEnd + 1]!)) return 0;
  const tokens = state.languageDataAt<{ block?: { open: string } }>('commentTokens', line.from)[0];
  if (tokens?.block?.open !== '/*') return 0;
  // 注释节点名大小写不敏感:Lezer 语法是 BlockComment / Comment,旧式模式(StreamLanguage)是小写的 comment。Lezer 的块注释节点
  // 跨行:起点在本行之前即上一行已开始的块注释。StreamLanguage 按行出记号,多行块注释每行各一个 comment 记号,起点就在本行的 `*`;
  // 这种记号也可能是从本行 `*` 开始的单行注释(SAS 行首 `*` 注释语句,legacy sas 整行标 comment)—— 再要求上一行行尾仍在未闭合
  // 的注释记号里(以 `*/` 结尾的已闭合)
  const tree = syntaxTree(state);
  const comment = commentAt(tree.resolveInner(line.from + indentEnd, 1));
  if (!comment) return 0;
  if (comment.from < line.from) return 1;
  const prev = state.doc.line(line.number - 1);
  const prevEnd = prev.from + prev.text.trimEnd().length;
  if (prevEnd === prev.from) return 0;
  const open = commentAt(tree.resolveInner(prevEnd, -1));
  return open && open.to >= prevEnd && !state.sliceDoc(open.from, prevEnd).endsWith('*/') ? 1 : 0;
}

/** node 或其祖先里的注释节点。 */
function commentAt(node: SyntaxNode | null): SyntaxNode | null {
  for (; node; node = node.parent) if (/comment/i.test(node.name)) return node;
  return null;
}

/** 行首缩进的长度:只认空格与 tab(VSCode strings.firstNonWhitespaceIndex;全角空格 / NBSP / U+FEFF 是内容)。 */
const indentLength = (text: string): number => /^[ \t]*/.exec(text)![0].length;

function shiftLines(state: EditorState, unshift: boolean) {
  const unit = state.facet(indentUnit);
  const opts: ShiftOptions = { tabSize: state.tabSize, indentSize: getIndentUnit(state), insertSpaces: !unit.includes('\t') };
  let atLine = -1;
  return state.changeByRange((range) => {
    const { doc } = state;
    const startLine = doc.lineAt(range.from);
    let endLine = doc.lineAt(range.to);
    // 选区止于下一行行首 → 不含那一行(VSCode endColumn === 1)
    if (endLine.number !== startLine.number && range.to === endLine.from) endLine = doc.line(endLine.number - 1);
    const indentEmptyLines = startLine.number === endLine.number;
    const changes: ChangeSpec[] = [];
    // 空光标落在只含空白的行:光标放到新缩进末尾(VSCode _useLastEditRangeForCursorEndPosition)
    let cursorAtEditEnd = range.empty && /^\s*$/.test(startLine.text);
    let lastEditEnd = -1;
    let startStaysPut = false;
    for (let n = startLine.number; n <= endLine.number; n++) {
      if (n <= atLine) continue;
      atLine = n;
      const line = doc.line(n);
      const text = line.text;
      let indentEnd = indentLength(text);
      if (unshift && indentEnd === 0) continue;
      if (!indentEmptyLines && !unshift && text.length === 0) continue;
      const contentCol = countColumn(text.slice(0, indentEnd), state.tabSize);
      indentEnd -= contentSpaces(state, line, indentEnd, contentCol, opts.indentSize);
      if (unshift && indentEnd === 0) continue;
      const desired = shiftedIndent(countColumn(text.slice(0, indentEnd), state.tabSize), opts, unshift);
      changes.push({ from: line.from, to: line.from + indentEnd, insert: desired });
      lastEditEnd = line.from + indentEnd;
      if (n === startLine.number && !range.empty) startStaysPut = range.from - line.from <= indentEnd;
    }
    if (lastEditEnd < 0) cursorAtEditEnd = false;
    const changeSet = state.changes(changes);
    // 落在被替换的旧缩进内部的位置:新旧缩进公共长度内原地不动,超出的停在新缩进末尾(VSCode IntervalTree nodeAcceptEdit commonLength)
    const map = (pos: number, assoc: -1 | 1): number => {
      for (const c of changes as { from: number; to: number; insert: string }[]) {
        if (pos > c.from && pos < c.to) return changeSet.mapPos(c.from, -1) + Math.min(pos - c.from, c.insert.length);
      }
      return changeSet.mapPos(pos, assoc);
    };
    if (cursorAtEditEnd) return { changes, range: EditorSelection.cursor(changeSet.mapPos(lastEditEnd, 1)) };
    if (range.empty) return { changes, range: EditorSelection.cursor(map(range.head, 1)) };
    // 非空选区两端随编辑扩展(VSCode AlwaysGrowsWhenTypingAtEdges);起点原在缩进里 → 起点列保持不动(_selectionStartColumnStaysPut)
    let from = map(range.from, -1);
    const to = map(range.to, 1);
    if (startStaysPut) from = Math.min(from, changeSet.mapPos(startLine.from, -1) + (range.from - startLine.from));
    return { changes, range: range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from) };
  });
}

/** 缩进(⌘] / Tab):各选中行加到下一个 tab stop;多行选区跳过空行。 */
export const indentLines: Command = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  // 光标在视口外时滚回(VSCode executeCommands 后 revealAll;同注释 / 移动行)
  dispatch(state.update(shiftLines(state, false), { scrollIntoView: true, userEvent: 'input.indent' }));
  return true;
};

/** 减少缩进(⌘[ / ⇧Tab):各选中行退到上一个 tab stop。 */
export const outdentLines: Command = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  dispatch(state.update(shiftLines(state, true), { scrollIntoView: true, userEvent: 'delete.dedent' }));
  return true;
};
