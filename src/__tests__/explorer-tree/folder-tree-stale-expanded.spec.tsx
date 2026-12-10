// @vitest-environment jsdom
// 恢复的展开状态只在首次加载时套用(VSCode AsyncDataTree.setInput 的 viewState 只用于这一次刷新,之后保存的 getViewState
// 只含实际展开的节点):父目录首次读到、其中已不存在的展开项丢弃 —— 之后外部新建同名文件夹按默认折叠,不自动展开。
// 根读不到时不丢(根回来后照常展开)。BDD: src/__tests__/explorer-tree/README.md「恢复的展开状态」
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({ rootFails: false }));

const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/alpha', name: 'alpha', isDirectory: true },
      { path: '/work/.hidden', name: '.hidden', isDirectory: true },
      { path: '/work/file', name: 'file', isDirectory: false },
    ],
  ],
  ['/work/alpha', [{ path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false }]],
  ['/work/.hidden', []],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) =>
        h.rootFails && p === '/work'
          ? { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' }
          : { ok: true, data: fsTree.get(p) ?? [] },
      ),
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
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({ useEditorFile: () => ({ openFileByPath: async () => ({ ok: true }) }) }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { notify } from '@/notifications/notify';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`);
const expanded = () => [...useExplorerStore.getState().expandedPaths].sort();

beforeEach(() => {
  h.rootFails = false;
  vi.spyOn(notify, 'error').mockImplementation(() => '');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FolderTree · 恢复的展开状态里已不存在的路径', () => {
  it('父目录首次读到后丢弃已不存在 / 已不是文件夹的展开项(含其后代),仍存在的(含隐藏文件夹)与别的根的保留', async () => {
    useExplorerStore.setState({
      expandedPaths: new Set(['/work/alpha', '/work/gone', '/work/gone/deep', '/work/file', '/work/alpha/nope', '/work/.hidden', '/elsewhere/x']),
    });
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/alpha/inner.ts')).not.toBeNull());
    await waitFor(() => expect(expanded()).toEqual(['/elsewhere/x', '/work/.hidden', '/work/alpha']));
  });

  it('挂载后展开状态被整体恢复(同一窗口切回有快照的文件夹,回复晚于树重挂):恢复来的已不存在的展开项同样丢弃', async () => {
    useExplorerStore.setState({ expandedPaths: new Set(['/elsewhere/x']) });
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/alpha')).not.toBeNull());
    act(() => useExplorerStore.getState().restoreExpandedPaths(['/work/alpha', '/work/gone', '/work/gone/deep', '/work/file']));
    await waitFor(() => expect(row(r.container, '/work/alpha/inner.ts')).not.toBeNull());
    await waitFor(() => expect(expanded()).toEqual(['/work/alpha']));
  });

  it('根读不到 → 一个也不丢', async () => {
    h.rootFails = true;
    useExplorerStore.setState({ expandedPaths: new Set(['/work/alpha', '/work/gone']) });
    const r = render(<FolderTree root="/work" />);
    await r.findByRole('alert');
    expect(expanded()).toEqual(['/work/alpha', '/work/gone']);
  });
});
