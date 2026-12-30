// @vitest-environment jsdom
// BDD: editor-indentation / 「将缩进转换为空格 / 制表符」时,落在被转换的行首缩进中间的光标不跳到行首:
// 新旧缩进公共长度内原地不动,超出新缩进长度的停在新缩进末尾。VSCode IndentationToSpacesCommand / IndentationToTabsCommand
// 用 builder.trackSelection 记光标,IntervalTree nodeAcceptEdit 按 commonLength 调整(同 ⌘] / ⌘[ 的
// shift-keeps-position-inside-indentation 规范);此前转换事务按 CodeMirror 默认映射,缩进中间的光标被拉回行首。(边界审计第 318 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { convertIndentation } from '../../plugins/editor-encoding/indentation-actions';
import { setTabIndentation, useIndentationStore } from '../../panels/Editor/editor-indentation';

beforeEach(() => {
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', { value: {}, writable: true, configurable: true });
  captureLmApi();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
  delete (window as { api?: unknown }).api;
});

function mount(path: string, fileName: string, text: string): EditorView {
  useEditorStore.getState().openTab(createTab(path, text));
  render(
    <CodeEditor
      tabId={path}
      value={text}
      fileName={fileName}
      onChange={(v) => useEditorStore.getState().updateContent(path, v)}
    />,
  );
  return useEditorStore.getState().viewRefs.get(path) as EditorView;
}

describe('转换缩进:缩进中间的光标', () => {
  it('转空格:两个 tab 中间的光标留在原列(公共长度内不动),不跳到行首', () => {
    const path = '/w/a.txt';
    const view = mount(path, 'a.txt', 'a\n\t\tx\n');
    act(() => setTabIndentation(path, { tabSize: 4, insertSpaces: false }));
    // 第 2 行第 1 个 tab 之后
    view.dispatch({ selection: EditorSelection.cursor(3) });
    act(() => convertIndentation(true, path));
    expect(view.state.doc.toString()).toBe('a\n        x\n');
    expect(view.state.selection.main.head).toBe(3);
  });

  it('转制表符:8 个空格中间的光标停在新缩进末尾,不跳到行首', () => {
    const path = '/w/b.txt';
    const view = mount(path, 'b.txt', 'a\n        x\n');
    act(() => setTabIndentation(path, { tabSize: 4, insertSpaces: true }));
    // 第 2 行第 6 个空格之后
    view.dispatch({ selection: EditorSelection.cursor(8) });
    act(() => convertIndentation(false, path));
    expect(view.state.doc.toString()).toBe('a\n\t\tx\n');
    expect(view.state.selection.main.head).toBe(4);
  });
});
