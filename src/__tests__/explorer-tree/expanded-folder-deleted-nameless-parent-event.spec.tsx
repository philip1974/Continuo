// @vitest-environment jsdom
// BDD: explorer-tree / 展开中的文件夹被外部删除、父目录事件不带文件名:展开状态同样作废(边界审计第 210 轮)
// 展开中的文件夹被外部删除,而父目录的变更事件没带文件名(同一 tick 变更项过多 / 平台不给文件名):
// 父目录重读确认它已不在后,应与带文件名时一样把它(连同后代)移出展开集合;之后外部新建的同名文件夹按默认折叠。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  cbs: new Set<(p: string, files?: readonly string[], changeOnly?: boolean) => void>(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cbs.add(cb);
        return () => {
          h.cbs.delete(cb);
        };
      }),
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
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`);
const emit = (dir: string, files?: readonly string[]) =>
  act(() => {
    for (const cb of [...h.cbs]) cb(dir, files);
  });

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['x.txt', 's']],
    ['/work/d1/s', ['z.txt']],
  ]);
  h.folders = new Set(['/work/d1', '/work/d1/s']);
  h.cbs.clear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set(['/work/d1', '/work/d1/s']) });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

function deleteD1(): void {
  h.dirs.set('/work', ['a.txt']);
  h.dirs.delete('/work/d1');
  h.dirs.delete('/work/d1/s');
  h.folders.clear();
}
function recreateD1(): void {
  h.dirs.set('/work', ['a.txt', 'd1']);
  h.dirs.set('/work/d1', ['fresh.txt']);
  h.folders.add('/work/d1');
}

describe('展开中的文件夹被外部删除,父目录事件不带文件名', () => {
  it('父目录重读后该文件夹及其后代移出展开集合', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
    deleteD1();
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1')).toBeNull());
    await waitFor(() => expect([...useExplorerStore.getState().expandedPaths]).toEqual([]));
  });

  it('之后外部新建的同名文件夹按默认折叠,不显示成「展开但没有子项」', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());
    deleteD1();
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1')).toBeNull());
    recreateD1();
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(row(r.container, '/work/d1')!.getAttribute('aria-expanded')).toBe('false'));
    expect(row(r.container, '/work/d1/fresh.txt')).toBeNull();
  });
});
