// @vitest-environment jsdom
// BDD: explorer-tree / 在途操作(粘贴、新建)期间换文件夹 → 不在新工作区打开旧根的文件;重命名框开着时条目被外部删除 → 结束重命名态
//(边界审计第 124 轮)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  cb: null as null | ((p: string, files?: readonly string[], changeOnly?: boolean) => void),
  copyGate: null as null | Promise<void>,
  createGate: null as null | Promise<void>,
  renameGate: null as null | Promise<void>,
  notifyError: vi.fn(),
}));

const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
function addEntry(p: string) {
  const list = h.dirs.get(parentOf(p)) ?? [];
  if (!list.includes(nameOf(p))) list.push(nameOf(p));
  h.dirs.set(parentOf(p), list);
}
function removeEntry(p: string) {
  h.dirs.set(parentOf(p), (h.dirs.get(parentOf(p)) ?? []).filter((n) => n !== nameOf(p)));
}

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      copy: vi.fn(async (_src: string, dest: string) => {
        if (h.copyGate) await h.copyGate;
        addEntry(dest);
        return { ok: true, data: undefined };
      }),
      move: vi.fn(),
      trash: vi.fn(async (p: string) => {
        removeEntry(p);
        return { ok: true, data: undefined };
      }),
      rename: vi.fn(async (p: string, n: string) => {
        if (h.renameGate) await h.renameGate;
        if (!(h.dirs.get(parentOf(p)) ?? []).includes(nameOf(p))) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        removeEntry(p);
        addEntry(`${parentOf(p)}/${n}`);
        return { ok: true, data: `${parentOf(p)}/${n}` };
      }),
      createFile: vi.fn(async (dir: string, name: string) => {
        if (h.createGate) await h.createGate;
        addEntry(`${dir}/${name}`);
        return { ok: true, data: { path: `${dir}/${name}`, created: `${dir}/${name}` } };
      }),
      createDir: vi.fn(),
      readFile: vi.fn(async (p: string) => ({ ok: true, data: `disk:${nameOf(p)}` })),
      deletePermanently: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cb = cb;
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key === 'explorer.confirmDelete' ? false : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError, info: vi.fn(), warn: vi.fn(), success: vi.fn() } }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`) as HTMLElement | null;
const settle = (ms = 300) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const tabPaths = () => useEditorStore.getState().tabs.map((t) => t.filePath);
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}
function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
  act(() => {
    fireEvent.keyUp(el, init);
  });
}

beforeEach(() => {
  h.dirs = new Map([
    ['/work', ['a.txt', 'b.txt', 'c.txt']],
    ['/other', ['o.txt']],
  ]);
  h.folders = new Set();
  h.cb = null;
  h.copyGate = h.createGate = h.renameGate = null;
  h.notifyError.mockClear();
  vi.mocked(coApi.fs.rename).mockClear();
  vi.mocked(coApi.fs.trash).mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ tabs: [], activeTabId: null });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => {
  cleanup();
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});

async function mountClicked(p: string) {
  const r = render(<FolderTree key="/work" root="/work" />);
  await waitFor(() => expect(row(r.container, p)).not.toBeNull());
  act(() => {
    fireEvent.click(row(r.container, p)!);
  });
  await waitFor(() => expect(row(r.container, p)!.getAttribute('tabindex')).toBe('0'));
  await settle(50);
  return r;
}
function switchRoot(r: ReturnType<typeof render>) {
  act(() => {
    useWorkspaceStore.getState().setRoot('/other');
    r.rerender(<FolderTree key="/other" root="/other" />);
  });
}

describe('粘贴在途时换文件夹', () => {
  it('复制粘贴单文件,copy 在途 → 换到 /other → copy 完成:新根下不应打开旧根的粘贴结果', async () => {
    const r = await mountClicked('/work/b.txt');
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useExplorerClipboardStore.setState({ kind: 'copy', paths: ['/work/a.txt'] });
    const g = gate();
    h.copyGate = g.promise;
    act(() => {
      fireEvent.keyDown(row(r.container, '/work/b.txt')!, { key: 'v', code: 'KeyV', metaKey: true });
    });
    await waitFor(() => expect(coApi.fs.copy).toHaveBeenCalled());
    switchRoot(r);
    await settle(50);
    expect(tabPaths()).toEqual([]);
    g.open();
    await settle(200);
    expect(tabPaths()).toEqual([]);
  });
});

describe('新建文件在途时换文件夹', () => {
  it('createFile 在途 → 换根 → 完成:新根下不应打开旧根的新文件', async () => {
    const r = await mountClicked('/work/b.txt');
    useEditorStore.setState({ tabs: [], activeTabId: null });
    act(() => requestExplorer({ kind: 'create', type: 'file' }));
    const input = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('input[placeholder]');
      expect(el).not.toBeNull();
      return el!;
    });
    const g = gate();
    h.createGate = g.promise;
    act(() => {
      fireEvent.change(input, { target: { value: 'new.ts' } });
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(coApi.fs.createFile).toHaveBeenCalled());
    switchRoot(r);
    await settle(50);
    g.open();
    await settle(200);
    expect(tabPaths()).toEqual([]);
  });
});

describe('重命名输入框开着时条目被外部删除', () => {
  it('输入框随行消失后,树的键盘操作应恢复(不卡在重命名态);同名文件重新出现不应带着重命名框', async () => {
    const r = await mountClicked('/work/b.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    key(row(r.container, '/work/b.txt')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'renamed.txt' } });
    });
    // 外部删除 b.txt
    removeEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect(row(r.container, '/work/b.txt')).toBeNull();
    expect(r.container.querySelector('input')).toBeNull();
    // 键盘:点 c.txt 后按 Delete(confirmDelete=false → 直接 trash)
    act(() => {
      fireEvent.click(row(r.container, '/work/c.txt')!);
    });
    await settle(50);
    key(row(r.container, '/work/c.txt')!, { key: 'Delete', code: 'Delete' });
    await settle(100);
    const trashCalls = vi.mocked(coApi.fs.trash).mock.calls.map((c) => c[0]);
    // 同名文件外部重新出现
    addEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    const inp = r.container.querySelector('input');
    expect(trashCalls).toEqual(['/work/c.txt']);
    expect(inp).toBeNull();
  });
});

describe('重命名态不转移到之后同路径的新文件', () => {
  it('同名文件重新出现 → 没有重命名框,不会把新文件改名', async () => {
    const r = await mountClicked('/work/b.txt');
    await waitFor(() => expect(h.cb).not.toBeNull());
    key(row(r.container, '/work/b.txt')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = r.container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    act(() => {
      fireEvent.change(input, { target: { value: 'renamed.txt' } });
    });
    removeEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    addEntry('/work/b.txt');
    act(() => h.cb!('/work'));
    await settle(400);
    expect(row(r.container, '/work/b.txt')).not.toBeNull();
    expect(r.container.querySelector('input')).toBeNull();
    expect(vi.mocked(coApi.fs.rename).mock.calls).toEqual([]);
  });
});
