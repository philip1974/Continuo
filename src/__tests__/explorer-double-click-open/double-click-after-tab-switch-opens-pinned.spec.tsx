// @vitest-environment jsdom
// BDD: explorer-double-click-open / 资源管理器双击 b.ts(读盘慢):第一下(预览打开)之后、第二下之前用户在 tab 栏切到了 c.ts,第二下(双击)是最后一次用户选择 →
// b.ts 应常驻打开并成为活动编辑器(VSCode:双击 = 最后的 openEditor(pinned) 胜出;此前被超越的只是第一下的预览打开)。(边界审计第 233 轮)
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
import { createTab, groupPreviewTabIdOf, useEditorStore } from '@/stores/editor.store';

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

describe('资源管理器 · 双击的两下之间用户切了 tab', () => {
  it('第二下(双击)最晚 → b.ts 常驻打开并激活', async () => {
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/b.ts')).not.toBeNull());
    const b = row(r.container, '/work/b.ts');
    act(() => {
      b.focus();
      fireEvent.click(b, { detail: 1 });
    });
    await waitFor(() => expect(m.reads).toHaveLength(1));
    // 用户在 tab 栏点 c.ts
    act(() => st().switchTab('/work/c.ts'));
    act(() => {
      fireEvent.click(b, { detail: 2 });
    });
    m.reads[0]!.release();
    await act(async () => {
      await new Promise((res) => setTimeout(res, 50));
    });
    for (const read of m.reads.slice(1)) read.release();
    await waitFor(() => expect(st().activeTabId).toBe('/work/b.ts'));
    expect(groupPreviewTabIdOf(st(), 'editor')).toBeUndefined();
  });
});
