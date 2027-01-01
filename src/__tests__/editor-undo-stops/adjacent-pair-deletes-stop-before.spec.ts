// @vitest-environment jsdom
// BDD: editor-undo-stops / 两个光标同时成对删除紧挨着的两对自动补上的括号(`(|)(|)` → ``)也总在之前断开撤销:
// - 空文档输入 `(`(自动补成 `()`)、光标移到 `)` 后再输入 `(` → `()()`;两个光标分别放进两对括号中间各打 `x` → `(x)(x)`;
//   退格(删两个 `x`)→ `()()`,再退格(两处成对删除)→ 空。⌘Z 先恢复 `()()`、光标在两对括号中间,不会一步跳回 `(x)(x)`。
// - VSCode 依据:src/vs/editor/common/cursor/cursorDeleteOperations.ts deleteLeft 走 isAutoClosingPairDelete 时返回
//   _runAutoClosingPairDelete 的 `[true, commands]`(shouldPushStackElementBefore 恒为 true),与光标个数、两对是否相邻无关。
//   (边界审计第 330 轮)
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

function mount(doc: string, cursors: number[]): EditorView {
  const tabId = `/w/${views.length}.js`;
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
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

describe('相邻两处成对删除也在之前断开撤销', () => {
  it('`(|)(|)` 成对删除 → ⌘Z 先恢复 `()()`', () => {
    const v = mount('', [0]);
    typeChar(v, '(');
    v.dispatch({ selection: EditorSelection.cursor(2), userEvent: 'select' });
    typeChar(v, '(');
    expect(text(v)).toBe('()()');
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]), userEvent: 'select' });
    v.dispatch(v.state.replaceSelection('x'), { userEvent: 'input.type' });
    expect(text(v)).toBe('(x)(x)');
    press(v, 'Backspace');
    expect(text(v)).toBe('()()');
    press(v, 'Backspace');
    expect(text(v)).toBe('');
    undo(v);
    expect(text(v)).toBe('()()');
    expect(v.state.selection.ranges.map((r) => r.head)).toEqual([1, 3]);
  });
});
