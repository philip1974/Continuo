// @vitest-environment jsdom
// BDD: explorer-double-click-open / 资源管理器双击 b.ts(读盘慢),读盘期间用户在资源管理器单击了已开着的 c.ts(更晚的用户选择;单击预览焦点留在树里)→
// b.ts 只该在后台加入,c.ts 仍是活动编辑器、焦点留在树里(VSCode:被更晚的打开取代的 operation 不再激活 / 聚焦;同 Enter 打开)。(边界审计第 232 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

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

const entries: FileEntry[] = [
  { path: '/work/b.ts', name: 'b.ts', isDirectory: false },
  { path: '/work/c.ts', name: 'c.ts', isDirectory: false },
];

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: p === '/work' ? entries : [] })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () => Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';

const st = () => useEditorStore.getState();
const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement;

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
  useExplorerStore.setState({ expandedPaths: new Set() });
});
afterEach(() => cleanup());

describe('资源管理器 · 双击打开读盘期间被更晚的单击超越', () => {
  it('b.ts 后台加入;c.ts 仍活动,焦点留在树里、不聚焦任何编辑器', async () => {
    const focusB = vi.fn();
    const focusC = vi.fn();
    const offB = registerEditorFocus('/work/b.ts', focusB, 'editor');
    const offC = registerEditorFocus('/work/c.ts', focusC, 'editor');
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/b.ts')).not.toBeNull());
    const b = row(r.container, '/work/b.ts');
    act(() => {
      b.focus();
      fireEvent.click(b, { detail: 1 });
      fireEvent.click(b, { detail: 2 });
    });
    await waitFor(() => expect(m.reads).toHaveLength(1));
    // 用户在资源管理器单击已开着的 c.ts(预览方式;焦点留在树里)
    const c = row(r.container, '/work/c.ts');
    act(() => c.focus());
    await openFileByPath('/work/c.ts', editorFileDeps, { preview: true });
    expect(st().activeTabId).toBe('/work/c.ts');
    m.reads[0]!.release();
    await act(async () => {
      await new Promise((res) => setTimeout(res, 50));
    });
    for (const read of m.reads.slice(1)) read.release();
    await act(async () => {
      await new Promise((res) => setTimeout(res, 150));
    });
    offB();
    offC();
    expect(st().activeTabId).toBe('/work/c.ts');
    expect(focusB).not.toHaveBeenCalled();
    expect(focusC).not.toHaveBeenCalled();
  });
});
