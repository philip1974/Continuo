// @vitest-environment jsdom
// BDD: explorer-tree / 重命名展开中的文件夹、改名还在途时按「刷新」:刷新的读取早于改名落盘,读回的列表里还没有新名字(边界审计第 212 轮)。
// 改名完成后新名字的文件夹应保持展开(VSCode:改名保留展开状态;刷新不折叠仍存在的文件夹),
// 不能因为那次过时的读取不含新名字就把它当作「已不在」移出展开集合。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  renameGate: null as null | Promise<void>,
  listGate: null as null | Promise<void>,
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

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
      listDir: vi.fn(async (p: string) => {
        // 列表在发起时取(读到的是那一刻的磁盘),闸门放开后才返回
        const snap = list(p);
        const gate = p === '/work' ? h.listGate : null;
        if (gate) {
          h.listGate = null;
          await gate;
        }
        return snap;
      }),
      rename: vi.fn(async (p: string, n: string) => {
        if (h.renameGate) await h.renameGate;
        const parent = parentOf(p);
        const dest = `${parent}/${n}`;
        h.dirs.set(parent, (h.dirs.get(parent) ?? []).map((x) => (x === nameOf(p) ? n : x)));
        const kids = h.dirs.get(p);
        h.dirs.delete(p);
        if (kids) h.dirs.set(dest, kids);
        if (h.folders.delete(p)) h.folders.add(dest);
        return { ok: true, data: dest };
      }),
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
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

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
  h.listGate = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('改名在途时「刷新」', () => {
  it('改名完成后新名字的文件夹仍展开,子项可见', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    act(() => {
      fireEvent.click(row(r.container, '/work/d1')!);
    });
    await waitFor(() => expect(row(r.container, '/work/d1/x.txt')).not.toBeNull());

    const renaming = gate();
    h.renameGate = renaming.promise;
    key(row(r.container, '/work/d1')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'd2' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(r.container.querySelector('input')).toBeNull());

    // 改名还没落盘时按「刷新」:根目录的读取此刻发出(读到 d1),返回被挡住
    const listing = gate();
    h.listGate = listing.promise;
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(h.listGate).toBeNull());

    await act(async () => {
      renaming.open();
      await renaming.promise;
    });
    await waitFor(() => expect([...useExplorerStore.getState().expandedPaths]).toContain('/work/d2'));
    await act(async () => {
      listing.open();
      await listing.promise;
    });

    await waitFor(() => expect(row(r.container, '/work/d2')).not.toBeNull());
    await waitFor(() => expect(row(r.container, '/work/d2/x.txt')).not.toBeNull());
    expect(row(r.container, '/work/d2')!.getAttribute('aria-expanded')).toBe('true');
    expect([...useExplorerStore.getState().expandedPaths]).toContain('/work/d2');
  });
});
