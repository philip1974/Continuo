// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ 加光标时空光标并进选区端点,留下的选区清零剩余列:
// - 三行 `aaaaaaa` / `a` / `aaaaaaa`,主选区第 3 行第 0→5 列,另一空光标在第 3 行第 6 列。⌥⌘↑:选区平移成第 2 行 0→1(光标端剩余
//   4 列),空光标平移到第 2 行第 1 列(剩余 5 列),贴着选区终点并入选区。再 ⌥⌘↑:第 2 行选区平移到第 1 行 0→1(剩余列已清零),
//   不会带着剩余 4 列落成 0→5。
// - VSCode 依据:src/vs/editor/common/cursor/cursorCollection.ts _mergeCursorsIfNecessary —— 被并掉的选区与留下的不完全相同
//  (looserSelection.equalsSelection(winnerSelection) 为假)时,留下的光标 setState(CursorState.fromModelSelection(并集)),
//   leftoverVisibleColumns 归零;并集恰好等于留下的选区也一样。(边界审计第 329 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { codeEditorTextCommands, insertCursorAbove } from '../../panels/Editor/codemirror-text-commands';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function viewOf(doc: string, ranges: SelectionRange[], main = 0): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges, main),
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorTextCommands()],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const spans = (v: EditorView): [number, number][] => v.state.selection.ranges.map((r) => [r.anchor, r.head]);

describe('加光标时并进不同选区,留下的选区剩余列清零', () => {
  it('空光标贴着选区终点并入后,再加光标选区不带旧剩余列', () => {
    const view = viewOf('aaaaaaa\na\naaaaaaa', [EditorSelection.range(10, 15), EditorSelection.cursor(16)], 0);
    insertCursorAbove(view);
    expect(spans(view)).toEqual([
      [8, 9],
      [10, 15],
      [16, 16],
    ]);
    insertCursorAbove(view);
    expect(spans(view)).toEqual([
      [0, 1],
      [8, 9],
      [10, 15],
      [16, 16],
    ]);
  });
});
