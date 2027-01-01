// @vitest-environment jsdom
// BDD: editor-goto-line / `:` 查询的数字段按位置取(第 1 段 = 行、第 2 段 = 列,VSCode 1.108+ parsePosition `parts[0]` / `parts[1]`):
// `:0`、`:-0` → 第 1 行(行先从末尾换算再夹到 [1, 行数]);第 1 段不是数字(`:,5`、`:x,5`)→ 只提示、Enter 不跳(不把第 2 段当行号);
// 第 2 段不是数字(`:5:x:7`)→ 第 5 行行首(不把第 3 段当列);负数列从行尾数(`:5:-1` 在 `abcdefgh` 上 → 字符列 8,
// column = maxColumn + column)。此前先滤掉非数字段再取前两个,`:0` 不跳、`:,5` 跳到第 5 行、`:5:x:7` 落在第 7 列、负数列被忽略。(边界审计第 338 轮)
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

const DOC = ['a', 'b', 'c', 'd', 'abcdefgh', 'f'].join('\n');

describe('转到行 / 列:数字段按位置解析', () => {
  it('`:0` / `:-0` → 第 1 行', async () => {
    const v = mountEditor(DOC, [EditorState.tabSize.of(4)]);
    v.dispatch({ selection: { anchor: v.state.doc.line(3).from } });
    await gotoAndAccept(v, ':0');
    await waitFor(() => expect(position(v)).toEqual({ line: 1, column: 1 }));
    v.dispatch({ selection: { anchor: v.state.doc.line(3).from } });
    cleanup();
    await gotoAndAccept(v, ':-0');
    await waitFor(() => expect(position(v)).toEqual({ line: 1, column: 1 }));
  });

  it('第 1 段不是数字 → Enter 不跳', async () => {
    const v = mountEditor(DOC);
    openGotoLine();
    render(<QuickOpenModal />);
    fireEvent.change(input(), { target: { value: ':,5' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 20));
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
    expect(position(v)).toEqual({ line: 1, column: 1 });
  });

  it('第 2 段不是数字 → 行首;负数列从行尾数', async () => {
    const v = mountEditor(DOC);
    await gotoAndAccept(v, ':5:x:7');
    await waitFor(() => expect(position(v).line).toBe(5));
    expect(position(v)).toEqual({ line: 5, column: 1 });
    cleanup();
    await gotoAndAccept(v, ':5:-1');
    await waitFor(() => expect(position(v)).toEqual({ line: 5, column: 8 }));
  });
});
