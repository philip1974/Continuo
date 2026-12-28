// @vitest-environment jsdom
// BDD: explorer-tree / 重命名展开中的文件夹:磁盘上已改名、改名回报还在途时 watcher 先报告了父目录变化(防抖后重读父目录,
// 读到新名字、不再有旧名字)。改名完成后新名字的文件夹应保持展开、子项可见(VSCode:改名把展开状态带给新路径,
// 与 watcher 事件和操作回报的先后无关;同族已修的是「刷新读取早于改名落盘」,见 explorer-tree-refresh-during-rename-keeps-expanded)。(边界审计第 282 轮)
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

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => list(p)),
      rename: vi.fn(async (p: string, n: string) => {
        // 磁盘上先改名,回报被闸门挡住(主进程忙 / 慢盘)
        const parent = parentOf(p);
        const dest = `${parent}/${n}`;
        h.dirs.set(parent, (h.dirs.get(parent) ?? []).map((x) => (x === nameOf(p) ? n : x)));
        const kids = h.dirs.get(p);
        h.dirs.delete(p);
        if (kids) h.dirs.set(dest, kids);
        if (h.folders.delete(p)) h.folders.add(dest);
        if (h.renameGate) await h.renameGate;
        return { ok: true, data: dest };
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
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'd1']],
    ['/work/d1', ['x.txt']],
  ]);
  h.folders = new Set(['/work/d1']);
  h.renameGate = null;
  h.dirChanged = null;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

// 越过 useFsWatcher 的 100ms 防抖与随后的父目录重读
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));

describe('改名回报晚于 watcher 事件', () => {
  it('改名完成后新名字的文件夹仍展开,子项可见', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d1')).not.toBeNull());
    await waitFor(() => expect(h.dirChanged).not.toBeNull());
    act(() => {
      fireEvent.click(row(r.container, '/work/d1')!);
    });
    await waitFor(() => expect(row(r.container, '/work/d1/x.txt')).not.toBeNull());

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
    await waitFor(() => expect(h.dirs.has('/work/d2')).toBe(true));
    expect([...useExplorerStore.getState().expandedPaths]).toContain('/work/d1');

    // 磁盘已改名:watcher 报告父目录里 d1 / d2 变化,改名回报尚未到达
    act(() => h.dirChanged!('/work', ['d1', 'd2'], false));
    await settle();

    await act(async () => {
      renaming.open();
      await renaming.promise;
    });
    await waitFor(() => expect(row(r.container, '/work/d2')).not.toBeNull());
    await settle();

    expect(row(r.container, '/work/d1')).toBeNull();
    expect([...useExplorerStore.getState().expandedPaths]).toContain('/work/d2');
    expect(row(r.container, '/work/d2')!.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(row(r.container, '/work/d2/x.txt')).not.toBeNull());
  });
});
