// @vitest-environment jsdom
// BDD: explorer-tree / 展开着的文件夹 a 里有个展开过又折叠起来的子文件夹 x(子项已读过)。用户往 a 复制一个大文件(复制持续一段时间)
// 期间,外部(终端 / git)删掉了 x,watcher 只报告 a 变化(不点名)。复制结束后外部又在同一路径重建了 x(内容不同)。期望:展开重建的 x
// 时重新读取它、显示新内容 new.txt,不显示已不存在的旧子项 k.txt。0b8d1f175 让复制在途期间的 a 列表照常写进缓存但跳过消失判定,
// 而补读时的判定只按缓存里的子文件夹核对 —— x 已不在缓存子项里、又是折叠的,它的旧子项缓存再也没人作废。
// VSCode:explorerService 刷新时目录模型里消失的子项连同其子树一起从模型摘除,同路径重建是新节点(未解析,展开时重新读取)。(边界审计第 297 轮)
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


async function clickRow(c: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await settle();
}

describe('explorer-tree / 往文件夹复制在途期间外部删掉的折叠子文件夹', () => {
  it('复制 c/big.bin 到 a 期间外部删掉折叠的 a/x,之后同路径重建,展开时显示新内容而不是旧子项', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/a')).not.toBeNull());
    await settle();
    await clickRow(c, '/work/a');
    await clickRow(c, '/work/a/x');
    expect(row(c, '/work/a/x/k.txt')).not.toBeNull();
    await clickRow(c, '/work/a/x');
    expect(row(c, '/work/a/x/k.txt')).toBeNull();
    // 选中 a(点一下折叠、再点一下展开),⌘V 粘贴进 a
    await clickRow(c, '/work/a');
    await clickRow(c, '/work/a');
    expect(row(c, '/work/a/x')).not.toBeNull();
    h.moveHold.add('/work/c/big.bin');
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/c/big.bin'] });
    key(row(c, '/work/a')!, { key: 'v', code: 'KeyV', metaKey: true });
    await waitFor(() => expect(h.moveHeld.length).toBe(1));
    // 外部删掉 a/x,watcher 只报告 a 变化
    h.dirs.delete('/work/a/x');
    h.folders.delete('/work/a/x');
    h.dirs.set('/work/a', h.dirs.get('/work/a')!.filter((n) => n !== 'x'));
    act(() => h.dirChanged?.('/work/a'));
    await settle();
    act(() => {
      for (const f of h.moveHeld.splice(0)) f();
    });
    await settle();
    await waitFor(() => expect(row(c, '/work/a/big.bin')).not.toBeNull());
    expect(row(c, '/work/a/x')).toBeNull();
    // 外部在同一路径重建 x
    h.dirs.set('/work/a/x', ['new.txt']);
    h.folders.add('/work/a/x');
    h.dirs.set('/work/a', [...h.dirs.get('/work/a')!, 'x']);
    act(() => h.dirChanged?.('/work/a'));
    await waitFor(() => expect(row(c, '/work/a/x')).not.toBeNull());
    await settle();
    await clickRow(c, '/work/a/x');
    await settle();
    expect(row(c, '/work/a/x/k.txt')).toBeNull();
    expect(row(c, '/work/a/x/new.txt')).not.toBeNull();
  });
});
