// @vitest-environment jsdom
// BDD: editor-focus-on-open / Quick Open 回车打开 a.ts,读盘期间用户在资源管理器单击了已开着的 c.ts(更晚的用户选择;单击预览焦点留在树里)→ a.ts 只在后台加入,
// 焦点也不该被抢进 c.ts 的编辑器(VSCode EditorPanes:被更晚的打开取代的 operation 不再聚焦)。此前打开成功后无条件
// focusIntent.focus(),聚焦此刻的活动 tab(c.ts)。(边界审计第 231 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('@/plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(async () => ({ ok: true as const, data: [] })),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () => Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
const m = vi.hoisted(() => ({ reads: [] as { path: string; release: () => void }[] }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: p }) });
        }),
    },
  },
}));

import { QuickOpenModal } from '@/plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '@/plugins/quick-open/store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';

const st = () => useEditorStore.getState();

beforeEach(() => {
  m.reads.length = 0;
  const x = createTab('/work/x.ts', 'x');
  const c = createTab('/work/c.ts', 'c');
  useEditorStore.setState({
    tabs: [x, c],
    activeTabId: x.id,
    groups: [{ id: 'editor', tabIds: [x.id, c.id], activeTabId: x.id }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  useWorkspaceStore.setState({ root: '/work', recentRoots: [] });
  useQuickOpenStore.setState({
    isOpen: true,
    query: 'a.ts',
    selectedIndex: 0,
    results: [{ name: 'a.ts', relPath: 'a.ts', relPathLower: 'a.ts', absPath: '/work/a.ts' }],
    resultsRoot: '/work',
    loading: false,
    scanFailed: false,
  });
});
afterEach(() => cleanup());

describe('Quick Open 打开读盘期间被更晚的单击预览超越', () => {
  it('a.ts 后台加入;焦点留在资源管理器,不聚焦 c.ts 的编辑器', async () => {
    const focusC = vi.fn();
    const off = registerEditorFocus('/work/c.ts', focusC, 'editor');
    const tree = document.createElement('div');
    tree.tabIndex = 0;
    document.body.appendChild(tree);
    const { getByRole } = render(<QuickOpenModal />);
    fireEvent.keyDown(getByRole('combobox'), { key: 'Enter' });
    await waitFor(() => expect(m.reads).toHaveLength(1));
    // 用户在资源管理器单击 c.ts(预览方式;焦点留在树里)
    tree.focus();
    await openFileByPath('/work/c.ts', editorFileDeps, { preview: true });
    expect(st().activeTabId).toBe('/work/c.ts');
    m.reads[0]!.release();
    await waitFor(() => expect(st().tabs.map((t) => t.id)).toContain('/work/a.ts'));
    await new Promise((r) => setTimeout(r, 100));
    off();
    expect(st().activeTabId).toBe('/work/c.ts');
    expect(focusC).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tree);
  });
});
