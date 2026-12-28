// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 d1(其下 d1/sub 仍记为展开)里的 sub 被外部删除,删除的 watcher 事件还没到时用户把 d1 改名为 r2,
// 改名立即落盘并回报;之后 watcher 才按旧路径报告(d1 下的 sub、sub 自身,以及不点名的根目录变化)。期望 r2/sub 移出展开集合
//(否则随持久化写盘,之后外部新建的 r2/sub 直接显示为展开)。对照:不改名时同样的删除会把 d1/sub 移出展开集合。
// VSCode:文件夹被删除即从模型摘除,其下展开状态不保留;改名不会让已不存在的子文件夹「复活」成展开。
// 现状:旧路径的事件到达时 d1 已不在(展开状态已由 onPathMoved 带到 r2/sub),旧路径下找不到要核对的展开项;根目录重读只核对
// 直接子文件夹 r2(仍在),r2 未加载、无人再读它 → r2/sub 残留。(边界审计第 288 轮)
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

describe('explorer-tree / 折叠着的文件夹里的子文件夹被删、删除事件晚于改名回报到达', () => {
  it.each([['改名'], ['不改名']])('%s:按旧路径到达的删除事件之后,已不存在的子文件夹不留在展开集合里', async (mode) => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    await clickRow(c, '/work/d1', '/work/d1/sub');
    await clickRow(c, '/work/d1/sub', '/work/d1/sub/y.txt');
    key(row(c, '/work/d1/sub')!, { key: 'ArrowUp', code: 'ArrowUp' });
    act(() => {
      fireEvent.click(row(c, '/work/d1')!);
    });
    await waitFor(() => expect(row(c, '/work/d1/sub')).toBeNull());
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work', '/work/d1/sub']);
    // sub 被外部删除,watcher 事件尚未到达
    h.dirs.delete('/work/d1/sub');
    h.folders.delete('/work/d1/sub');
    h.dirs.set('/work/d1', ['x.txt']);
    let base = '/work/d1';
    if (mode === '改名') {
      key(row(c, '/work/d1')!, { key: 'F2', code: 'F2' });
      const input = await waitFor(() => {
        const el = c.querySelector('input');
        expect(el).not.toBeNull();
        return el!;
      });
      act(() => {
        fireEvent.change(input, { target: { value: 'r2' } });
      });
      key(input, { key: 'Enter', code: 'Enter' });
      await waitFor(() => expect(row(c, '/work/r2')).not.toBeNull());
      await settle();
      base = '/work/r2';
      // 不断言中间态:改名结束后的核对可能已把带到 r2 下的 r2/sub 作废(sub 早已不在),只看最终结果
    }
    // 删除事件此时才按旧路径到达(点名 d1 下的 sub、sub 自身),随后根目录也报了一次不点名的变化
    act(() => {
      h.dirChanged!('/work/d1', ['sub'], false);
      h.dirChanged!('/work/d1/sub', undefined, false);
    });
    await settle();
    act(() => h.dirChanged!('/work', undefined, false));
    await settle();
    await settle();
    expect(row(c, base)).not.toBeNull();
    expect([...useExplorerStore.getState().expandedPaths]).toEqual(['/work']);
  });
});
