// @vitest-environment jsdom
// BDD: editor-text-commands / 普通 ↑ 记下目标列后打字再 ⌘Z,⌥⌘↑ 加光标不应沿用撤销恢复回来的目标列:
// - 四行 `a×20` / `a×20` / `ab` / `a×20`,光标从第 4 行第 15 列按 ↑ 到第 3 行行尾(列 2,目标列 15);打一个字再 ⌘Z,光标回到第 3 行行尾;
//   再 ⌥⌘↑ 应在第 2 行第 2 列加光标(撤销后剩余列为 0),而不是第 2 行第 15 列。
// - 现状:撤销把带目标列(goalColumn)的同一个选区对象恢复回来;它从没加过光标、没有记录,加光标照样按目标列折算剩余列
//  (f25814b6c 只处理了有加光标记录的选区)。
// - VSCode 依据:src/vs/editor/common/cursor/cursor.ts onDidChangeModelContent 撤销时 CursorState.fromModelSelections(e.resultingSelection)
//   重设光标,leftoverVisibleColumns 为 0;CursorMoveCommands.addCursorUp 从 0 剩余列平移。(边界审计第 333 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, insertCursorAbove } from '../../panels/Editor/codemirror-text-commands';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('撤销恢复的目标列不带进加光标', () => {
  it('↑ 到短行 → 打字 → ⌘Z → ⌥⌘↑ 在第 2 行第 2 列加光标', () => {
    const long = 'a'.repeat(20);
    const doc = `${long}\n${long}\nab\n${long}`;
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands()] }),
    });
    views.push(view);
    const line2 = view.state.doc.line(2);
    const short = view.state.doc.line(3);
    // 模拟从第 4 行第 15 列按 ↑ 到短行:光标停在行尾(列 2),goalColumn = 15 列
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(short.from + 2, 0, undefined, 15 * view.defaultCharacterWidth)]),
    });
    view.dispatch(view.state.replaceSelection('x'), { userEvent: 'input.type' });
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }), 'editor');
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.state.selection.main.head).toBe(short.from + 2);
    insertCursorAbove(view);
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual([line2.from + 2, short.from + 2]);
  });
});
