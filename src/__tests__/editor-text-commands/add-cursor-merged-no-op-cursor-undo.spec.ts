// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ 加出的光标全部与已有光标重合(选区看上去没变)时不算一次光标变动:`⏎  Foo` 光标在第 2 行第 3 列,
// ⌥⌘↑ 在第 1 行加出光标,再按一次 ⌥⌘↑(新光标都并回已有光标),之后一次 ⌘U 就回到最初的单个光标。
// VSCode 依据:cursorMoveCommands.ts addCursorUp 合并后光标状态(位置 + leftoverVisibleColumns)与原来完全相同,cursor.ts
// _emitStateChangedIfNecessary 因 newState.equals(oldState) 不发 onDidChangeCursorSelection,cursorUndo.ts CursorUndoRedoController
// 不记栈;一次 cursorUndo 即弹出加光标前的状态。(边界审计第 309 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorTextCommands, insertCursorAbove } from '../../panels/Editor/codemirror-text-commands';
import { cursorUndo } from '../../panels/Editor/codemirror-cursor-undo';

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

describe('加光标全部并回已有光标:不记光标撤销栈', () => {
  it('⌥⌘↑ 两次(第二次无可见变化)后一次 ⌘U 回到单个光标', () => {
    const view = viewOf('\n  Foo', 3);
    insertCursorAbove(view);
    expect(ranges(view)).toEqual([
      [0, 0],
      [3, 3],
    ]);
    insertCursorAbove(view);
    expect(ranges(view)).toEqual([
      [0, 0],
      [3, 3],
    ]);
    cursorUndo(view);
    expect(ranges(view)).toEqual([[3, 3]]);
  });
});
