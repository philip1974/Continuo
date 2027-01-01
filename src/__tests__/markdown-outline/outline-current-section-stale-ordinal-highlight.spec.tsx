// @vitest-environment jsdom
// BDD: markdown-outline / 大纲当前节高亮:文档在光标之前多出标题重解析后,新大纲先按上一版的当前节序号渲染(a0d69fae6 起高亮照用旧序号),
// 光标所在节之前的另一节(序号相同的那节)被标成当前节,直到下一轮 effect 重算序号才回到光标所在节 —— 当前节加粗跳到别的节闪一下。
// 当前节应始终是光标所在的节(VSCode 按新模型与当前光标算 activeElement)(边界审计第 222 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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

describe('重解析时当前节高亮不落到别的节', () => {
  it('光标之前多出一个标题:重解析过程中 data-current 只出现在光标所在的 B 上', async () => {
    const path = '/w/notes.md';
    const doc = '# A\n## A1\n# B\ntext';
    const v = mountEditor(path, doc, 4); // 光标在 B 节
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('B'));
    const currents = new Set<string>();
    const tree = screen.getByRole('tree');
    const mo = new MutationObserver(() => {
      for (const el of tree.querySelectorAll('[data-current]')) currents.add(el.getAttribute('aria-label') ?? '');
    });
    mo.observe(tree, { subtree: true, attributes: true, childList: true });
    act(() => {
      v.dispatch({ changes: { from: 0, insert: '# Z\n' } }); // 光标随之后移,仍在 B 节
      useEditorStore.getState().updateContent(path, `# Z\n${doc}`);
    });
    await waitFor(() => expect(labels()).toContain('Z'));
    await waitFor(() => expect(item('B').hasAttribute('data-current')).toBe(true));
    mo.disconnect();
    expect([...currents]).toEqual(['B']);
  });
});
