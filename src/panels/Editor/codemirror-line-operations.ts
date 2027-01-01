// 行命令对齐 VSCode(CodeMirror 自带的 moveLine / copyLine / deleteLineBoundary* 在这些点上不同):
// - 上移 / 下移行(⌥↑ / ⌥↓):已在首 / 末行的选区原地保留,其余照常移动,主选区不变(CodeMirror moveLine 跳过边界块却不放回其选区,
//   mainIndex 仍用原值:主光标不在边界时抛错、在边界时丢光标)。相邻选区所在行仍合成一块移动(同 CodeMirror)。
//   代码编辑器经命令注册表、Markdown 代码块经 replaceBasicSetupLineKeys 用同一组命令(复制行、⌘⌫ / ⌘⌦、删除行 ⇧⌘K 同)。
// - 向上 / 向下复制行(⇧⌥↑ / ⇧⌥↓):逐选区复制,起点与前一个选区的终点同行的跳过(VSCode AbstractCopyLinesAction,先选中的胜出,
//   这里以主选区为先、其余按位置);止于下一行行首的多行选区不含该行;选区不随插入增长(VSCode trackSelection:非空
//   NeverGrowsWhenTypingAtEdges,空光标在行尾 GrowsOnlyWhenTypingBefore、否则 GrowsOnlyWhenTypingAfter)—— ⌘L 后连按 ⇧⌥↑
//   选区始终是原来那一行;向上复制光标留在上面那份,向下复制落在下面那份。
// - ⌘⌫ / ⌘⌦(mac;VSCode deleteAllLeft / deleteAllRight,其它平台无默认键):按逻辑行(自动换行时也删到第 1 列 / 行尾);
//   ⌘⌫ 有选区删从选区首行行首到选区末尾,空光标在行首删掉上一行的换行;⌘⌦ 有选区只删选区,空光标在行尾删掉换行;
//   多光标的删除范围重叠 / 相接的合并,光标落在各自删除处,主光标是包含原主选区的那一个。前后断开撤销(VSCode pushUndoStop)。
// 刻意差异:移动行不按语言规则重新缩进(VSCode editor.autoIndent,同 CodeMirror 原行为);复制行去重时逐个与前一个胜出的选区
// 比较(VSCode 只在冲突时更新比较对象,不同行之后同一行的多个光标会把该行复制多次);被跳过的复制选区不套用空行复制的下移一行
// (VSCode 对它也下移,可能落出文档);⌘⌫ 后的光标按删除映射(VSCode _getEndCursorState 对不止于第 1 列的范围不减去前面删掉的行数)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/editor/contrib/linesOperations/browser/moveLinesCommand.ts(边界选区原地保留)、copyLinesCommand.ts、
// linesOperations.ts(AbstractCopyLinesAction、AbstractDeleteAllToBoundaryAction、DeleteAllLeftAction / DeleteAllRightAction 的
// _getRangesToDelete)。
// selectedLineBlocks / moveLine Ported from codemirror/commands (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-text-commands/

import { EditorSelection, Prec, type ChangeSpec, type EditorState, type Extension, type SelectionRange } from '@codemirror/state';
import { keymap, type Command, type EditorView } from '@codemirror/view';
import { foldedRanges, unfoldEffect } from '@codemirror/language';
import { snapOutOfSurrogate } from './snap-out-of-surrogate';

type LineBlock = { from: number; to: number; ranges: SelectionRange[] };

/** 选区所跨的行合成块(相邻 / 重叠的合并;止于行首的非空选区不含该行)。照抄 CodeMirror selectedLineBlocks。 */
function selectedLineBlocks(state: EditorState): LineBlock[] {
  const blocks: LineBlock[] = [];
  let upto = -1;
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from);
    let endLine = state.doc.lineAt(range.to);
    if (!range.empty && range.to === endLine.from) endLine = state.doc.lineAt(range.to - 1);
    if (upto >= startLine.number) {
      const prev = blocks[blocks.length - 1]!;
      prev.to = endLine.to;
      prev.ranges.push(range);
    } else {
      blocks.push({ from: startLine.from, to: endLine.to, ranges: [range] });
    }
    upto = endLine.number + 1;
  }
  return blocks;
}

function moveLines(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const changes: ChangeSpec[] = [];
  const ranges: SelectionRange[] = [];
  // 移动的块或与它交换的行和已折叠区域相交 → 展开这些折叠:折叠只按位置映射,交换后会把移来的行画进占位符(`function b() {…const z`)
  // 或挂到不再是首行的行上(VSCode 按行重算折叠区域,光标进隐藏行即展开)
  const folded = foldedRanges(state);
  const unfold: { from: number; to: number }[] = [];
  const unfoldTouching = (lo: number, hi: number) =>
    folded.between(lo, hi, (from, to) => {
      if (to >= lo && from <= hi && !unfold.some((u) => u.from === from && u.to === to)) unfold.push({ from, to });
    });
  for (const block of selectedLineBlocks(state)) {
    // 已在首 / 末行:选区原地保留(VSCode MoveLinesCommand 只跟踪不编辑)。其它块的移动都在它之后 / 之前且不改总长,位置不变。
    // 下移按原选区的终点所在行判(VSCode endLineNumber === lineCount,先于「止于行首不含该行」):⌘L 选中末行后 ⌥↓ 不动
    //(此前按去掉该行的块判,`y` 与结尾空行对调、文件丢了结尾换行)
    const atEdge = forward
      ? block.ranges.some((r) => state.doc.lineAt(r.to).number === state.doc.lines)
      : block.from === 0;
    if (atEdge) {
      ranges.push(...block.ranges);
      continue;
    }
    const nextLine = state.doc.lineAt(forward ? block.to + 1 : block.from - 1);
    const size = nextLine.length + 1;
    unfoldTouching(Math.min(block.from, nextLine.from), Math.max(block.to, nextLine.to));
    if (forward) {
      changes.push({ from: block.to, to: nextLine.to }, { from: block.from, insert: nextLine.text + state.lineBreak });
      for (const r of block.ranges)
        ranges.push(EditorSelection.range(Math.min(state.doc.length, r.anchor + size), Math.min(state.doc.length, r.head + size)));
    } else {
      changes.push({ from: nextLine.from, to: block.from }, { from: block.to, insert: state.lineBreak + nextLine.text });
      for (const r of block.ranges) ranges.push(EditorSelection.range(r.anchor - size, r.head - size));
    }
  }
  if (!changes.length) return false;
  // ranges 与原选区一一对应、顺序相同 → 主选区下标不变
  // 先单独展开(按改动前的坐标;同一事务里 foldState 先按改动映射折叠再比对坐标,两端被平移的认不出)。只改装饰,文档 / 选区不变
  if (unfold.length > 0) view.dispatch({ effects: unfold.map((r) => unfoldEffect.of(r)) });
  view.dispatch({
    changes,
    scrollIntoView: true,
    selection: EditorSelection.create(ranges, state.selection.mainIndex),
    userEvent: 'move.line',
  });
  return true;
}

export const moveLinesUp: Command = (view) => moveLines(view, false);
export const moveLinesDown: Command = (view) => moveLines(view, true);

function copyLines(view: EditorView, down: boolean): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const { doc } = state;
  const { mainIndex } = state.selection;
  const items = state.selection.ranges.map((range, i) => {
    const startLine = doc.lineAt(range.from);
    const endLine = doc.lineAt(range.to);
    // 多行且止于行首 → 不含该行,复制后终点放回下一行行首(VSCode _endLineNumberDelta)
    const shrink = startLine.number < endLine.number && range.to === endLine.from;
    const lastLine = shrink ? doc.line(endLine.number - 1) : endLine;
    // VSCode 的选区顺序是主选区在先(getSelections);index 小的胜出
    return { range, order: i === mainIndex ? -1 : i, startLine, endLineNumber: endLine.number, lastLine, shrink, ignore: false };
  });
  // 起点与前一个(胜出的)选区终点同行 → 会复制同一行,只留一个(VSCode AbstractCopyLinesAction)
  let prev = items[0]!;
  for (let i = 1; i < items.length; i++) {
    const curr = items[i]!;
    if (prev.endLineNumber !== curr.startLine.number) {
      prev = curr;
      continue;
    }
    if (prev.order < curr.order) {
      curr.ignore = true;
    } else {
      prev.ignore = true;
      prev = curr;
    }
  }
  const specs: ChangeSpec[] = [];
  for (const it of items) {
    if (it.ignore) continue;
    const source = doc.sliceString(it.startLine.from, it.lastLine.to);
    specs.push(
      down
        ? { from: it.startLine.from, insert: source + state.lineBreak }
        : { from: it.lastLine.to, insert: state.lineBreak + source },
    );
  }
  const changes = state.changes(specs);
  const newDoc = changes.apply(doc);
  const lineStartAfter = (pos: number, delta: number): number => newDoc.line(newDoc.lineAt(pos).number + delta).from;
  const ranges = items.map((it) => {
    const from = it.range.from;
    const to = it.shrink ? it.lastLine.to : it.range.to;
    let newFrom: number;
    let newTo: number;
    if (from === to) {
      newFrom = newTo = changes.mapPos(from, from === doc.lineAt(from).to ? -1 : 1);
    } else {
      newFrom = changes.mapPos(from, 1);
      newTo = changes.mapPos(to, -1);
    }
    // 向下复制空行:跟踪的位置留在上面那份,下移一行(VSCode _startLineNumberDelta / _endLineNumberDelta)
    const emptyDown = down && !it.ignore && it.startLine.from === it.lastLine.to;
    if (emptyDown) newFrom = lineStartAfter(newFrom, 1);
    if (it.shrink || emptyDown) newTo = lineStartAfter(newTo, (it.shrink ? 1 : 0) + (emptyDown ? 1 : 0));
    return it.range.anchor > it.range.head ? EditorSelection.range(newTo, newFrom) : EditorSelection.range(newFrom, newTo);
  });
  view.dispatch(
    state.update({ changes, selection: EditorSelection.create(ranges, mainIndex), scrollIntoView: true, userEvent: 'input.copyline' }),
  );
  return true;
}

export const copyLinesUp: Command = (view) => copyLines(view, false);
export const copyLinesDown: Command = (view) => copyLines(view, true);

type Span = { from: number; to: number };

function deleteAllToBoundary(view: EditorView, toDelete: (state: EditorState, range: SelectionRange) => Span): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const spans = state.selection.ranges.map((r) => toDelete(state, r)).sort((a, b) => a.from - b.from || a.to - b.to);
  // 重叠 / 相接的合并(VSCode Range.intersectRanges 非空即合并)
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  const changes = state.changes(merged);
  if (changes.empty) return false;
  const main = state.selection.main;
  const mainSpan = Math.max(
    0,
    merged.findIndex((s) => s.from <= main.from && main.to <= s.to),
  );
  const cursors = merged.map((s) => EditorSelection.cursor(changes.mapPos(s.from, -1)));
  // 其它编辑类(不是 delete.backward / forward / selection):撤销前后都断开(codemirror-undo-stops)
  view.dispatch(state.update({ changes, selection: EditorSelection.create(cursors, mainSpan), scrollIntoView: true, userEvent: 'delete.line' }));
  return true;
}

/** ⌘⌫(VSCode deleteAllLeft._getRangesToDelete)。 */
export const deleteAllLeft: Command = (view) =>
  deleteAllToBoundary(view, (state, r) => {
    const line = state.doc.lineAt(r.from);
    if (!r.empty) return { from: line.from, to: r.to };
    if (r.from === line.from) return { from: Math.max(0, line.from - 1), to: r.from };
    return { from: line.from, to: r.from };
  });

/** ⌘⌦(VSCode deleteAllRight._getRangesToDelete)。 */
export const deleteAllRight: Command = (view) =>
  deleteAllToBoundary(view, (state, r) => {
    if (!r.empty) return { from: r.from, to: r.to };
    const line = state.doc.lineAt(r.from);
    if (r.from === line.to) return { from: r.from, to: Math.min(state.doc.length, line.to + 1) };
    return { from: r.from, to: line.to };
  });

/**
 * 删除行(⇧⌘K;VSCode DeleteLinesAction):各选区所在行(选区止于下一行行首时不含该行)合并相邻 / 重叠的,整行删掉(连同其后换行;
 * 末行连同其前换行),光标留在删除处那一行、**原来的列**(VSCode op.positionColumn,超出行长取行尾)。CodeMirror 的 deleteLine
 * 按视觉位置上下移动:删末行时光标落到上一行行尾。文档为空不动。
 * Ported from microsoft/vscode src/vs/editor/contrib/linesOperations/browser/linesOperations.ts(DeleteLinesAction),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export const deleteLines: Command = (view) => {
  const { state } = view;
  const { doc } = state;
  if (state.readOnly) return false;
  if (doc.length === 0) return true;
  // 主选区排在最前(VSCode getSelections),再按行稳定排序:同一行几个光标合并时取主光标的列
  const { main } = state.selection;
  const ops = [main, ...state.selection.ranges.filter((r) => r !== main)]
    .map((r) => {
      const start = doc.lineAt(r.from).number;
      const endLine = doc.lineAt(r.to);
      return {
        start,
        end: start < endLine.number && r.to === endLine.from ? endLine.number - 1 : endLine.number,
        column: r.head - doc.lineAt(r.head).from,
      };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: (typeof ops)[number][] = [];
  for (const op of ops) {
    const prev = merged[merged.length - 1];
    if (prev && prev.end + 1 >= op.start) prev.end = Math.max(prev.end, op.end);
    else merged.push({ ...op });
  }
  const changes: { from: number; to: number }[] = [];
  const cursors: { line: number; column: number }[] = [];
  let linesDeleted = 0;
  for (const op of merged) {
    let from = doc.line(op.start).from;
    let to = doc.line(op.end).to;
    let cursorLine = op.start;
    if (op.end < doc.lines) to = doc.line(op.end + 1).from;
    else if (op.start > 1) {
      cursorLine = op.start - 1;
      from = doc.line(cursorLine).to;
    }
    changes.push({ from, to });
    cursors.push({ line: cursorLine - linesDeleted, column: op.column });
    linesDeleted += op.end - op.start + 1;
  }
  const changeSet = state.changes(changes);
  const newDoc = changeSet.apply(doc);
  const ranges = cursors.map(({ line, column }) => {
    const target = newDoc.line(Math.min(Math.max(line, 1), newDoc.lines));
    // 沿用原列:新行同一列可能落在 emoji 中间 → 退到它之前(VSCode validatePosition)
    return EditorSelection.cursor(snapOutOfSurrogate(newDoc, target.from + Math.min(column, target.length)));
  });
  view.dispatch({
    changes: changeSet,
    selection: EditorSelection.create(ranges),
    scrollIntoView: true,
    userEvent: 'delete.line',
  });
  return true;
};

/**
 * Markdown 代码块(Crepe 自带 CodeMirror 原版 defaultKeymap 的 ⌥↑ / ⌥↓ / ⇧⌥↑ / ⇧⌥↓ 与 mac ⌘⌫ / ⌘⌦,不经命令注册表)换成上面
 * 这些命令(markdownCodeBlockTheme 挂上;同 replaceBasicSetupCommentKeys)。键同原版;已在首 / 末行时命令返回 false,
 * ⌥↑ / ⌥↓ 仍吞掉按键(preventDefault),否则落到浏览器 mac 原生按段落移动,光标移出代码块(代码编辑器与 VSCode 原地不动)。
 * ⌘⌫ 原版 deleteLineBoundaryBackward 有选区只删选区(选中 world → `hello `),代码编辑器是 deleteAllLeft(→ 空行)。
 */
export const replaceBasicSetupLineKeys: Extension = Prec.high(
  keymap.of([
    { key: 'Alt-ArrowUp', run: moveLinesUp, preventDefault: true },
    { key: 'Alt-ArrowDown', run: moveLinesDown, preventDefault: true },
    { key: 'Shift-Alt-ArrowUp', run: copyLinesUp },
    { key: 'Shift-Alt-ArrowDown', run: copyLinesDown },
    { mac: 'Mod-Backspace', run: deleteAllLeft, preventDefault: true },
    { mac: 'Mod-Delete', run: deleteAllRight, preventDefault: true },
    { key: 'Shift-Mod-k', run: deleteLines, preventDefault: true },
  ]),
);
