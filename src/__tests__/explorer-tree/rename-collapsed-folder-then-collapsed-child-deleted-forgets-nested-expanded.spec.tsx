// @vitest-environment jsdom
// BDD: explorer-tree / 折叠着的文件夹 d1(其下折叠着的 d1/mid,再下 d1/mid/sub 仍记为展开)改名为 d2 成功之后,d2/mid 整个被外部删除
// (watcher 点名 d2 下的 mid、d2/mid 下的 sub)。期望 d2/mid/sub 移出展开集合(否则随持久化写盘,之后外部新建同名路径直接显示为展开)。
// 对照:不改名时折叠着的 d1/mid 被删,其下展开的 sub 会作废。VSCode:改名只是 ExplorerItem 换名,之后 DELETED 从模型摘除 mid 整棵子树,
// 其下展开状态不保留。现状:未加载目录只核对「直接」展开子文件夹,d2 下没有展开的直接子项 → 跳过;d2/mid 读不到 → 不往上确认,残留。(边界审计第 286 轮)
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
    ['/work/d1', ['mid', 'x.txt']],
    ['/work/d1/mid', ['sub', 'm.txt']],
    ['/work/d1/mid/sub', ['y.txt']],
  ]);
  h.folders = new Set(['/work/d1', '/work/d1/mid', '/work/d1/mid/sub']);
  h.renameGate = null;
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
async function clickRow(c: HTMLElement, p: string, expectRow: string, present = true) {
  act(() => {
    fireEvent.click(row(c, p)!);
  });
  await waitFor(() => (present ? expect(row(c, expectRow)).not.toBeNull() : expect(row(c, expectRow)).toBeNull()));
}

describe('折叠的文件夹改名后其下折叠的子文件夹整个被外部删除', () => {
  it('d1 改名为 d2 后删除 d2/mid:展开集合里不残留 d2/mid/sub', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    const c = r.container;
    await waitFor(() => expect(row(c, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    await clickRow(c, '/work/d1', '/work/d1/mid');
    await clickRow(c, '/work/d1/mid', '/work/d1/mid/sub');
    await clickRow(c, '/work/d1/mid/sub', '/work/d1/mid/sub/y.txt');
    await clickRow(c, '/work/d1/mid', '/work/d1/mid/sub', false);
    await clickRow(c, '/work/d1', '/work/d1/mid', false);
    await renameVia(c, '/work/d1', 'd2');
    await waitFor(() => expect(row(c, '/work/d2')).not.toBeNull());
    await settle();
    expect([...useExplorerStore.getState().expandedPaths].sort()).toEqual(['/work', '/work/d2/mid/sub']);

    h.dirs.delete('/work/d2/mid/sub');
    h.dirs.delete('/work/d2/mid');
    h.folders.delete('/work/d2/mid/sub');
    h.folders.delete('/work/d2/mid');
    h.dirs.set('/work/d2', ['x.txt']);
    act(() => h.dirChanged!('/work/d2', ['mid'], false));
    act(() => h.dirChanged!('/work/d2/mid', ['sub'], false));
    await settle();
    await settle();

    expect([...useExplorerStore.getState().expandedPaths]).not.toContain('/work/d2/mid/sub');
  });
});
