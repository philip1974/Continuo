// @vitest-environment jsdom
// BDD: explorer-tree / 展开中的 d1(d1/sub 也展开)改名为 d2,回报在途时 watcher 重读 d1/sub 读不到(已随改名移走,记为待确认);
// 回报到达后对 d2/sub 的核对读取还没回来时,用户又把 d2 改名为 d3(磁盘已改、回报在途),核对读取于是读到「找不到」。
// 期望:d3/sub 仍在磁盘上,第二次改名完成后保持展开(VSCode 改名保留展开状态;d3/sub 从未被删除)。
// 现状:核对读取不看在途改名(未经 skipIfMovingAway),把 d2/sub 当已不在作废,第二次改名带到 d3 时已没有 sub,d3/sub 变折叠。(边界审计第 285 轮)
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
  // 按目录挂起下一次 listDir(一次性;用来挂起改名完成后对子文件夹的核对读取 —— 回报后它先于树的重新加载发出)
  hold: new Map<string, Promise<void>>(),
  dirChanged: null as null | DirChangedCb,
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

// 改名:磁盘上立即改好(子树整体搬到新路径),回报等 renameGate
function renameOnDisk(p: string, name: string): string {
  const to = `${parentOf(p)}/${name}`;
  const move = (m: Map<string, string[]> | Set<string>) => {
    for (const k of [...(m instanceof Map ? m.keys() : m)]) {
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
  };
  move(h.dirs);
  move(h.folders);
  h.dirs.set(parentOf(p), h.dirs.get(parentOf(p))!.map((n) => (n === nameOf(p) ? name : n)));
  return to;
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const g = h.hold.get(p);
        h.hold.delete(p);
        if (g) await g;
        return list(p);
      }),
      rename: vi.fn(async (p: string, name: string) => {
        const to = renameOnDisk(p, name);
        if (h.renameGate) await h.renameGate;
        return { ok: true, data: to };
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
// 越过 useFsWatcher 的 100ms 防抖与随后的重读
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['sub', 'x.txt']],
    ['/work/d1/sub', ['y.txt']],
  ]);
  h.folders = new Set(['/work/d1', '/work/d1/sub']);
  h.renameGate = null;
  h.hold = new Map();
  h.dirChanged = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

async function renameVia(c: HTMLElement, p: string, name: string) {
  key(row(c, p)!, { key: 'F2', code: 'F2' });
  const input = await waitFor(() => {
    const el = c.querySelector('input');
    expect(el).not.toBeNull();
    return el!;
  });
  act(() => {
    fireEvent.change(input, { target: { value: name } });
  });
  key(input, { key: 'Enter', code: 'Enter' });
}
async function expandD1AndSubCollapsed(c: HTMLElement) {
  await waitFor(() => expect(row(c, '/work/d1')).not.toBeNull());
  await waitFor(() => expect(h.dirChanged).not.toBeNull());
  act(() => {
    fireEvent.click(row(c, '/work/d1')!);
  });
  await waitFor(() => expect(row(c, '/work/d1/sub')).not.toBeNull());
  act(() => {
    fireEvent.click(row(c, '/work/d1/sub')!);
  });
  await waitFor(() => expect(row(c, '/work/d1/sub/y.txt')).not.toBeNull());
  // 点一下 d1 折叠(焦点回到 d1,sub 仍记为展开)
  act(() => {
    fireEvent.click(row(c, '/work/d1')!);
  });
  await waitFor(() => expect(row(c, '/work/d1/sub')).toBeNull());
}


describe('改名完成后的核对读取与第二次改名竞态', () => {
  it('d1→d2 完成、核对 d2/sub 在途时 d2→d3:d3/sub 保持展开', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await expandD1AndSubCollapsed(r.container);
    // 再点一下 d1 展开(焦点仍在 d1)
    act(() => {
      fireEvent.click(row(r.container, '/work/d1')!);
    });
    await waitFor(() => expect(row(r.container, '/work/d1/sub/y.txt')).not.toBeNull());

    const first = gate();
    h.renameGate = first.promise;
    await renameVia(r.container, '/work/d1', 'd2');
    await waitFor(() => expect(vi.mocked(coApi.fs.rename)).toHaveBeenCalledTimes(1));
    // 磁盘上已改名、回报未到:watcher 点名 d1/sub 下的变更 → 重读 d1/sub 读不到
    act(() => h.dirChanged!('/work/d1/sub', ['y.txt'], false));
    await settle();

    // 回报到达;改名后对 d2/sub 的核对读取挂起
    const check = gate();
    h.hold.set('/work/d2/sub', check.promise);
    h.renameGate = null;
    await act(async () => {
      first.open();
      await first.promise;
    });
    await waitFor(() => expect(row(r.container, '/work/d2/sub/y.txt')).not.toBeNull());
    await settle();
    expect(h.hold.has('/work/d2/sub')).toBe(false);
    expect(useExplorerStore.getState().expandedPaths.has('/work/d2/sub')).toBe(true);

    // 第二次改名 d2→d3:磁盘已改、回报在途;此时核对读取才回来(读到「找不到」)
    const second = gate();
    h.renameGate = second.promise;
    await renameVia(r.container, '/work/d2', 'd3');
    await waitFor(() => expect(vi.mocked(coApi.fs.rename)).toHaveBeenLastCalledWith('/work/d2', 'd3'));
    await act(async () => {
      check.open();
      await check.promise;
    });
    await settle();
    await act(async () => {
      second.open();
      await second.promise;
    });
    await settle();
    await settle();

    expect(h.folders.has('/work/d3/sub')).toBe(true);
    expect([...useExplorerStore.getState().expandedPaths]).toContain('/work/d3/sub');
  });
});
