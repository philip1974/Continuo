// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ / ⌥⌘↓ 加光标后的合并按 VSCode cursorCollection.normalize 定(边界审计第 327 轮):
// - 并进相邻选区的光标不算别的选区的成员:`aaaa⏎⏎aaaa⏎aa` 选中第 1 行行尾 → 第 2 行行首,⌥⌘↑ 再 ⌥⌘↓,第 2 行行首 → 第 3 行行首
//   这个新选区原样保留(锚点剩余 4 列),贴在它起点上的新光标是并进前一个选区的;再 ⌥⌘↓ 锚点按剩余列落到第 3 行行尾 → [10,11]。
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

describe('加光标后的合并顺序', () => {
  it('并进前一个选区的光标不清掉后一个选区的剩余列', () => {
    const view = viewOf('aaaa\n\naaaa\naa', [EditorSelection.range(4, 5)]);
    insertCursorAbove(view);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [4, 0],
      [4, 5],
      [5, 6],
    ]);
    insertCursorBelow(view);
    expect(spans(view)).toContainEqual([10, 11]);
  });
});
