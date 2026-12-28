// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 d1(其下 d1/sub 仍记为展开)改名为 r2 成功;改名后的根目录重读还没回来,r2 就被外部整个删除,
// watcher 不点名地报根目录变化。期望重读都回来后 r2/sub 移出展开集合(否则随持久化写盘,之后外部新建的 r2/sub 直接显示为展开)。
// VSCode:改名只是 ExplorerItem 换名,之后根目录的 DELETED / 重读从模型摘除 r2 整棵子树,其下展开状态不保留。
// 现状:改名后的那次重读被更新的重读取代而丢弃,根目录缓存从未记下 r2;更新的重读核对的候选只有缓存子项与展开中的直接子项,
// 折叠着的 r2 两者都不是 → 不核对,onPathMoved 带过来的 r2/sub 残留。(边界审计第 287 轮)(边界审计第 287 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;

const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  dirChanged: null as null | DirChangedCb,
  holdRoot: false,
  held: [] as Array<() => void>,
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

// 改名:子树整体搬到新路径
function renameOnDisk(p: string, name: string): string {
  const to = `${parentOf(p)}/${name}`;
  for (const m of [h.dirs, h.folders] as const) {
    for (const k of [...m.keys()]) {
      if (k !== p && !k.startsWith(`${p}/`)) continue;
      const nk = to + k.slice(p.length);
      if (m instanceof Map) {
        m.set(nk, m.get(k)!);
        m.delete(k);
      } else {
        m.delete(k);
        m.add(nk);
      }
    }
  }
  h.dirs.set(parentOf(p), h.dirs.get(parentOf(p))!.map((n) => (n === nameOf(p) ? name : n)));
  return to;
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const snap = list(p);
        if (p !== '/work' || !h.holdRoot) return snap;
        return new Promise((r) => h.held.push(() => r(snap)));
      }),
      // 改名即落盘并回报
      rename: vi.fn(async (p: string, name: string) => {
        return { ok: true, data: renameOnDisk(p, name) };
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
// 越过 useFsWatcher 的 100ms 防抖与随后的重读
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['sub', 'x.txt']],
    ['/work/d1/sub', ['y.txt']],
  ]);
  h.folders = new Set(['/work/d1', '/work/d1/sub']);
  h.dirChanged = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

async function clickRow(c: HTMLElement, p: string, expectRow: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => expect(row(c, expectRow)).not.toBeNull());
}


describe('explorer-tree / 折叠着的文件夹改名后、根目录重读回来前被外部删除', () => {
  it.each([['新的重读先回'], ['旧的重读先回']])('%s:其下展开的子文件夹移出展开集合', async (mode) => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    await clickRow(c, '/work/d1', '/work/d1/sub');
    await clickRow(c, '/work/d1/sub', '/work/d1/sub/y.txt');
    key(row(c, '/work/d1/sub')!, { key: 'ArrowUp', code: 'ArrowUp' });
    act(() => { fireEvent.click(row(c, '/work/d1')!); });
    await waitFor(() => expect(row(c, '/work/d1/sub')).toBeNull());
    await settle();
    h.holdRoot = true;
    key(row(c, '/work/d1')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => { const el = c.querySelector('input'); expect(el).not.toBeNull(); return el!; });
    act(() => { fireEvent.change(input, { target: { value: 'r2' } }); });
    key(input, { key: 'Enter', code: 'Enter' });
    // 改名已落盘并回报,改名后的根目录重读在途
    await waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work', '/work/r2/sub']);
    // 重读回来之前 r2 整个被外部删除(watcher 不点名地报根目录变化)
    for (const k of [...h.dirs.keys()]) if (k.startsWith('/work/r2')) h.dirs.delete(k);
    h.folders.clear();
    h.dirs.set('/work', ['a.txt']);
    act(() => h.dirChanged!('/work', undefined, false));
    await settle();
    const held = h.held.splice(0);
    h.holdRoot = false;
    for (const f of mode === '新的重读先回' ? held.reverse() : held) {
      await act(async () => { f(); });
    }
    await settle();
    await settle();
    expect([...useExplorerStore.getState().expandedPaths]).toEqual(['/work']);
  });
});
