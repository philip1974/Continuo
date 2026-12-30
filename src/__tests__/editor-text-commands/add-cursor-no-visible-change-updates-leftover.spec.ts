// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↓ 没有新增可见光标(新光标全并回已有选区)时,并入后留下的选区剩余列照 VSCode 更新:
// - 三行 `zzzzzz` / `aaaa` / `bb`,主选区锚点第 3 行第 0 列、光标第 2 行第 3 列,另一空光标在第 3 行第 1 列。第一次 ⌥⌘↓:主选区
//   平移成第 3 行 0→2(光标端剩余 1 列),与空光标合并,剩余列清零。第二次 ⌥⌘↓:主选区又平移出同一个 0→2(剩余 1 列),它在
//   VSCode 光标数组里排在已有的 0→2 之前,成为留下者,两者完全相同 → 留下的光标带剩余 1 列(界面无变化)。再 ⌥⌘↑:第 3 行选区
//   的光标端带着剩余 1 列落到第 2 行第 3 列 → 新选区 7→10,而不是 7→9。
// - VSCode 依据:src/vs/editor/common/cursor/cursor.ts setStates 无论结果是否与原状态相同都 setStates + normalize;
//   cursorCollection.ts normalize 合并时下标小的留下,equalsSelection 相同则不 setState,保留它的 leftoverVisibleColumns。
//   (边界审计第 330 轮)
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

describe('加光标没有可见变化时剩余列仍按 VSCode 留下者更新', () => {
  it('⌥⌘↓ 两次后 ⌥⌘↑,第 3 行选区光标端带剩余 1 列', () => {
    const view = viewOf('zzzzzz\naaaa\nbb', [EditorSelection.range(12, 10), EditorSelection.cursor(13)], 0);
    insertCursorBelow(view);
    insertCursorBelow(view);
    expect(spans(view)).toEqual([
      [12, 10],
      [12, 14],
    ]);
    insertCursorAbove(view);
    expect(spans(view)).toEqual([
      [7, 3],
      [7, 10],
      [12, 10],
      [12, 14],
    ]);
  });
});
