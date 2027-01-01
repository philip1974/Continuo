// @vitest-environment jsdom
// BDD: markdown-outline / 大纲「跟随光标」:文档在光标之前多出标题(外部同步 / 另一视图编辑,光标仍在原节)重解析后,不按上一版大纲里的当前节序号
// 去展开新大纲里同序号那一节的上级(VSCode revealActiveElement 按新模型与当前光标找当前节,别的节的折叠不动)(边界审计第 220 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 22, size: 22, key: i })),
    scrollToIndex: () => {},
  }),
}));

import { OutlineSection } from '@/panels/Outline/OutlineView';
import { __resetOutlineStoreForTest, useOutlineStore } from '@/panels/Outline/outline-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { __resetMarkdownOutlineForTest } from '@/panels/Editor/markdown-outline-registry';

const views: EditorView[] = [];

function mountEditor(path: string, doc: string, line: number): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const base = EditorState.create({ doc });
  const v = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(base.doc.line(line).from) }),
    parent,
  });
  useEditorStore.getState().openTab(createTab(path, doc));
  useEditorStore.getState().registerView(path, v, 'editor');
  views.push(v);
  return v;
}

const items = () => screen.queryAllByRole('treeitem');
const labels = () => items().map((i) => i.getAttribute('aria-label'));
const selectedLabel = () => items().find((i) => i.getAttribute('aria-selected') === 'true')?.getAttribute('aria-label');
const item = (label: string) => items().find((i) => i.getAttribute('aria-label') === label)!;

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  __resetOutlineStoreForTest();
  useOutlineStore.setState({ expanded: true });
});

afterEach(() => {
  cleanup();
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
  __resetMarkdownOutlineForTest();
});

describe('跟随光标在重解析后按新大纲找当前节', () => {
  it('光标之前多出一个标题:手动折叠的、与光标无关的节保持折叠', async () => {
    const path = '/w/notes.md';
    const doc = '# A\n## A1\n# B\ntext';
    const v = mountEditor(path, doc, 4); // 光标在 B 节
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('B'));
    fireEvent.click(item('A').querySelector('span')!); // 箭头:折叠 A(光标不在其中)
    expect(labels()).toEqual(['A', 'B']);

    act(() => {
      v.dispatch({ changes: { from: 0, insert: '# Z\n' } }); // 光标随之后移,仍在 B 节
      useEditorStore.getState().updateContent(path, `# Z\n${doc}`);
    });
    await waitFor(() => expect(labels()).toContain('Z'));
    await waitFor(() => expect(selectedLabel()).toBe('B'));
    await act(async () => new Promise((r) => setTimeout(r, 400))); // 光标移动的 150ms 跟随也过去
    expect(selectedLabel()).toBe('B');
    expect(labels()).toEqual(['Z', 'A', 'B']); // A 仍折叠(上一版的当前节序号 2 在新大纲里是 A1,不应展开 A)
  });
});
