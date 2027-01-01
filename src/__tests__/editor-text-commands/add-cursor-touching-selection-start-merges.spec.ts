// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ / ⌥⌘↓ 加光标后的合并按 VSCode cursorCollection.normalize 定(边界审计第 327 轮):
// - 光标落在选区起点:VSCode 两者有一个为空即「后者起点 ≤ 前者终点」就合并,与谁先排无关。`⏎ab` 选中第 2 行的 `a`、另有光标在
//   第 1 行,⌥⌘↓ 后第 1 行光标平移到第 2 行行首,并进选区 → 只剩 [0,0] 与 [1,2];不能多出一个贴在选区起点上的光标(打字会写两遍)。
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
  it('平移到选区起点的光标并进选区', () => {
    const view = viewOf('\nab', [EditorSelection.cursor(0), EditorSelection.range(1, 2)]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [0, 0],
      [1, 2],
    ]);
  });
});
