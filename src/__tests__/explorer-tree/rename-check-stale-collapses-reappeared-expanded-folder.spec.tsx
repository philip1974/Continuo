// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 a 里展开着的子文件夹 a/x 已被外部删除(watcher 事件未到),用户把 a 改名为 b;改名结束后对
// b/x 的核对读取回报前,b 里又有了同名文件夹 x —— 外部重建后 watcher 报 b 变化,或复制粘贴进 b。b/x 的展开状态本就在
// 展开集合里(随改名带过来),新 x 出现时展开集合没有变化。期望过时的「找不到」不把它折叠:b/x 保持展开、子项照常列出
// (读取发起时 x 尚不存在,结果已过时;a1804adf4 只在「读取期间该路径被(重新)展开」时判过时,展开状态未变的出现不算 ——
// e97d81a09 的第二次读取能看到它、改名核对之前根本不折叠)。
// VSCode:同名项此刻在磁盘上,刷新按磁盘重读并按同一资源合并(mergeLocalWithDisk),保留其展开状态,不会被之前发起的读取折叠。(边界审计第 292 轮)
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
        h.hold.delete(p);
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

async function renameCollapsedHoldingCheck() {
  const r = render(<FolderTree key="/work" root="/work" />);
  const c = r.container;
  await waitFor(() => expect(row(c, '/work/a')).not.toBeNull());
  await clickRow(c, '/work/c', '/work/c/x');
  await clickRow(c, '/work/a', '/work/a/x');
  await clickRow(c, '/work/a/x', '/work/a/x/k.txt');
  await settle();
  act(() => {
    fireEvent.click(row(c, '/work/a')!);
  });
  await waitFor(() => expect(row(c, '/work/a/x')).toBeNull());
  await settle();
  h.dirs.delete('/work/a/x');
  h.folders.delete('/work/a/x');
  h.dirs.set('/work/a', ['y.txt']);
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
  await waitFor(() => expect(row(c, '/work/b')).not.toBeNull());
  await settle();
  return { r, c };
}
async function release() {
  // 改名结束后对 b/x 的核对读取已发出、仍被扣住
  expect(h.held.length).toBeGreaterThan(0);
  act(() => {
    for (const f of h.held.splice(0)) f();
  });
  await settle();
  await settle();
}

describe('explorer-tree / 改名后的核对读取在途时同名文件夹出现、展开状态未变', () => {
  it('外部重建同名文件夹(watcher 报 b 变化):过时的「找不到」不折叠 b/x', async () => {
    const { c } = await renameCollapsedHoldingCheck();
    h.dirs.set('/work/b/x', ['e.txt']);
    h.folders.add('/work/b/x');
    h.dirs.set('/work/b', [...h.dirs.get('/work/b')!, 'x']);
    act(() => {
      h.dirChanged?.('/work/b');
    });
    await settle();
    expect(useExplorerStore.getState().expandedPaths.has('/work/b/x')).toBe(true);
    await release();
    expect(useExplorerStore.getState().expandedPaths.has('/work/b/x')).toBe(true);
    act(() => {
      fireEvent.click(row(c, '/work/b')!);
    });
    await waitFor(() => expect(row(c, '/work/b/x/e.txt')).not.toBeNull());
  });

  it('复制粘贴进 b:过时的「找不到」不折叠 b/x', async () => {
    const { c } = await renameCollapsedHoldingCheck();
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/c/x'] });
    key(row(c, '/work/b')!, { key: 'v', code: 'KeyV', metaKey: true });
    await waitFor(() => expect(row(c, '/work/b/x/m.txt')).not.toBeNull());
    await settle();
    await release();
    expect(useExplorerStore.getState().expandedPaths.has('/work/b/x')).toBe(true);
    expect(row(c, '/work/b/x/m.txt')).not.toBeNull();
  });
});
