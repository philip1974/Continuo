// @vitest-environment jsdom
// BDD: markdown-outline / 转到符号开着时文档变短:确认时夹到末行(边界审计第 197 轮)
// 「转到符号」开着时文档被外部重载变短,选中的标题行已超出文档:Enter 不能关掉面板却原地不动且无提示
//(同「转到行」goto-line-stale-doc;VSCode 由模型把过时的范围收进文档 → 落在文档末行)。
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
import { openGotoSymbol } from '../../panels/Editor/editor-commands';
import { __resetMarkdownOutlineForTest } from '../../panels/Editor/markdown-outline-registry';
import { resetNavigationHistory } from '../../panels/Editor/navigation-history';

const DOC = ['# Intro', 'text', '## Setup', 'a', 'b', '# Usage', 'body 0', 'body 1'].join('\n');
let view: EditorView;
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const settle = async (): Promise<void> => {
  for (let k = 0; k < 4; k++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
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
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  view = new EditorView({ state: EditorState.create({ doc: DOC, selection: EditorSelection.cursor(0) }), parent });
  useEditorStore.getState().openTab(createTab('/w/n.md', DOC));
  useEditorStore.getState().registerView('/w/n.md', view, 'editor');
});
afterEach(() => {
  cleanup();
  view.dom.remove();
  view.destroy();
  __resetMarkdownOutlineForTest();
});

describe('转到符号开着时文档变短', () => {
  it('选中的标题行已超出文档 → Enter 落在文档末行,不是原地不动', async () => {
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(screen.queryAllByRole('option').length).toBe(3));
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'x\ny\nz' } }));
    act(() => useQuickOpenStore.setState({ selectedIndex: 2 }));
    await settle();
    fireEvent.keyDown(input(), { key: 'Enter' });
    await settle();
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3);
  });
});
