// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ / ⌥⌘↓ 加光标后的合并按 VSCode cursorCollection.normalize 定(边界审计第 327 轮):
// - VSCode 的 primary 永远是 cursors[0]:主光标在空行、另有光标在上一行行尾时,⌥⌘↓ 加出的光标与主光标重合,留下的是主光标
//  (剩余 0 列),再 ⌥⌘↓ 只加到第 3 行行首,不会冒出第 3 行行尾的光标。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { codeEditorTextCommands, insertCursorBelow } from '../../panels/Editor/codemirror-text-commands';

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
  it('与主光标重合时留下主光标', () => {
    const view = viewOf('abcd\n\nabcd', [EditorSelection.cursor(4), EditorSelection.cursor(5)], 1);
    insertCursorBelow(view);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [4, 4],
      [5, 5],
      [6, 6],
    ]);
  });
});
