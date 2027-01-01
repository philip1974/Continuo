// @vitest-environment jsdom
// BDD: markdown-outline / 在当前节内编辑(光标所在节不变)重解析后,大纲里当前节的加粗标记一直在,不先去掉再加回(useCurrentOrdinal 把序号
// 与算它的那版大纲绑在一起:大纲一换、effect 重算前的那次提交里当前节为 -1,当前行的加粗 / data-current 被去掉一帧,每次打字重解析都闪一下;
// VSCode 大纲重解析时当前节高亮不闪)(边界审计第 221 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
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

const currentLabel = () => document.querySelector('[role=treeitem][data-current]')?.getAttribute('aria-label');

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

describe('当前节内编辑重解析,当前节标记不闪', () => {
  it('光标在 B 节,在 B 节末尾输入一个字符 → 重解析期间 B 一直是当前节(不出现去掉 data-current 的中间提交)', async () => {
    const path = '/w/notes.md';
    const doc = '# A\ntext\n# B\ntext';
    const v = mountEditor(path, doc, 4);
    render(<OutlineSection />);
    await waitFor(() => expect(currentLabel()).toBe('B'));
    const removed: string[] = [];
    const mo = new MutationObserver((ms) => {
      for (const m of ms) {
        const el = m.target as Element;
        if (m.oldValue !== null) removed.push(el.getAttribute('aria-label') ?? '');
      }
    });
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-current'], attributeOldValue: true });
    act(() => {
      v.dispatch({ changes: { from: v.state.doc.length, insert: 'x' } });
      useEditorStore.getState().updateContent(path, `${doc}x`);
    });
    await act(async () => new Promise((r) => setTimeout(r, 600))); // 重解析防抖与光标跟随都过去
    await new Promise((r) => setTimeout(r, 0)); // 让 MutationObserver 回调跑完
    mo.disconnect();
    expect(currentLabel()).toBe('B');
    expect(removed).toEqual([]);
  });
});
