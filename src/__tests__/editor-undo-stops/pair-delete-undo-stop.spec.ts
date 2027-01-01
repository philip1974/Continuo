// @vitest-environment jsdom
// BDD: editor-undo-stops / 退格成对删除自动补上的括号(`(|)` → ``)总在之前断开撤销:输入 `(` 自动闭合、打 `b`、退格两次
// (先删 `b`,再成对删掉 `()`)→ ⌘Z 先恢复 `()`、光标在括号中间,再 ⌘Z 才恢复 `(b)`。
// VSCode 依据:src/vs/editor/common/cursor/cursorDeleteOperations.ts deleteLeft 走 isAutoClosingPairDelete 时返回
// _runAutoClosingPairDelete 的 `[true, commands]`(shouldPushStackElementBefore 恒为 true),不与前面的退格合成一步。(边界审计第 328 轮)
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { undo } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';

const views: { tabId: string; view: EditorView }[] = [];

function mount(doc: string, cursor: number): EditorView {
  const tabId = `/w/${views.length}.js`;
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
    }),
    parent,
  });
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId: 'editor' });
  useEditorStore.getState().registerView(tabId, view, 'editor');
  views.push({ tabId, view });
  return view;
}

/** 经键表输入一个字符(走 inputHandler:自动闭合),没被处理时按普通输入(userEvent input.type)。 */
function typeChar(v: EditorView, ch: string): void {
  const { from, to } = v.state.selection.main;
  const handled = v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, () => v.state.update({ changes: { from, to, insert: ch } })));
  if (!handled) v.dispatch(v.state.replaceSelection(ch), { userEvent: 'input.type' });
}
const press = (v: EditorView, key: string): boolean => runScopeHandlers(v, new KeyboardEvent('keydown', { key }), 'editor');
const text = (v: EditorView): string => v.state.doc.toString();

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useKeybindingsStore.setState({ overrides: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

afterEach(() => {
  cleanup();
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  document.body.innerHTML = '';
});

describe('成对删除自动补上的括号之前断开撤销(VSCode _runAutoClosingPairDelete)', () => {
  it('`(b|)` 退格两次(删 b、再成对删 `()`):⌘Z 先恢复 `()`,再 ⌘Z 恢复 `(b)`', () => {
    const v = mount('', 0);
    typeChar(v, '(');
    typeChar(v, 'b');
    expect(text(v)).toBe('(b)');
    press(v, 'Backspace');
    expect(text(v)).toBe('()');
    press(v, 'Backspace');
    expect(text(v)).toBe('');
    undo(v);
    expect(text(v)).toBe('()');
    expect(v.state.selection.main.head).toBe(1);
    undo(v);
    expect(text(v)).toBe('(b)');
  });
});
