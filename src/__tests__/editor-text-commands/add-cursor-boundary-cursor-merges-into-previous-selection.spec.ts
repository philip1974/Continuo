// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↓ 加光标时,空光标正好落在「前一选区终点 = 后一选区起点」处,按 VSCode 并进前一选区,后一选区
// 若只和相同的选区合并就保留剩余列:
// - 四行 `xx` / `` / `xx` / `x`,另一选区第 1 行 0→2,主选区第 1 行第 2 列 → 第 2 行第 0 列。⌥⌘↓ 两次:第 2 行 0 → 第 3 行 0 的
//   选区(锚点剩余 2 列)第二次又与它自己平移出的同一选区合并,同时第 1 行选区平移出的空光标落在第 2 行第 0 列(上一选区终点 /
//   这一选区起点)。第三次 ⌥⌘↓:该选区锚点带着剩余 2 列落到第 3 行第 2 列 → 新选区 6→7,而不是剩余列被清零落成 4→7。
// - VSCode 依据:src/vs/editor/common/cursor/cursorCollection.ts normalize —— 先按 Range.compareRangesUsingStarts(起点相同按终点)
//   排序,空光标排在同起点的非空选区之前,与前一选区(终点相接、其一为空即合并)合并;后一选区只与 equalsSelection 相同的选区合并,
//   不 setState,leftoverVisibleColumns 保留。(边界审计第 330 轮)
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

describe('空光标在两选区相接处并入前一选区,后一选区剩余列保留', () => {
  it('第三次 ⌥⌘↓ 第 2 行选区的锚点仍带剩余 2 列', () => {
    const view = viewOf('xx\n\nxx\nx', [EditorSelection.range(0, 2), EditorSelection.range(2, 3)], 1);
    insertCursorBelow(view);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [0, 2],
      [2, 3],
      [3, 4],
      [6, 7],
    ]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [0, 2],
      [2, 3],
      [3, 4],
      [6, 7],
      [8, 7],
    ]);
  });
});
