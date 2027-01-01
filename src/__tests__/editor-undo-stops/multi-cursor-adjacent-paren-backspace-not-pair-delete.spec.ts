// @vitest-environment jsdom
// BDD: editor-undo-stops / 多光标退格各删一个字符、恰好删掉相邻的 `(` 与 `)` 不算成对删除,与前面的退格合成一步撤销:
// - `(a)b`,光标在 `a` 后与 `b` 后。退格(删 `a`、`b`)→ `()`,光标在 `(` 后与 `)` 后;再退格(各删光标前一个字符)→ 空。
//   ⌘Z 一次恢复 `(a)b`(两次退格同属向左删,中间不断开),不会只恢复到 `()`。
// - VSCode 依据:src/vs/editor/common/cursor/cursorDeleteOperations.ts isAutoClosingPairDelete 要求每个光标都夹在一对之间,
//   `)` 后的光标不满足 → 走普通 deleteLeft,shouldPushStackElementBefore 为假;cursorTypeEditOperations.ts
//   shouldPushStackElementBetween(DeletingLeft, DeletingLeft) 为假,两次退格合成一步。(边界审计第 330 轮)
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

describe('多光标普通退格删掉相邻的 `(` `)` 不按成对删除断开撤销', () => {
  it('`(a|)b|` 退格两次 → ⌘Z 一次恢复 `(a)b`', () => {
    const v = mount('(a)b', [2, 4]);
    press(v, 'Backspace');
    expect(text(v)).toBe('()');
    press(v, 'Backspace');
    expect(text(v)).toBe('');
    undo(v);
    expect(text(v)).toBe('(a)b');
  });
});
