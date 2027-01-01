// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↓ 加出的光标带着剩余列,打字再 ⌘Z 后这个剩余列不应复活:
// - 三行 `aaaaa` / `bb` / `aaaaa`,光标在第 1 行末。⌥⌘↓ 在第 2 行末加光标(剩余 3 列);打一个字再 ⌘Z,两个光标回到原处;
//   再 ⌥⌘↓ 应在第 3 行第 2 列加光标(剩余列已清零),而不是第 3 行末。
// - 第二个场景:两个光标 ⌥⌘↑ 后再 ⌥⌘↓ 无可见变化(记下的剩余列已清零),打字再 ⌘Z 后 ⌥⌘↓ 应在空行下方加光标。
// - 现状:撤销把带目标列(goalColumn)的同一个选区对象恢复回来,加光标在没有记录时按目标列折算剩余列,剩余列照样复活。
// - VSCode 依据:src/vs/editor/common/cursor/cursor.ts onDidChangeModelContent 撤销时 CursorState.fromModelSelections(e.resultingSelection)
//   重设光标,leftoverVisibleColumns 为 0。(边界审计第 332 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, insertCursorAbove, insertCursorBelow } from '@/panels/Editor/codemirror-text-commands';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function viewOf(doc: string, heads: number[], main: number): EditorView {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement('div')),
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(heads.map((h) => EditorSelection.cursor(h)), main),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands()],
    }),
  });
  views.push(view);
  return view;
}

function typeThenUndo(view: EditorView): void {
  view.dispatch(view.state.replaceSelection('x'), { userEvent: 'input.type' });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
}

const heads = (v: EditorView) => v.state.selection.ranges.map((r) => r.head);

describe('打字再撤销后加光标不按恢复回来的目标列沿用剩余列', () => {
  it('⌥⌘↓ → 打字 → ⌘Z → ⌥⌘↓ 在第 3 行第 2 列加光标', () => {
    const view = viewOf('aaaaa\nbb\naaaaa', [5], 0);
    insertCursorBelow(view);
    expect(heads(view)).toEqual([5, 8]);
    typeThenUndo(view);
    expect(view.state.doc.toString()).toBe('aaaaa\nbb\naaaaa');
    expect(heads(view)).toEqual([5, 8]);
    insertCursorBelow(view);
    expect(heads(view)).toEqual([5, 8, 11]);
  });

  it('⌥⌘↑ → ⌥⌘↓(无变化)→ 打字 → ⌘Z → ⌥⌘↓ 在空行下方加光标', () => {
    const view = viewOf('a\t全aa全 \n\n全a', [0, 11], 0);
    insertCursorAbove(view);
    expect(heads(view)).toEqual([0, 8, 11]);
    insertCursorBelow(view);
    expect(heads(view)).toEqual([0, 8, 11]);
    typeThenUndo(view);
    expect(heads(view)).toEqual([0, 8, 11]);
    insertCursorBelow(view);
    expect(heads(view)).toEqual([0, 8, 9, 11]);
  });
});
