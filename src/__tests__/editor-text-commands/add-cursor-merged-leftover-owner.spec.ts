// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↑ / ⌥⌘↓ 加出的光标与已有光标重合时，合并后留下的剩余可见列按 VSCode 定:
// - 位置相同:保留光标数组里下标较小的那个(VSCode addCursorUp / addCursorDown 按「原光标、它平移出的新光标」逐个交错排列,
//   cursorCollection.normalize 合并时 winner 取下标较小者,选区相同不 setState → 留着 winner 的 leftoverVisibleColumns)。
//   `abcd⏎⏎abcd` 光标在首行行尾与空行,⌥⌘↓ 后空行上留下的是首行光标平移来的那个(剩余 4 列),再 ⌥⌘↓ → 第 3 行行尾也加一个光标;
//   此前留下的是原来空行上的光标(剩余 0 列),只加出第 3 行行首,与已有光标重合。
// - 位置不同(并成更大的选区):合并后的光标由 CursorState.fromModelSelection 重建,剩余列为 0。`ab⏎abcdef⏎abcdef` 选中
//   第 2 行行尾 → 第 3 行行尾、另有光标在第 2 行第 1 列,⌥⌘↑ 加出的「第 1 行行尾 → 第 2 行行尾」吞掉那个光标;再 ⌥⌘↓,它的锚点按
//   0 剩余列落到第 2 行第 2 列,与原选区重叠并成「第 1 行行尾 → 第 3 行行尾」;此前带着剩余 4 列落到第 2 行行尾,只和原选区首尾相接。(边界审计第 326 轮)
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

function viewOf(doc: string, ranges: SelectionRange[]): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges, 0),
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorTextCommands()],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const spans = (v: EditorView): [number, number][] => v.state.selection.ranges.map((r) => [r.from, r.to]);

describe('加光标合并后的剩余列归属', () => {
  it('重合的光标留下先排的那个(首行光标平移来的):再 ⌥⌘↓ 回到原列', () => {
    const view = viewOf('abcd\n\nabcd', [EditorSelection.cursor(4), EditorSelection.cursor(5)]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [4, 4],
      [5, 5],
      [6, 6],
    ]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [4, 4],
      [5, 5],
      [6, 6],
      [10, 10],
    ]);
  });

  it('并成更大选区的光标剩余列清零:再 ⌥⌘↓ 锚点落在第 2 行第 2 列、并成一个选区', () => {
    // 主光标是第 2 行的光标(VSCode 结果数组里主光标那一对排最前;边界审计第 327 轮)
    const view = viewOf('ab\nabcdef\nabcdef', [EditorSelection.cursor(4), EditorSelection.range(9, 16)]);
    insertCursorAbove(view);
    expect(spans(view)).toEqual([
      [1, 1],
      [2, 9],
      [9, 16],
    ]);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [1, 1],
      [2, 16],
    ]);
  });
});
