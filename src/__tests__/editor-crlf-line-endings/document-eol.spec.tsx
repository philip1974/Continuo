// @vitest-environment jsdom
// 行尾是文档自己记住的属性(VSCode TextModel 的 EOL),不随当前内容有没有换行而变(见同目录 README「行尾是文档属性」)。
// 第二百九十轮 B 组:单行 / 空文件选 CRLF 无效(仍 LF、回车写 LF);CRLF 文件删光换行后状态栏立刻变 LF,之后回车写 LF 与否取决于是否重挂;
// 从 CRLF 文件复制,剪贴板里是 LF(VSCode getPlainTextToCopy 按模型 EOL 拼接)。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection } from '@codemirror/state';
import { runScopeHandlers, type EditorView } from '@codemirror/view';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, getStateAfterRetargetingTab, useEditorStore } from '../../stores/editor.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { documentLineEnding } from '../../panels/Editor/editor-encoding';
import { editorCopyData } from '../../panels/Editor/codemirror-clipboard';
import { changeLineEnding } from '../../plugins/editor-encoding/encoding-actions';

const PATH = '/repo/a.txt';

const tab = () => useEditorStore.getState().tabs.find((t) => t.id === PATH)!;
const eolOf = () => documentLineEnding(tab().content, tab().eol);

function mount(): EditorView {
  const onChange = (v: string) => useEditorStore.getState().updateContent(PATH, v);
  render(<CodeEditor tabId={PATH} value={tab().content} fileName="a.txt" onChange={onChange} />);
  const view = useEditorStore.getState().viewRefs.get(PATH) as EditorView;
  expect(view).toBeTruthy();
  return view;
}

function open(content: string): EditorView {
  useEditorStore.getState().openTab(createTab(PATH, content));
  return mount();
}

/** 在文末输入(回车 = 文档里插入换行,写回按文档行尾拼接)。 */
function typeAtEnd(view: EditorView, text: string): void {
  act(() => {
    const end = view.state.doc.length;
    view.dispatch({ changes: { from: end, insert: text }, selection: { anchor: end + text.length }, userEvent: 'input.type' });
  });
}

function undo(view: EditorView) {
  const isMac = /Mac/.test(navigator.platform);
  const ev = new KeyboardEvent('keydown', { key: 'z', metaKey: isMac, ctrlKey: !isMac });
  expect(runScopeHandlers(view, ev, 'editor')).toBe(true);
}

beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, viewRefs: new Map(), mode: 'source' });
  clearEditorViewStates();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('无换行的文档选 CRLF', () => {
  it('单行 abc 选 CRLF → 行尾 CRLF、tab 变脏;回车输入 d → 写回 abc\\r\\nd;撤销回原样不脏(复现 A)', () => {
    const v = open('abc');
    expect(eolOf()).toBe('LF');
    act(() => changeLineEnding(PATH, 'CRLF'));
    expect(eolOf()).toBe('CRLF');
    expect(tab()).toMatchObject({ content: 'abc', dirty: true });
    typeAtEnd(v, '\nd');
    expect(tab().content).toBe('abc\r\nd');
    act(() => undo(v));
    expect(tab()).toMatchObject({ content: 'abc', dirty: true });
    expect(eolOf()).toBe('CRLF');
    act(() => undo(v));
    expect(eolOf()).toBe('LF');
    expect(tab()).toMatchObject({ content: 'abc', dirty: false });
  });

  it('空文件选 CRLF → 行尾 CRLF;输入 a 回车 b → a\\r\\nb(复现 B)', () => {
    const v = open('');
    act(() => changeLineEnding(PATH, 'CRLF'));
    expect(eolOf()).toBe('CRLF');
    expect(tab().dirty).toBe(true);
    typeAtEnd(v, 'a\nb');
    expect(tab().content).toBe('a\r\nb');
  });

  it('选 CRLF 后保存 → 不脏;再选 LF → 又脏;改回 CRLF → 不脏(与内容比对同口径)', () => {
    open('abc');
    act(() => changeLineEnding(PATH, 'CRLF'));
    act(() => useEditorStore.getState().markSaved(PATH, 'abc'));
    expect(tab().dirty).toBe(false);
    expect(eolOf()).toBe('CRLF');
    act(() => changeLineEnding(PATH, 'LF'));
    expect(tab().dirty).toBe(true);
    act(() => changeLineEnding(PATH, 'CRLF'));
    expect(tab().dirty).toBe(false);
  });

  it('重挂后仍按选定的行尾写回', () => {
    open('abc');
    act(() => changeLineEnding(PATH, 'CRLF'));
    cleanup();
    const v = mount();
    typeAtEnd(v, '\nd');
    expect(tab().content).toBe('abc\r\nd');
  });

  // 第 291 轮 A1:另存为换路径(同一 tab,VSCode 另存为替换原编辑器)保留用户选的行尾
  it('选 CRLF 后另存为 → 新路径的 tab 行尾仍是 CRLF', () => {
    open('abc');
    act(() => changeLineEnding(PATH, 'CRLF'));
    const { tabs } = getStateAfterRetargetingTab(useEditorStore.getState().tabs, PATH, PATH, '/repo/b.txt');
    const moved = tabs.find((t) => t.id === '/repo/b.txt')!;
    expect(documentLineEnding(moved.content, moved.eol)).toBe('CRLF');
  });
});

describe('CRLF 文件删光换行', () => {
  it('⌘A 输入 x → 行尾仍 CRLF;不重挂回车 y → x\\r\\ny(复现 C)', () => {
    const v = open('a\r\nb\r\n');
    act(() => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'x' }, userEvent: 'input.type' }));
    expect(tab().content).toBe('x');
    expect(eolOf()).toBe('CRLF');
    typeAtEnd(v, '\ny');
    expect(tab().content).toBe('x\r\ny');
  });

  it('⌘A 输入 x → 切走再切回(重挂)回车 y → 仍 x\\r\\ny', () => {
    const v = open('a\r\nb\r\n');
    act(() => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'x' }, userEvent: 'input.type' }));
    cleanup();
    const v2 = mount();
    expect(eolOf()).toBe('CRLF');
    typeAtEnd(v2, '\ny');
    expect(tab().content).toBe('x\r\ny');
  });

  it('外部重载成无换行内容 → 行尾回到缺省 LF(VSCode updateModel 按新内容 / 缺省行尾)', () => {
    const v = open('a\r\nb\r\n');
    act(() => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'x' }, userEvent: 'input.type' }));
    act(() => useEditorStore.getState().reloadFromDisk(PATH, 'z', undefined, { discardChanges: true }));
    expect(eolOf()).toBe('LF');
  });
});

describe('复制按文档行尾拼接(VSCode getPlainTextToCopy:EndOfLinePreference.TextDefined)', () => {
  it('CRLF 文件:选中多行复制 → a\\r\\nb\\r\\nc;无选区整行复制 → 行尾带 \\r\\n;多光标各段之间同样', () => {
    const v = open('a\r\nb\r\nc');
    act(() => v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }));
    expect(editorCopyData(v.state).text).toBe('a\r\nb\r\nc');
    act(() => v.dispatch({ selection: { anchor: 0 } }));
    expect(editorCopyData(v.state).text).toBe('a\r\n');
    act(() =>
      v.dispatch({
        selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(2, 3)]),
      }),
    );
    expect(editorCopyData(v.state).text).toBe('a\r\nb');
  });

  it('LF 文件不变;更改行尾序列后复制按新行尾', () => {
    const v = open('a\nb');
    act(() => v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }));
    expect(editorCopyData(v.state).text).toBe('a\nb');
    act(() => changeLineEnding(PATH, 'CRLF'));
    expect(editorCopyData(v.state).text).toBe('a\r\nb');
  });
});
