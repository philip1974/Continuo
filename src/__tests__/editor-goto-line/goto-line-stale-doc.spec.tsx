// @vitest-environment jsdom
// BDD: editor-goto-line / 转到行开着时文档变短:确认时按此刻的文档夹取(边界审计第 196 轮)
// Quick Open `:` 模式开着时文档被外部重载变短:确认时按此刻的文档夹取行号(与输入时的越界夹取一致),不是关掉面板却原地不动。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(() => new Promise(() => {})),
}));
// jsdom 无布局:虚拟列表渲染全部行(同 quick-open-modal 规范)。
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
import { openGotoLine } from '../../panels/Editor/editor-commands';
import { rangeHighlightOf } from '../../panels/Editor/codemirror-symbol-reveal';

const TAB = '/w/a.ts';
const lines = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1} text`).join('\n');
let view: EditorView | null = null;

function mountEditor(doc: string): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const v = new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.cursor(3) }), parent });
  useEditorStore.getState().openTab(createTab(TAB, doc));
  useEditorStore.getState().registerView(TAB, v, 'editor');
  view = v;
  return v;
}

const cursorLine = (v: EditorView): number => v.state.doc.lineAt(v.state.selection.main.head).number;
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
});

afterEach(() => {
  cleanup();
  if (view) {
    useEditorStore.getState().unregisterView(TAB, view);
    view.dom.remove();
    view.destroy();
    view = null;
  }
});

describe('Quick Open `:` 模式 — 开着时文档变短', () => {
  it('输入 :40 后文档被重载成 5 行 → Enter 落到最后一行(夹取),不是关掉面板却不动', async () => {
    const v = mountEditor(lines(50));
    openGotoLine();
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: ':40' } });
    await waitFor(() => expect(rangeHighlightOf(v)).not.toBeNull());
    act(() => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: lines(5) } }));
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    await waitFor(() => expect(cursorLine(v)).toBe(5));
  });
});
