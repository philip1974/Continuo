// @vitest-environment jsdom
// BDD: explorer-tree / 展开中的文件夹 a 里展开着的子文件夹 a/x 已被外部删除(watcher 事件未到),用户把 a 改名为 b;改名结束后对
// b/x 的核对读取回报前,用户在 b 里得到一个新的同名文件夹 x —— 复制粘贴进来、右键新建,或外部重建后 watcher 刷新出来 —— 并点开
// 展开。期望 b/x 保持展开、子项照常列出(读取发起时 x 尚不存在,其「找不到」已过时;e97d81a09 读到「找不到」后再读一次,只把窗口
// 挪到第二次读取,长度相同 —— 现按「读取期间该路径被展开」判断过时)。
// VSCode:新建 / 粘贴 / 外部出现的文件夹由用户展开后保持展开,不会被之前发起的读取结果折叠。(边界审计第 291 轮)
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
  hold: new Set<string>(),
  held: [] as Array<() => void>,
  holdOn: true,
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

function list(p: string) {
  const names = h.dirs.get(p);
  if (names === undefined) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'ENOENT' };
  return {
    ok: true as const,
    data: names.map(
      (name): FileEntry => ({
        path: `${p}/${name}`,
        name,
        isDirectory: h.folders.has(`${p}/${name}`),
      }),
    ),
  };
}

// 改名 / 移动:子树整体搬到新路径
function renameOnDisk(p: string, name: string): string {
  return moveOnDisk(p, `${parentOf(p)}/${name}`);
}
function moveOnDisk(p: string, to: string): string {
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
  h.dirs.set(
    parentOf(p),
    h.dirs.get(parentOf(p))!.filter((n) => n !== nameOf(p)),
  );
  h.dirs.set(parentOf(to), [...h.dirs.get(parentOf(to))!, nameOf(to)]);
  return to;
}

function copyOnDisk(p: string, to: string): string {
  for (const k of [...h.dirs.keys()])
    if (k === p || k.startsWith(`${p}/`)) h.dirs.set(to + k.slice(p.length), [...h.dirs.get(k)!]);
  for (const k of [...h.folders])
    if (k === p || k.startsWith(`${p}/`)) h.folders.add(to + k.slice(p.length));
  h.dirs.set(parentOf(to), [...h.dirs.get(parentOf(to))!, nameOf(to)]);
  return to;
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      // 被扣住的读取:结果按发起时的磁盘状态,放行时才回报
      listDir: vi.fn(async (p: string) => {
        const r = list(p);
        if (!h.hold.has(p) || !h.holdOn) return r;
        return new Promise((res) => h.held.push(() => res(r)));
      }),
      // 改名即落盘并回报
      rename: vi.fn(async (p: string, name: string) => {
        return { ok: true, data: renameOnDisk(p, name) };
      }),
      move: vi.fn(async (src: string, dest: string) => ({ ok: true, data: moveOnDisk(src, dest) })),
      copy: vi.fn(async (src: string, dest: string) => ({ ok: true, data: copyOnDisk(src, dest) })),
      createDir: vi.fn(async (dir: string, name: string) => {
        h.dirs.set(`${dir}/${name}`, ['n.txt']);
        h.folders.add(`${dir}/${name}`);
        h.dirs.set(dir, [...h.dirs.get(dir)!, name]);
        return { ok: true, data: { path: `${dir}/${name}`, created: `${dir}/${name}` } };
      }),
      createFile: vi.fn(async () => ({ ok: false, code: 'FS_EACCES', message: 'no' })),
      stat: vi.fn(async (p: string) =>
        h.dirs.has(p)
          ? {
              ok: true,
              data: {
                isDirectory: true,
                isFile: false,
                isSymbolicLink: false,
                size: 0,
                mtimeMs: 0,
                ino: 1,
                dev: 1,
              },
            }
          : { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' },
      ),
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
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () =>
  (await import('../_helpers/values-store-mock')).emptyValuesStore(),
);
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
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
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a', 'c']],
    ['/work/a', ['x', 'y.txt']],
    ['/work/a/x', ['k.txt']],
    ['/work/c', ['x']],
    ['/work/c/x', ['m.txt']],
  ]);
  h.folders = new Set(['/work/a', '/work/a/x', '/work/c', '/work/c/x']);
  h.dirChanged = null;
  h.hold = new Set();
  h.held = [];
  h.holdOn = true;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

async function clickRow(c: HTMLElement, p: string, expectRow: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => expect(row(c, expectRow)).not.toBeNull());
}

async function renameWithHeldCheck() {
  const r = render(<FolderTree key="/work" root="/work" />);
  const c = r.container;
  await waitFor(() => expect(row(c, '/work/a')).not.toBeNull());
  await clickRow(c, '/work/c', '/work/c/x');
  await clickRow(c, '/work/c/x', '/work/c/x/m.txt');
  await clickRow(c, '/work/a', '/work/a/x');
  await clickRow(c, '/work/a/x', '/work/a/x/k.txt');
  await settle();
  // 焦点移回 a
  key(row(c, '/work/a/x')!, { key: 'ArrowUp', code: 'ArrowUp' });
  // a/x 被外部删除,watcher 事件尚未到达
  h.dirs.delete('/work/a/x');
  h.folders.delete('/work/a/x');
  h.dirs.set('/work/a', ['y.txt']);
  // 改名结束后对 b/x 的读取先扣住(第一次与第二次核对读取都扣住,按发起时的磁盘状态回报)
  h.hold.add('/work/b/x');
  key(row(c, '/work/a')!, { key: 'F2', code: 'F2' });
  const input = await waitFor(() => {
    const el = c.querySelector('input');
    expect(el).not.toBeNull();
    return el!;
  });
  act(() => {
    fireEvent.change(input, { target: { value: 'b' } });
  });
  key(input, { key: 'Enter', code: 'Enter' });
  await waitFor(() => expect(row(c, '/work/b/y.txt')).not.toBeNull());
  await settle();
  // 核对读取已发出、仍被扣住。先放行此刻扣住的读取(回报「找不到」);若实现随即再读一次,那次读取仍被扣住,在 x 出现之后才
  // 回报(按发起时的磁盘状态,同样是「找不到」)
  expect(h.held.length).toBeGreaterThan(0);
  const first = h.held.length;
  act(() => {
    for (const f of h.held.splice(0, first)) f();
  });
  await settle();
  h.holdOn = false;
  return { r, c };
}

async function expandAndReleaseStaleCheck(c: HTMLElement, child: string) {
  if (row(c, '/work/b/x')!.getAttribute('aria-expanded') !== 'true') {
    act(() => {
      fireEvent.click(row(c, '/work/b/x')!);
    });
  }
  await waitFor(() => expect(row(c, child)).not.toBeNull());
  await settle();
  expect(useExplorerStore.getState().expandedPaths.has('/work/b/x')).toBe(true);
  // 扣住的旧读取此时才回报「找不到」
  act(() => {
    for (const f of h.held.splice(0)) f();
  });
  await settle();
  await settle();
  expect(useExplorerStore.getState().expandedPaths.has('/work/b/x')).toBe(true);
  expect(row(c, child)).not.toBeNull();
}

describe('explorer-tree / 改名后核对的第二次读取在途时同名文件夹出现', () => {
  it('复制粘贴进来并展开的同名文件夹不被过时的「找不到」折叠', async () => {
    const { c } = await renameWithHeldCheck();
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/c/x'] });
    act(() => {
      fireEvent.click(row(c, '/work/b/y.txt')!);
    });
    key(row(c, '/work/b/y.txt')!, { key: 'v', code: 'KeyV', metaKey: true });
    await waitFor(() => expect(row(c, '/work/b/x')).not.toBeNull());
    await settle();
    await expandAndReleaseStaleCheck(c, '/work/b/x/m.txt');
  });

  it('右键新建并展开的同名文件夹不被过时的「找不到」折叠', async () => {
    const { r, c } = await renameWithHeldCheck();
    act(() => {
      fireEvent.contextMenu(row(c, '/work/b')!);
    });
    const mi = await r.findByText(/^(新建文件夹|New Folder)…$/);
    act(() => {
      fireEvent.click(mi);
    });
    const inp = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('input[placeholder]');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(inp, { target: { value: 'x' } });
    });
    act(() => {
      inp.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });
    await waitFor(() => expect(row(c, '/work/b/x')).not.toBeNull());
    await settle();
    await expandAndReleaseStaleCheck(c, '/work/b/x/n.txt');
  });

  it('外部重建同名文件夹后用户展开,不被过时的第二次「找不到」折叠', async () => {
    const { c } = await renameWithHeldCheck();
    h.dirs.set('/work/b/x', ['e.txt']);
    h.folders.add('/work/b/x');
    h.dirs.set('/work/b', [...h.dirs.get('/work/b')!, 'x']);
    act(() => {
      h.dirChanged?.('/work/b');
    });
    await waitFor(() => expect(row(c, '/work/b/x')).not.toBeNull());
    await settle();
    await expandAndReleaseStaleCheck(c, '/work/b/x/e.txt');
  });
});
