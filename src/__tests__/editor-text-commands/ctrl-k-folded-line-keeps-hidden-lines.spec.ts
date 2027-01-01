// @vitest-environment jsdom
// BDD: editor-text-commands / mac ⌃K(VSCode deleteAllRight,mac 主键 WinCtrl+K、次键 ⌘⌦)按逻辑行删到行尾:在已折叠区域的首行上按 ⌃K
// 只删首行光标后的文字,折叠里藏着的行与其后可见的 `}` 不动(同 ⌘⌦)。此前用 CodeMirror Emacs 键表 deleteToLineEnd(按 lineBlockAt,
// 折叠把几行并成一个块),`fun|ction a() {…}` 按 ⌃K 把折叠体连同 `}` 一起删掉、只剩 `fun`。
// 依据:microsoft/vscode src/vs/editor/contrib/linesOperations/browser/linesOperations.ts DeleteAllRightAction._getRangesToDelete
// (空光标删到 model.getLineMaxColumn(该行),行尾时删换行;不看折叠)。(边界审计第 307 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, keymap } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldEffect, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';

const DOC = 'function a() {\n  x();\n  y();\n}\nz();';
const views: EditorView[] = [];

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mountFolded(cursor: number): EditorView {
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({
    state: EditorState.create({
      doc: DOC,
      selection: EditorSelection.cursor(cursor),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
    }),
    parent,
  });
  views.push(view);
  forceParsing(view, view.state.doc.length, 5000);
  // 折叠函数体(同折叠栏 / ⌥⌘[:首行行尾到 `}` 之前)
  view.dispatch({ effects: foldEffect.of({ from: DOC.indexOf('\n'), to: DOC.indexOf('}') }) });
  return view;
}

/** 键表里 mac ⌃K 的绑定(jsdom 不是 mac,按键事件匹配不到 mac 专用绑定,直接取绑定执行)。 */
function ctrlK(view: EditorView): boolean {
  const binding = view.state.facet(keymap).flat().find((b) => b.mac === 'Ctrl-k');
  expect(binding?.run).toBeTypeOf('function');
  return binding!.run!(view);
}

describe('⌃K 在折叠首行上按逻辑行删到行尾', () => {
  it('fun|ction a() {…} 按 ⌃K → 只删首行剩余文字,折叠体与 `}` 保留', () => {
    const view = mountFolded(3);
    ctrlK(view);
    expect(view.state.doc.toString()).toBe('fun\n  x();\n  y();\n}\nz();');
    expect(view.state.selection.main.head).toBe(3);
  });
});
