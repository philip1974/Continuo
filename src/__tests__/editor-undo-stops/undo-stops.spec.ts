// @vitest-environment jsdom
// BDD: editor-undo-stops —— 撤销断点按编辑类型(VSCode):输入 ↔ 向左删 ↔ 向右删之间、跨行删除之前断开;行命令等其它编辑各自一步;
// 同类连续编辑照旧合并。真实 EditorView(codeEditorBasicSetup),行命令经命令注册表。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { deleteCharBackward, deleteCharForward, undo } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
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

/** 按键输入(同 CodeMirror 处理 beforeinput:userEvent input.type),逐字一个事务。 */
function type(v: EditorView, s: string): void {
  for (const ch of s) {
    const at = v.state.selection.main.head;
    v.dispatch({ changes: { from: at, insert: ch }, selection: EditorSelection.cursor(at + ch.length), userEvent: 'input.type' });
  }
}
const backspace = (v: EditorView): boolean => deleteCharBackward(v);
const del = (v: EditorView): boolean => deleteCharForward(v);
const text = (v: EditorView): string => v.state.doc.toString();
const run = (id: string): Promise<void> => coApp.commands.execute(id);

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

describe('输入与删除之间断开撤销(VSCode shouldPushStackElementBetween / deleteLeft)', () => {
  it('打 abc 马上退格:⌘Z 先恢复成 abc,再 ⌘Z 才撤掉 abc', () => {
    const v = mount('', 0);
    type(v, 'abc');
    backspace(v);
    expect(text(v)).toBe('ab');
    undo(v);
    expect(text(v)).toBe('abc');
    undo(v);
    expect(text(v)).toBe('');
  });

  it('退格后接着打字:⌘Z 只撤打的字', () => {
    const v = mount('abc', 3);
    backspace(v);
    type(v, 'xy');
    undo(v);
    expect(text(v)).toBe('ab');
    undo(v);
    expect(text(v)).toBe('abc');
  });

  it('向左删与向右删之间断开;连续向左删合成一步', () => {
    const v = mount('abcdef', 3);
    backspace(v);
    backspace(v);
    del(v);
    expect(text(v)).toBe('aef');
    undo(v);
    expect(text(v)).toBe('adef');
    undo(v);
    expect(text(v)).toBe('abcdef');
  });

  it('退格删掉换行(跨行)之前断开', () => {
    const v = mount('ab\ncd', 4);
    backspace(v);
    backspace(v);
    expect(text(v)).toBe('abd');
    undo(v);
    expect(text(v)).toBe('ab\nd');
    undo(v);
    expect(text(v)).toBe('ab\ncd');
  });

  it('连续打字照旧合成一步', () => {
    const v = mount('', 0);
    type(v, 'abc');
    undo(v);
    expect(text(v)).toBe('');
  });
});

describe('行命令各自一步(VSCode 行命令前后 pushUndoStop)', () => {
  it('打 X 马上 ⇧⌘K:⌘Z 只把行恢复回来(含 X),再 ⌘Z 才撤 X', async () => {
    const v = mount('one\ntwo', 0);
    type(v, 'X');
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('two');
    undo(v);
    expect(text(v)).toBe('Xone\ntwo');
    undo(v);
    expect(text(v)).toBe('one\ntwo');
  });

  it('连按两次 ⇧⌘K:⌘Z 一次只恢复一行', async () => {
    const v = mount('a\nb\nc', 0);
    await run('editor.action.deleteLines');
    await run('editor.action.deleteLines');
    expect(text(v)).toBe('c');
    undo(v);
    expect(text(v)).toBe('b\nc');
  });

  it('⌘Enter 后马上打字:⌘Z 只撤打的字,再 ⌘Z 撤插入的行', async () => {
    const v = mount('a', 0);
    await run('editor.action.insertLineAfter');
    type(v, 'x');
    expect(text(v)).toBe('a\nx');
    undo(v);
    expect(text(v)).toBe('a\n');
    undo(v);
    expect(text(v)).toBe('a');
  });

  it('打字后马上切换块注释(⇧⌥A,事务不带 userEvent):⌘Z 只撤注释', async () => {
    const v = mount('', 0);
    type(v, 'ab');
    await run('editor.action.blockComment');
    expect(text(v)).toBe('ab/*  */');
    undo(v);
    expect(text(v)).toBe('ab');
  });
});
