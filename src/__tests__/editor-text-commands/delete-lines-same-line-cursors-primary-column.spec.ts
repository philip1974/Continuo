// @vitest-environment jsdom
// BDD: editor-text-commands / 删除行(⇧⌘K):同一行上有几个光标时,删除后的光标落在**主光标**原来的列(`a|bcd|ef⏎uvwxyz`,主光标在
// 第 5 列 → `uvwxy|z`)。此前取最左边那个光标的列(→ `u|vwxyz`)。
// 依据:microsoft/vscode src/vs/editor/contrib/linesOperations/browser/linesOperations.ts DeleteLinesAction._getLinesToRemove ——
// 操作来自 editor.getSelections()(主选区在先),按 startLineNumber / endLineNumber 稳定排序,合并时保留第一个操作的 positionColumn。(边界审计第 307 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, deleteLines } from '@/panels/Editor/codemirror-text-commands';

const views: EditorView[] = [];

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string, cursors: readonly number[], mainIndex: number): EditorView {
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(
        cursors.map((p) => EditorSelection.cursor(p)),
        mainIndex,
      ),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), EditorState.allowMultipleSelections.of(true)],
    }),
    parent,
  });
  views.push(view);
  return view;
}

describe('删除行:同一行几个光标取主光标的列', () => {
  it('主光标在右边(第 5 列)、副光标在左边(第 1 列)→ 删除后光标在第 5 列', () => {
    const view = mount('abcdef\nuvwxyz', [1, 5], 1);
    deleteLines(view);
    expect(view.state.doc.toString()).toBe('uvwxyz');
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual([5]);
  });

  it('主光标在左边 → 照旧取它的列', () => {
    const view = mount('abcdef\nuvwxyz', [1, 5], 0);
    deleteLines(view);
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual([1]);
  });
});
