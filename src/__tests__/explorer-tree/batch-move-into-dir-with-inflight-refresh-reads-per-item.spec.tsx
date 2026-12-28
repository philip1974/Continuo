// @vitest-environment jsdom
// BDD: explorer-tree / 展开着的文件夹 d 有一次刷新在途(watcher 报 d 变化),用户剪切 10 个文件夹粘贴进 d。期望:批量移入期间
// 对 d 的目录读取次数有界(唯一名 picker 一次 + 至多一次取代在途刷新 + 整批结束一次),不随移入项数线性增长、也不同时在途多份。
// e6f680187 在每次移入时只要 d 有在途刷新就再读一次 d 取代它,而它自己发出的读取又成为下一次移入看到的「在途刷新」→ 每移入一项
// 读一次 d(大目录粘贴成百上千项时成百上千次同目录 IPC,同时在途数 ≈ 读取耗时 / 单项移动耗时,同 E216 并发 fan-out 族)。
// VSCode:批量粘贴结束后刷新目标目录一次(explorerService onDidRunOperation / refresh),不按项重读。(边界审计第 294 轮)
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
    ['/work/c', ['x', 'z']],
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

async function clickRow(c: HTMLElement, p: string, expectRow: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => expect(row(c, expectRow)).not.toBeNull());
}

describe('explorer-tree / 刷新在途时批量移入不按项重读目标目录', () => {
  it('粘贴 10 个文件夹进 d:批量期间对 d 的读取次数有界', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `s${i}`);
    h.dirs.set('/work', ['a', 'c', 'd', 's']);
    h.dirs.set('/work/d', ['f.txt']);
    h.dirs.set('/work/s', names);
    h.folders.add('/work/d');
    h.folders.add('/work/s');
    for (const n of names) {
      h.folders.add(`/work/s/${n}`);
      h.dirs.set(`/work/s/${n}`, ['q.txt']);
    }
    const { listDir } = (await import('../../lib/co-api')).coApi.fs as unknown as { listDir: { mock: { calls: string[][] } } };
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/d')).not.toBeNull());
    await clickRow(c, '/work/s', '/work/s/s0');
    await clickRow(c, '/work/d', '/work/d/f.txt');
    await settle();
    // 之后对 d 的读取全部扣住;watcher 报 d 变化 → 一次刷新在途
    h.holdAll.add('/work/d');
    act(() => h.dirChanged?.('/work/d'));
    await settle();
    expect(h.held.length).toBe(1);
    const before = listDir.mock.calls.filter(([p]) => p === '/work/d').length;
    useExplorerClipboardStore.setState({ kind: 'cut', paths: names.map((n) => `/work/s/${n}`) });
    key(row(c, '/work/d')!, { key: 'v', code: 'KeyV', metaKey: true });
    // 放行唯一名 picker 对 d 的读取,让移动开始
    await waitFor(() => expect(h.held.length).toBe(2));
    act(() => {
      h.held.splice(1, 1)[0]!();
    });
    await waitFor(() => expect(h.dirs.get('/work/s')).toEqual([]));
    await settle();
    const during = listDir.mock.calls.filter(([p]) => p === '/work/d').length - before;
    expect(during).toBeLessThanOrEqual(3);
    h.holdAll.clear();
    act(() => {
      for (const f of h.held.splice(0)) f();
    });
    await settle();
  });
});
