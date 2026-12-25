// @vitest-environment jsdom
// BDD: editor-navigation-history / 转到行 / 转到符号开着时文档变了:原位置按此刻的光标记(边界审计第 197 轮)
// 「转到行」/「转到符号」确认时记进导航历史的「原位置」应是此刻光标所在处:选择器开着时文档在光标之前被插入了几行
//(外部重载 / 另一组编辑同一文档),光标随修改后移,原位置不能还按进入时的偏移去套此刻的文档(后退会落到别的行)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(() => new Promise(() => {})),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '../../plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { openGotoLine, openGotoSymbol } from '../../panels/Editor/editor-commands';
import { __resetMarkdownOutlineForTest } from '../../panels/Editor/markdown-outline-registry';
import { navigationStack, resetNavigationHistory } from '../../panels/Editor/navigation-history';

const views: EditorView[] = [];
function mountEditor(path: string, doc: string, cursor: number): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.cursor(cursor) }), parent });
  useEditorStore.getState().openTab(createTab(path, doc));
  useEditorStore.getState().registerView(path, view, 'editor');
  views.push(view);
  return view;
}
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const settle = async (): Promise<void> => {
  for (let k = 0; k < 4; k++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
};
const cursorLineColumn = (view: EditorView): { line: number; column: number } => {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
};

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
  resetNavigationHistory();
});
afterEach(() => {
  cleanup();
  for (const view of views.splice(0)) {
    view.dom.remove();
    view.destroy();
  }
  __resetMarkdownOutlineForTest();
});

describe('选择器开着时文档在光标之前变了:确认时记下的原位置', () => {
  it('转到行:原位置 = 此刻光标所在的行列,不是进入时的偏移套在新文档上', async () => {
    const doc = Array.from({ length: 30 }, (_, i) => `line ${i + 1} text`).join('\n');
    const view = mountEditor('/w/a.ts', doc, doc.indexOf('line 6 text'));
    openGotoLine();
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: ':20' } });
    await settle();
    act(() => view.dispatch({ changes: { from: 0, insert: 'n1\nn2\n' } }));
    const before = cursorLineColumn(view);
    expect(before).toEqual({ line: 8, column: 1 });
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(cursorLineColumn(view).line).toBe(20));
    const origin = navigationStack().entries[0]?.selection;
    expect({ line: origin?.line, column: origin?.column }).toEqual(before);
  });

  it('转到符号:原位置 = 此刻光标所在的行列', async () => {
    const doc = ['# Intro', 'text', '## Setup', 'a', 'b', '# Usage', 'body 0', 'body 1'].join('\n');
    const view = mountEditor('/w/n.md', doc, doc.indexOf('body 0'));
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(screen.queryAllByRole('option').length).toBe(3));
    act(() => view.dispatch({ changes: { from: doc.indexOf('text'), insert: 'more\nmore\n' } }));
    const before = cursorLineColumn(view);
    expect(before).toEqual({ line: 9, column: 1 });
    act(() => useQuickOpenStore.setState({ selectedIndex: 0 }));
    await settle();
    fireEvent.keyDown(input(), { key: 'Enter' });
    // 确认是 close → 下一帧 → 按需加载定位模块:等到跳转真的发生(固定等待在高负载下不够)
    await waitFor(() => expect(cursorLineColumn(view).line).toBe(1));
    const origin = navigationStack().entries[0]?.selection;
    expect({ line: origin?.line, column: origin?.column }).toEqual(before);
  });
});
