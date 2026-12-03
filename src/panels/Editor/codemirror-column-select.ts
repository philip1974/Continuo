// ⇧⌥ 拖动列选择对齐 VSCode ColumnSelection.columnSelect(CodeMirror rectangularSelection 给范围内每行都加选区,短行加在行尾;
// 行序按文档顺序、主选区为最后一个新增):
// - 列宽 > 0 时跳过两列都超出行尾的短行(从左往右拖:行尾在起始列之前;从右往左拖:行尾在鼠标列之前);全部被跳过 → 各行行尾
//   一个光标;列宽 = 0(竖直拖)不跳过,短行光标落在行尾;
// - 每行锚点在按下时的列、头在鼠标所在列(从右往左拖 → 头在左);主光标是起始(按下)行。
// 拖动中的指针处理(行列取法、文档改变时映射起点)照 CodeMirror rectangularSelection。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/common/cursor/cursorColumnSelection.ts(ColumnSelection.columnSelect)。
// Ported from codemirror/view (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md):
// src/rectangular-selection.ts(rectangleSelectionStyle / getPos / absoluteColumn)。
// BDD: src/__tests__/editor-mouse-multicursor/

import { EditorSelection, countColumn, findColumn, type EditorState, type SelectionRange, type Extension } from '@codemirror/state';
import { EditorView, type MouseSelectionStyle } from '@codemirror/view';

/** 行号(1 起)与可见列(按 tab 宽度展开)。 */
export interface ColumnPos {
  readonly line: number;
  readonly col: number;
}

/** 列选择的各行选区(纯函数;VSCode columnSelect):从起始行往鼠标行排列,第一个是主选区(起始行)。 */
export function columnSelectRanges(state: EditorState, from: ColumnPos, to: ColumnPos): SelectionRange[] {
  const count = Math.abs(to.line - from.line) + 1;
  const reversed = from.line > to.line;
  const isRTL = from.col > to.col;
  const isLTR = from.col < to.col;
  const tabSize = state.tabSize;
  const out: SelectionRange[] = [];
  for (let i = 0; i < count; i++) {
    const line = state.doc.line(from.line + (reversed ? -i : i));
    const start = findColumn(line.text, from.col, tabSize);
    const end = findColumn(line.text, to.col, tabSize);
    const visibleStart = countColumn(line.text, tabSize, start);
    const visibleEnd = countColumn(line.text, tabSize, end);
    if (isLTR && (visibleStart > to.col || visibleEnd < from.col)) continue;
    if (isRTL && (visibleEnd > from.col || visibleStart < to.col)) continue;
    out.push(EditorSelection.range(line.from + start, line.from + end));
  }
  if (out.length === 0) {
    // 鼠标在所有行的行尾之后 → 各行行尾一个光标
    for (let i = 0; i < count; i++) out.push(EditorSelection.cursor(state.doc.line(from.line + (reversed ? -i : i)).to));
  }
  return out;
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
    : off === line.length ? Math.max(absoluteColumn(view, event.clientX), countColumn(line.text, view.state.tabSize))
      : countColumn(line.text, view.state.tabSize, off);
  return { line: line.number, col, off };
}

function columnSelectStyle(view: EditorView, event: MouseEvent): MouseSelectionStyle {
  let start = getPos(view, event);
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
  return EditorView.mouseSelectionStyle.of((view, event) => (eventFilter(event) ? columnSelectStyle(view, event) : null));
}
