// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 d1(其下 d1/sub 仍记为展开)改名在途时被外部删除:watcher 触发的父目录重读因「改名在途」跳过了作废,
// 改名随后失败(源已不在)。期望失败后核对父目录时照样作废 d1 及其下展开状态(d1/sub 不再留在展开集合里随持久化写盘,
// 之后外部新建的同名文件夹不会直接显示为展开);VSCode:文件夹被删除即从模型摘除,其下状态不保留。551e5c649 之前即时作废,此为回归(边界审计第 283 轮)。(边界审计第 283 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  renameGate: null as null | Promise<void>,
  dirChanged: null as null | DirChangedCb,
}));


function list(p: string) {
  const names = h.dirs.get(p);
  if (names === undefined) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'ENOENT' };
  return {
    ok: true as const,
    data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
  };
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => list(p)),
      rename: vi.fn(async (p: string) => {
        // 改名在途时源被外部删除,改名最终失败
        if (h.renameGate) await h.renameGate;
        return h.dirs.has(p) ? { ok: true, data: p } : { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
      }),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.dirChanged = cb;
        return vi.fn();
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
import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector<HTMLElement>(`[title="${p}"]`);
function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
  act(() => {
    fireEvent.keyUp(el, init);
  });
}
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['x.txt']],
  ]);
  h.folders = new Set(['/work/d1']);
  h.renameGate = null;
  h.dirChanged = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

// 越过 useFsWatcher 的 100ms 防抖与随后的父目录重读
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

describe('改名失败且源已被外部删除', () => {
  it('折叠着的文件夹改名失败后,其下展开状态被作废', async () => {
    h.dirs.set('/work/d1', ['sub']);
    h.dirs.set('/work/d1/sub', ['y.txt']);
    h.folders.add('/work/d1/sub');
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    act(() => { fireEvent.click(row(r.container, '/work/d1')!); });
    await waitFor(() => expect(row(r.container, '/work/d1/sub')).not.toBeNull());
    act(() => { fireEvent.click(row(r.container, '/work/d1/sub')!); });
    await waitFor(() => expect(row(r.container, '/work/d1/sub/y.txt')).not.toBeNull());
    act(() => { fireEvent.click(row(r.container, '/work/d1')!); }); // 折叠 d1,d1/sub 仍记为展开
    await waitFor(() => expect(row(r.container, '/work/d1/sub')).toBeNull());
    const renaming = gate();
    h.renameGate = renaming.promise;
    key(row(r.container, '/work/d1')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => { const el = r.container.querySelector('input'); expect(el).not.toBeNull(); return el!; });
    act(() => { fireEvent.change(input, { target: { value: 'd2' } }); });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(vi.mocked(coApi.fs.rename)).toHaveBeenCalled());
    // 外部删除 d1
    h.dirs.set('/work', ['a.txt']);
    h.dirs.delete('/work/d1'); h.dirs.delete('/work/d1/sub');
    h.folders.clear();
    act(() => h.dirChanged!('/work', ['d1'], false));
    await settle();
    await act(async () => { renaming.open(); await renaming.promise; });
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].filter((p) => p.startsWith('/work/d1'))).toEqual([]);
  });
});
