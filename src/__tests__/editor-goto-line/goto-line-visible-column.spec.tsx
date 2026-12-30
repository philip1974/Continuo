// @vitest-environment jsdom
// BDD: editor-goto-line / `:行:列` 的列按可视列(tab 展开到 tabSize)换算成字符位置:行 `\t\tfoo`、tabSize 4,`:1:5` →
// 光标在第一个 tab 之后(字符列 2),`:1:9` → 第二个 tab 之后(字符列 3);`:2:5` 在 `  \tb` 上 → tab 之后(字符列 4)。
// 依据:VSCode 1.108+ gotoLineQuickAccess parsePosition「Treat column number as visible column」——
// maxColumn = visibleColumnFromColumn(行, 行最大列, tabSize) + 1,column 夹到 [1, maxColumn] 后经
// CursorColumns.columnFromVisibleColumn(行, column - 1, tabSize) 换成真实列。此前按 UTF-16 字符列跳,带 tab 缩进的行落到别处。(边界审计第 338 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';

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
import { openGotoLine } from '../../panels/Editor/editor-commands';

const TAB = '/w/a.ts';
let view: EditorView | null = null;

function mountEditor(doc: string, extensions: Extension = []): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const v = new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions }), parent });
  useEditorStore.getState().openTab(createTab(TAB, doc));
  useEditorStore.getState().registerView(TAB, v, 'editor');
  view = v;
  return v;
}

const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const position = (v: EditorView): { line: number; column: number } => {
  const head = v.state.selection.main.head;
  const line = v.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
};

async function gotoAndAccept(v: EditorView, query: string): Promise<void> {
  openGotoLine();
  render(<QuickOpenModal />);
  fireEvent.change(input(), { target: { value: query } });
  fireEvent.keyDown(input(), { key: 'Enter' });
  await waitFor(() => expect(useQuickOpenStore.getState().isOpen).toBe(false));
}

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

describe('转到行 / 列:列按可视列', () => {
  it('tab 缩进行上的 `:行:列` 按 tabSize 换算成字符列', async () => {
    const v = mountEditor('\t\tfoo\n  \tb', [EditorState.tabSize.of(4)]);
    await gotoAndAccept(v, ':1:5');
    await waitFor(() => expect(position(v)).toEqual({ line: 1, column: 2 }));
    cleanup();
    await gotoAndAccept(v, ':1:9');
    await waitFor(() => expect(position(v)).toEqual({ line: 1, column: 3 }));
    cleanup();
    await gotoAndAccept(v, ':2:5');
    await waitFor(() => expect(position(v)).toEqual({ line: 2, column: 4 }));
  });
});
