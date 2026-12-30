// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ / ⌥⌘↓ 加光标后合并时谁留下按 VSCode 光标数组的顺序(边界审计第 328 轮):
// - 第 1 行空行、第 2 行空行、第 3 行 `abcd`,光标在第 1 行行首与第 3 行第 2 列(主光标)。⌥⌘↑:主光标平移到第 2 行行首
//  (剩余 2 列),VSCode 光标数组 = [主, 第 2 行新光标, 第 1 行光标]。⌥⌘↓:第 2 行光标(剩余 2 列)回到第 3 行第 2 列与主光标重合,
//   第 1 行光标平移出的第 2 行新光标(剩余 0 列)排在数组更后面,与第 2 行光标合并时留下的是第 2 行光标,剩余 2 列保留。
// - 再 ⌥⌘↓:第 2 行光标带着剩余列落到第 3 行第 2 列(并入主光标),不会在第 3 行行首多出光标。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { codeEditorTextCommands, insertCursorAbove, insertCursorBelow } from '../../panels/Editor/codemirror-text-commands';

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

describe('加光标合并时按光标数组顺序留下', () => {
  it('上一轮平移出的光标排在它的原光标之后,合并时它的剩余列保留', () => {
    const view = viewOf('\n\nabcd\n', [EditorSelection.cursor(0), EditorSelection.cursor(4)], 1);
    insertCursorAbove(view);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [0, 0],
      [1, 1],
      [4, 4],
      [7, 7],
    ]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [0, 0],
      [1, 1],
      [4, 4],
      [7, 7],
    ]);
  });
});
