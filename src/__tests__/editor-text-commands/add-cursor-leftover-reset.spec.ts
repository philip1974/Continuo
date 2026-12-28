// @vitest-environment jsdom
// BDD: editor-text-commands / 在上方 / 下方添加光标(⌥⌘↑ / ⌥⌘↓)记住的剩余可见列只延续到下一次纵向移动:⌘U(光标撤销)恢复的选区、
// ⌘D 扩词后原样保留的空光标不再带着它。`abcdef⏎⏎abcdef` 光标在首行行尾 ⌥⌘↓ 后,点别处再 ⌘U 回到两个光标(或 ⌘D 把首行光标扩成
// 单词),再 ⌥⌘↓:空行上的光标落到第 3 行行首(列 0),不是第 3 行行尾。VSCode 依据:cursorUndo.ts CursorUndoRedoController._applyState
// 与 multicursor.ts _applySessionResult / _expandEmptyToWord 都经 editor.setSelections → CursorState.fromModelSelections,
// 新光标状态的 leftoverVisibleColumns 为 0;MoveOperations.vertical 按 0 剩余列从空行算列 → 第 3 行第 1 列。(边界审计第 296 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeEditorTextCommands, insertCursorBelow } from '../../panels/Editor/codemirror-text-commands';
import { cursorUndo, withoutGoalColumns } from '../../panels/Editor/codemirror-cursor-undo';
import { selectNextOccurrenceSliced } from '../../panels/Editor/codemirror-occurrence-commands';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function viewOf(doc: string, cursor: number): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorTextCommands()],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const ranges = (v: EditorView): [number, number][] => v.state.selection.ranges.map((r) => [r.anchor, r.head]);

describe('加光标的剩余列不跨过 ⌘U / ⌘D', () => {
  it('⌘U 恢复两个光标后再 ⌥⌘↓:空行上的光标落到下一行行首', () => {
    const view = viewOf('abcdef\n\nabcdef', 6);
    insertCursorBelow(view);
    expect(ranges(view)).toEqual([
      [6, 6],
      [7, 7],
    ]);
    view.dispatch({ selection: EditorSelection.cursor(3), userEvent: 'select.pointer' });
    cursorUndo(view);
    expect(ranges(view)).toEqual([
      [6, 6],
      [7, 7],
    ]);
    insertCursorBelow(view);
    expect(ranges(view)).toEqual([
      [6, 6],
      [7, 7],
      [8, 8],
    ]);
  });

  it('⌘D 把首行光标扩成单词(空行光标原样保留)后再 ⌥⌘↓:空行上的光标落到下一行行首', () => {
    const view = viewOf('abcdef\n\nabcdef', 6);
    insertCursorBelow(view);
    selectNextOccurrenceSliced(view);
    expect(ranges(view)).toEqual([
      [0, 6],
      [7, 7],
    ]);
    insertCursorBelow(view);
    expect(ranges(view)).toEqual([
      [0, 6],
      [7, 7],
      [8, 8],
    ]);
  });

  it('去掉目标列时光标的 assoc 照留(自动换行折行点上光标归哪一视觉行不变;边界审计第 297 轮)', () => {
    const sel = EditorSelection.create([EditorSelection.cursor(3, -1, undefined, 40), EditorSelection.cursor(5, 1)], 1);
    const out = withoutGoalColumns(sel);
    expect(out.ranges.map((r) => [r.head, r.assoc, r.goalColumn])).toEqual([
      [3, -1, undefined],
      [5, 1, undefined],
    ]);
    expect(out.mainIndex).toBe(1);
    expect(out).not.toBe(sel);
  });
});
