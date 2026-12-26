// @vitest-environment jsdom
// BDD: explorer-tree / 「刷新」读取在途时同目录有别的变更事件(刷新被推后),展开中的文件夹已被静默删除:展开状态仍应作废(边界审计第 213 轮)
// (ec72730b6 让有推后刷新时 loader 读完不核对,而推后的那次刷新只按缓存子项核对——缓存是 loader 刚写入、已不含该文件夹的列表)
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
  listGate: null as null | Promise<void>,
}));
function list(p: string) {
  const names = h.dirs.get(p);
  if (names === undefined) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'ENOENT' };
  return { ok: true as const, data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })) };
}
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const snap = list(p);
        const gate = p === '/work' ? h.listGate : null;
        if (gate) { h.listGate = null; await gate; }
        return snap;
      }),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => { h.cbs.add(cb); return () => { h.cbs.delete(cb); }; }),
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
vi.mock('@/panels/Editor/useEditorFile', () => ({ useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }) }));
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`);
const emit = (dir: string, files?: readonly string[]) => act(() => { for (const cb of [...h.cbs]) cb(dir, files); });
function gate() { let open!: () => void; const promise = new Promise<void>((r) => (open = r)); return { promise, open }; }

beforeEach(() => {
  h.dirs = new Map([['/work', ['a.txt', 'd1']], ['/work/d1', ['x.txt', 's']], ['/work/d1/s', ['z.txt']]]);
  h.folders = new Set(['/work/d1', '/work/d1/s']);
  h.cbs.clear(); h.listGate = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('「刷新」在途时有推后的刷新', () => {
  it('静默删除的展开中文件夹仍移出展开集合,之后同名新建的文件夹按默认折叠', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    act(() => {
      (row(r.container, '/work/d1') as HTMLElement).click();
    });
    await waitFor(() => expect(row(r.container, '/work/d1/s')).not.toBeNull());
    act(() => {
      (row(r.container, '/work/d1/s') as HTMLElement).click();
    });
    await waitFor(() => expect(row(r.container, '/work/d1/s/z.txt')).not.toBeNull());

    // 外部删除 d1,不发任何事件;用户点「刷新」,根目录的读取发出后被挡住
    h.dirs.set('/work', ['a.txt']);
    h.dirs.delete('/work/d1');
    h.dirs.delete('/work/d1/s');
    h.folders.clear();
    const g = gate();
    h.listGate = g.promise;
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(h.listGate).toBeNull());
    // 读取在途时根目录里新建了 b.txt(事件经防抖后到达,刷新被推后)
    h.dirs.set('/work', ['a.txt', 'b.txt']);
    emit('/work', ['b.txt']);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 300));
    });
    await act(async () => {
      g.open();
      await g.promise;
    });
    // b.txt 出现 = 推后的那次刷新已完成
    await waitFor(() => expect(row(r.container, '/work/b.txt')).not.toBeNull());
    expect(row(r.container, '/work/d1')).toBeNull();
    expect([...useExplorerStore.getState().expandedPaths].filter((p) => p !== '/work')).toEqual([]);

    h.dirs.set('/work', ['a.txt', 'b.txt', 'd1']);
    h.dirs.set('/work/d1', ['fresh.txt']);
    h.folders.add('/work/d1');
    emit('/work', ['d1']);
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    expect(row(r.container, '/work/d1')!.getAttribute('aria-expanded')).toBe('false');
  });
});
