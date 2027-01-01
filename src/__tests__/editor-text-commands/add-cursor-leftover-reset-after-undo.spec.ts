// @vitest-environment jsdom
// BDD: editor-text-commands / ⌥⌘↓ 没有可见变化时记下的剩余列不应在打字再 ⌘Z 后复活:
// - 两行 `aaaaa` / `bb`,光标在第 1 行末(主)与第 2 行末。⌥⌘↓:主光标落到第 2 行第 2 列(剩余 3 列)并回已有光标,界面无变化。
//   接着打一个字再 ⌘Z,两个光标回到原处;此时 ⌥⌘↑ 应在第 1 行第 2 列加出新光标(剩余列已清零),而不是带着剩余 3 列并回第 1 行末。
// - VSCode 依据:src/vs/editor/common/cursor/cursor.ts onDidChangeModelContent 撤销时 CursorState.fromModelSelections(e.resultingSelection)
//   重设光标,leftoverVisibleColumns 为 0;打字本身也按新位置重设光标。(边界审计第 331 轮)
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

describe('打字再撤销后加光标不沿用之前记下的剩余列', () => {
  it('⌥⌘↓(无变化)→ 打字 → ⌘Z → ⌥⌘↑ 在第 1 行第 2 列加光标', () => {
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({
        doc: 'aaaaa\nbb',
        selection: EditorSelection.create([EditorSelection.cursor(5), EditorSelection.cursor(8)], 0),
        extensions: [codeEditorBasicSetup, codeEditorTextCommands()],
      }),
    });
    views.push(view);
    insertCursorBelow(view);
    view.dispatch(view.state.replaceSelection('x'), { userEvent: 'input.type' });
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
    expect(view.state.doc.toString()).toBe('aaaaa\nbb');
    insertCursorAbove(view);
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual([2, 5, 8]);
  });
});
