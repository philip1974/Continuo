// ⇧⌥ 拖动列选择对齐 VSCode ColumnSelection.columnSelect(CodeMirror rectangularSelection 给范围内每行都加选区,短行加在行尾;
// 行序按文档顺序、主选区为最后一个新增):
// - 列宽 > 0 时跳过两列都超出行尾的短行(从左往右拖:行尾在起始列之前;从右往左拖:行尾在鼠标列之前);全部被跳过 → 各行行尾
//   一个光标;列宽 = 0(竖直拖)不跳过,短行光标落在行尾;
// - 起点是当前主光标的锚点(VSCode multiCursorModifier=alt 时 ⇧⌥ 按下走 _columnSelect(doColumnSelect=true),取
//   getCursorColumnSelectData():无列选择时是主光标 selectionStart,紧接上次列选择时是那次的起点),不是按下处;
// - 每行锚点在起点列、头在鼠标所在列(从右往左拖 → 头在左);主光标是起点行;
// - 按视图行:跳过被折叠隐藏的行(不展开折叠);可见列照 VSCode CursorColumns(全角 / 表情 2 列、tab / 宽字符中间取较近一侧)。
// 拖动中的指针处理(行列取法、文档改变时映射起点)照 CodeMirror rectangularSelection。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursorColumnSelection.ts(ColumnSelection.columnSelect)、
// src/vs/editor/browser/coreCommands.ts(ColumnSelect)、src/vs/editor/common/cursor/cursor.ts(getCursorColumnSelectData)、
// src/vs/editor/common/core/cursorColumns.ts(visibleColumnFromColumn / columnFromVisibleColumn,见 codemirror-text-commands.ts)。
// Ported from codemirror/view (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md):
// src/rectangular-selection.ts(rectangleSelectionStyle / getPos / absoluteColumn)。
// BDD: src/__tests__/editor-mouse-multicursor/

import { EditorSelection, type EditorState, type Line, type SelectionRange, type Extension } from '@codemirror/state';
import { foldedRanges } from '@codemirror/language';
import { EditorView, type MouseSelectionStyle } from '@codemirror/view';
import { indexAtVisibleColumn, visibleColumnAt } from './codemirror-text-commands';
import { selectionStartPos } from './codemirror-line-number-select';

/** 行号(1 起)与可见列(按 tab 宽度展开)。 */
export interface ColumnPos {
  readonly line: number;
  readonly col: number;
}

/**
 * 列选择的各行选区(纯函数;VSCode columnSelect):从起始行往鼠标行排列,第一个是主选区(起始行)。VSCode 按视图行逐行处理 →
 * 被折叠隐藏的行(行首落在已折叠区域内)跳过,选区不进折叠、折叠不被展开;可见列按 VSCode CursorColumns 算(全角 / 表情 2 列,
 * 落在 tab / 宽字符中间取较近一侧)。
 */
export function columnSelectRanges(state: EditorState, from: ColumnPos, to: ColumnPos): SelectionRange[] {
  const count = Math.abs(to.line - from.line) + 1;
  const reversed = from.line > to.line;
  const isRTL = from.col > to.col;
  const isLTR = from.col < to.col;
  const tabSize = state.tabSize;
  const folded = foldedRanges(state);
  const lines: Line[] = [];
  for (let i = 0; i < count; i++) {
    const line = state.doc.line(from.line + (reversed ? -i : i));
    let hidden = false; // 起始行是按下处,总可见
    if (i > 0) folded.between(line.from, line.from, (f, t) => {
      if (f < line.from && line.from <= t) hidden = true;
    });
    if (!hidden) lines.push(line);
  }
  const out: SelectionRange[] = [];
  for (const line of lines) {
    const start = indexAtVisibleColumn(line.text, from.col, tabSize);
    const end = indexAtVisibleColumn(line.text, to.col, tabSize);
    const visibleStart = visibleColumnAt(line.text, start, tabSize);
    const visibleEnd = visibleColumnAt(line.text, end, tabSize);
    if (isLTR && (visibleStart > to.col || visibleEnd < from.col)) continue;
    if (isRTL && (visibleEnd > from.col || visibleStart < to.col)) continue;
    out.push(EditorSelection.range(line.from + start, line.from + end));
  }
  // 鼠标在所有行的行尾之后 → 各行行尾一个光标
  return out.length > 0 ? out : lines.map((line) => EditorSelection.cursor(line.to));
}

// 行内偏移超过此值不精确计算列(同 CodeMirror MaxOff:按偏移 = 列估计)
const MAX_OFF = 2000;

function absoluteColumn(view: EditorView, x: number): number {
  const ref = view.coordsAtPos(view.viewport.from);
  return ref ? Math.round(Math.abs((ref.left - x) / view.defaultCharacterWidth)) : 0;
}

function getPos(view: EditorView, event: MouseEvent): ColumnPos & { readonly off: number } {
  const offset = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  const line = view.state.doc.lineAt(offset);
  const off = offset - line.from;
  const col = off > MAX_OFF ? off
    : off === line.length ? Math.max(absoluteColumn(view, event.clientX), visibleColumnAt(line.text, off, view.state.tabSize))
      : visibleColumnAt(line.text, off, view.state.tabSize);
  return { line: line.number, col, off };
}

/**
 * 列选择的起点(VSCode ColumnSelect 的 doColumnSelect=true:取 getCursorColumnSelectData().from*)= 主光标
 * selectionStart 的起点,不是按下处:普通选区是锚点;紧接行号选行(行模式)是进入行行首(见 selectionStartPos)。紧接上次
 * 列选择时主选区是那次起点行的选区、锚点就在那次的起点列(起点行不会被当短行跳过)→ 连续 ⇧⌥ 单击同样从首次列选的起点拉。
 * 刻意差异:CodeMirror 自带的双击选词 / 三击选行后向上拖,锚点在词尾 / 行尾且不记录进入区间,起点仍取锚点(VSCode 取词首 / 行首)。
 */
function columnSelectStart(view: EditorView): ColumnPos & { readonly off: number } {
  const anchor = selectionStartPos(view);
  const line = view.state.doc.lineAt(anchor);
  const off = anchor - line.from;
  return { line: line.number, col: visibleColumnAt(line.text, off, view.state.tabSize), off };
}

function columnSelectStyle(view: EditorView): MouseSelectionStyle {
  let start = columnSelectStart(view);
  let startSel = view.state.selection;
  return {
    update(update) {
      if (!update.docChanged) return;
      const newStart = update.changes.mapPos(update.startState.doc.line(start.line).from);
      const newLine = update.state.doc.lineAt(newStart);
      start = { line: newLine.number, col: start.col, off: Math.min(start.off, newLine.length) };
      startSel = startSel.map(update.changes);
    },
    get(event, _extend, multiple) {
      const ranges = columnSelectRanges(view.state, start, getPos(view, event));
      return multiple ? EditorSelection.create(ranges.concat(startSel.ranges), 0) : EditorSelection.create(ranges, 0);
    },
  };
}

/** 列选择(替代 CodeMirror rectangularSelection;eventFilter 决定哪些按下开始列选择)。 */
export function columnSelection(eventFilter: (event: MouseEvent) => boolean): Extension {
  return EditorView.mouseSelectionStyle.of((view, event) => (eventFilter(event) ? columnSelectStyle(view) : null));
}
