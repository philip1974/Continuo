// @vitest-environment jsdom
// BDD: explorer-tree / 展开着的文件夹 d1(其下 d1/sub 也展开)改名为 d2,改名 IPC 已发、尚未落盘回报期间,d1/sub 被外部删除,
// watcher 重读 d1(此刻仍在,只是不再列出 sub);用户随后收起 d1,改名成功。期望 d2/sub 不在展开集合里(否则随持久化写盘,之后外部新建的
// d2/sub 直接显示为展开)。对照:不改名时同样的删除会把 d1/sub 移出展开集合。VSCode:DELETED 事件从模型摘除 sub,之后改名只是
// 给 d1 换名,被删的 sub 不会随改名「复活」成展开。现状:重读核对时 d1/sub 在改名源之下 → 按「移动在途」跳过;改名成功后只核对
// 待确认集合里的路径,被跳过的 d1/sub 不再核对,展开状态由 onPathMoved 带到 d2/sub 残留。(边界审计第 287 轮)(边界审计第 287 轮)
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
      listDir: vi.fn(async (p: string) => list(p)),
      // 主进程还没做完改名(renameGate 放行前磁盘不变),做完即回报
      rename: vi.fn(async (p: string, name: string) => {
        if (h.renameGate) await h.renameGate;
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
  h.renameGate = null;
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

function deleteSubExternally(dir: string) {
  h.dirs.delete(`${dir}/sub`);
  h.folders.delete(`${dir}/sub`);
  h.dirs.set(dir, ['x.txt']);
  act(() => h.dirChanged!(dir, ['sub'], false));
}

describe('explorer-tree / 改名在途期间其下展开的子文件夹被外部删除', () => {
  async function setup() {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    await clickRow(c, '/work/d1', '/work/d1/sub');
    await clickRow(c, '/work/d1/sub', '/work/d1/sub/y.txt');
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work', '/work/d1', '/work/d1/sub']);
    return c;
  }

  it('对照:不改名时子文件夹被删 → 移出展开集合', async () => {
    await setup();
    deleteSubExternally('/work/d1');
    await settle();
    expect([...useExplorerStore.getState().expandedPaths]).not.toContain('/work/d1/sub');
  });

  it('改名成功后,被删的子文件夹不随改名带到新路径保持展开', async () => {
    const c = await setup();
    let release!: () => void;
    h.renameGate = new Promise<void>((r) => {
      release = r;
    });
    // 焦点从 sub 移回 d1(只移焦点,不改展开状态)再按 F2
    key(row(c, '/work/d1/sub')!, { key: 'ArrowUp', code: 'ArrowUp' });
    key(row(c, '/work/d1')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = c.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'd2' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    const { coApi } = await import('@/lib/co-api');
    await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/d1', 'd2'));

    deleteSubExternally('/work/d1');
    await settle();
    // 磁盘上 d1 仍在、已不含 sub
    expect(h.dirs.has('/work/d1')).toBe(true);
    // 改名回报前收起 d1(改名后 d2 是折叠的,不会经 loader 重读核对)
    act(() => {
      fireEvent.click(row(c, '/work/d1')!);
    });
    await waitFor(() => expect(row(c, '/work/d1/x.txt')).toBeNull());

    await act(async () => {
      release();
    });
    await waitFor(() => expect(row(c, '/work/d2')).not.toBeNull());
    await settle();
    await settle();

    expect(h.dirs.has('/work/d2/sub')).toBe(false);
    expect([...useExplorerStore.getState().expandedPaths]).not.toContain('/work/d2/sub');
  });
});
