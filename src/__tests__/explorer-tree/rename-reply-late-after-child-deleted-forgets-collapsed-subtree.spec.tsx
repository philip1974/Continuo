// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 d1(其下 d1/sub 仍记为展开)里的 sub 被外部删除,删除的 watcher 事件还在 100ms 防抖里时用户把 d1 改名为 d2,
// 改名回报晚于这次重读到达(重读 d1/sub、d1 都已读不到,父目录也看不到 d1)。期望改名完成后已不存在的 d2/sub 不留在展开集合里
//(否则随持久化写盘,之后新建的 d2/sub 直接显示为展开);VSCode:文件夹被删除即从模型摘除,其下状态不保留,改名只把仍存在的子项状态带到新路径。
// 551e5c649 之前重读父目录看不到 d1 即作废其子树、不残留;此为回归(重读跳过在途改名的源,d1/sub 的「待确认已不在」因 d1 读不到而悬空)。(边界审计第 284 轮)(边界审计第 284 轮)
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
      listDir: vi.fn(async (p: string) => list(p)),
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
  h.dirChanged = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('子文件夹被外部删除、删除事件防抖期间父文件夹改名且回报晚到', () => {
  it('折叠着的 d1 改名为 d2:d2 下不残留已删除的 sub 的展开状态', async () => {
      const r = render(<FolderTree key="/work" root="/work" />);
      await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
      await waitFor(() => expect(h.dirChanged).not.toBeNull());
      act(() => {
        fireEvent.click(row(r.container, '/work/d1')!);
      });
      await waitFor(() => expect(row(r.container, '/work/d1/sub')).not.toBeNull());
      act(() => {
        fireEvent.click(row(r.container, '/work/d1/sub')!);
      });
      await waitFor(() => expect(row(r.container, '/work/d1/sub/y.txt')).not.toBeNull());
      // 折叠 d1(焦点回到改名对象 d1),sub 仍记为展开
      act(() => {
        fireEvent.click(row(r.container, '/work/d1')!);
      });
      await waitFor(() => expect(row(r.container, '/work/d1/sub')).toBeNull());

      // 外部删除 d1/sub,事件进入防抖
      h.dirs.delete('/work/d1/sub');
      h.folders.delete('/work/d1/sub');
      h.dirs.set('/work/d1', ['x.txt']);
      act(() => h.dirChanged!('/work/d1', ['sub'], false));

      // 防抖期间把 d1 改名为 d2,回报在途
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
      await waitFor(() => expect(vi.mocked(coApi.fs.rename)).toHaveBeenCalled());
      act(() => h.dirChanged!('/work', ['d1', 'd2'], false));
      await settle();

      await act(async () => {
        renaming.open();
        await renaming.promise;
      });
      await settle();
      await settle();

      const expanded = [...useExplorerStore.getState().expandedPaths];
      expect(expanded.filter((p) => p === '/work/d2/sub' || p.startsWith('/work/d1'))).toEqual([]);
  });
});
