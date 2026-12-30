// @vitest-environment jsdom
// BDD: explorer-tree / 用户在资源管理器里把一个大文件复制进展开着的文件夹 a(复制要持续一段时间)期间,外部(终端 / 别的程序)
// 在 a 里新建了文件 new.txt,watcher 报告 a 变化。期望:新文件随这次刷新显示在 a 下,不必等复制结束(复制大文件可能持续数分钟)。
// VSCode:文件事件照常刷新资源管理器模型,不因本窗口正往该文件夹复制而搁置它的刷新。(边界审计第 296 轮)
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
  moveHold: new Set<string>(),
  moveHeld: [] as Array<() => void>,
  holdAll: new Set<string>(),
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
        if (h.holdAll.has(p)) return new Promise((res) => h.held.push(() => res(r)));
        if (!h.hold.has(p) || !h.holdOn) return r;
        h.hold.delete(p);
        return new Promise((res) => h.held.push(() => res(r)));
      }),
      // 改名即落盘并回报
      rename: vi.fn(async (p: string, name: string) => {
        return { ok: true, data: renameOnDisk(p, name) };
      }),
      move: vi.fn(async (src: string, dest: string) => {
        if (h.moveHold.has(src)) await new Promise<void>((res) => h.moveHeld.push(res));
        return { ok: true, data: moveOnDisk(src, dest) };
      }),
      copy: vi.fn(async (src: string, dest: string) => {
        if (h.moveHold.has(src)) await new Promise<void>((res) => h.moveHeld.push(res));
        return { ok: true, data: copyOnDisk(src, dest) };
      }),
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
                ino: [...p].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 1000003 + 1,
                dev: 1,
              },
            }
          : // 文件:父目录列表里有它即存在(粘贴前会先探测全部源)
            (h.dirs.get(p.slice(0, p.lastIndexOf('/'))) ?? []).includes(p.slice(p.lastIndexOf('/') + 1))
            ? {
                ok: true,
                data: { isDirectory: false, isFile: true, isSymbolicLink: false, size: 1, mtimeMs: 0, ino: 1, dev: 1 },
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
    ['/work/c', ['x', 'z', 'big.bin']],
    ['/work/c/z', ['q.txt']],
    ['/work/c/x', ['m.txt']],
  ]);
  h.folders = new Set(['/work/a', '/work/a/x', '/work/c', '/work/c/x', '/work/c/z']);
  h.moveHold = new Set();
  h.moveHeld = [];
  h.dirChanged = null;
  h.hold = new Set();
  h.held = [];
  h.holdOn = true;
  h.holdAll = new Set();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('explorer-tree / 往文件夹复制在途期间该文件夹的外部新增', () => {
  it('复制 c/big.bin 到展开的 a 仍在进行时,a 里外部新建的文件即时显示', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/a')).not.toBeNull());
    act(() => {
      fireEvent.click(row(c, '/work/a')!);
    });
    await waitFor(() => expect(row(c, '/work/a/y.txt')).not.toBeNull());
    await settle();
    h.moveHold.add('/work/c/big.bin');
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/c/big.bin'] });
    key(row(c, '/work/a')!, { key: 'v', code: 'KeyV', metaKey: true });
    await waitFor(() => expect(h.moveHeld.length).toBe(1));
    // 外部在 a 里新建文件
    h.dirs.set('/work/a', [...h.dirs.get('/work/a')!, 'new.txt']);
    act(() => h.dirChanged?.('/work/a', ['new.txt']));
    await settle();
    await settle();
    expect(row(c, '/work/a/new.txt')).not.toBeNull();
    act(() => {
      for (const f of h.moveHeld.splice(0)) f();
    });
    await settle();
  });
});
