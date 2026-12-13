// @vitest-environment jsdom
// 已加载(展开中或已折叠)的目录被删除 / 移走 / 换成文件(外部 rm、mv、git checkout,或资源管理器内移到废纸篓):
// watcher 事件点名该目录(父目录事件的文件名、它自己的 watcher、其下子项事件)触发的重读遇「找不到 / 不是目录」→
// 静默作废该路径(缓存、展开状态、错误记录)并刷新父目录 —— 不 toast、不播报、不出错误行(VSCode explorerService
// DELETED 只从父节点摘除,不重新解析已删除的目录)。用户主动展开时的真实读取失败照常报错。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const fsTree = new Map<string, FileEntry[]>();
function resetTree(): void {
  fsTree.clear();
  fsTree.set('/work', [
    { path: '/work/a', name: 'a', isDirectory: true },
    { path: '/work/b', name: 'b', isDirectory: true },
  ]);
  fsTree.set('/work/a', [{ path: '/work/a/sub', name: 'sub', isDirectory: true }]);
  fsTree.set('/work/a/sub', [{ path: '/work/a/sub/x.ts', name: 'x.ts', isDirectory: false }]);
  fsTree.set('/work/b', []);
}
type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  cb: null as null | ((p: string, files?: readonly string[], changeOnly?: boolean) => void),
  presenceCb: null as null | ((p: string) => void),
  notifyError: vi.fn(),
  announce: vi.fn(),
  // 不是目录的路径(目录被换成同名文件)
  files: new Set<string>(),
  // 读取失败(权限)的目录
  denied: new Set<string>(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        if (h.denied.has(p)) return { ok: false, code: 'FS_DENIED', message: `EACCES: permission denied, opendir '${p}'` };
        if (h.files.has(p)) return { ok: false, code: 'FS_NOT_DIRECTORY', message: `ENOTDIR: not a directory, scandir '${p}'` };
        const data = fsTree.get(p);
        return data === undefined
          ? { ok: false, code: 'FS_NOT_FOUND', message: `ENOENT: no such file or directory, scandir '${p}'` }
          : { ok: true, data };
      }),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      deletePermanently: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cb = cb;
        return vi.fn();
      }),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn((cb: (p: string) => void) => {
        h.presenceCb = cb;
        return vi.fn();
      }),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { error: h.notifyError, info: vi.fn(), warn: vi.fn(), success: vi.fn() },
}));
vi.mock('@/lib/announce', () => ({ announce: h.announce }));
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key === 'explorer.confirmDelete' ? false : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;
const listed = (p: string) => vi.mocked(coApi.fs.listDir).mock.calls.filter((c) => c[0] === p).length;
// 越过 useFsWatcher 的 100ms per-path debounce 与随后的异步读取 / 重建
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 300)));
const ERROR_ROW = /无法读取此文件夹|Unable to read this folder/;

async function mountLoaded(expanded: string[], collapse: string[] = []) {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(h.cb).not.toBeNull());
  for (const p of expanded) await waitFor(() => expect(listed(p)).toBeGreaterThan(0));
  await settle();
  // 展开后折叠:子项缓存仍在(已加载的折叠目录)
  for (const p of collapse) {
    act(() => {
      fireEvent.click(row(r.container, p)!);
    });
  }
  await settle();
  return r;
}

function removeA(): void {
  fsTree.delete('/work/a');
  fsTree.delete('/work/a/sub');
  fsTree.set('/work', [{ path: '/work/b', name: 'b', isDirectory: true }]);
}

function expectSilent(container: HTMLElement): void {
  expect(h.notifyError).not.toHaveBeenCalled();
  expect(h.announce).not.toHaveBeenCalled();
  expect(container.textContent).not.toMatch(ERROR_ROW);
}

beforeEach(() => {
  resetTree();
  h.cb = null;
  h.presenceCb = null;
  h.files = new Set();
  h.denied = new Set();
  h.notifyError.mockClear();
  h.announce.mockClear();
  vi.mocked(coApi.fs.listDir).mockClear();
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
});

afterEach(() => {
  cleanup();
});

describe('FolderTree · 已加载的目录被删除 / 移走', () => {
  it('已折叠(子项已缓存)的目录被外部删除 / 移走:父目录事件点名它 → 不 toast、不播报,父目录不再列出它', async () => {
    const r = await mountLoaded(['/work/a'], ['/work/a']);
    removeA();
    act(() => h.cb!('/work', ['a'], false));
    await settle();
    await waitFor(() => expect(row(r.container, '/work/a')).toBeNull());
    expectSilent(r.container);
  });

  it('展开中的目录(含展开的子目录)被外部删除:各级事件点名 → 不播报、无错误行,展开状态一并移除', async () => {
    const r = await mountLoaded(['/work/a', '/work/a/sub']);
    removeA();
    act(() => {
      h.cb!('/work/a/sub', ['x.ts'], false);
      h.cb!('/work/a', ['sub'], false);
      h.cb!('/work/a', undefined, false);
      h.cb!('/work', ['a'], false);
    });
    await settle();
    await waitFor(() => expect(row(r.container, '/work/a')).toBeNull());
    await settle();
    expectSilent(r.container);
    const expanded = useExplorerStore.getState().expandedPaths;
    expect(expanded.has('/work/a')).toBe(false);
    expect(expanded.has('/work/a/sub')).toBe(false);
  });

  it('已加载的目录被换成同名文件(不是目录)→ 不报错,父目录刷新后显示为文件', async () => {
    const r = await mountLoaded(['/work/a']);
    fsTree.delete('/work/a');
    h.files.add('/work/a');
    fsTree.set('/work', [
      { path: '/work/a', name: 'a', isDirectory: false },
      { path: '/work/b', name: 'b', isDirectory: true },
    ]);
    act(() => h.cb!('/work', ['a'], true));
    await settle();
    expectSilent(r.container);
    expect(useExplorerStore.getState().expandedPaths.has('/work/a')).toBe(false);
    await waitFor(() => expect(row(r.container, '/work/a')?.getAttribute('aria-expanded') ?? null).toBeNull());
  });

  it('资源管理器内移到废纸篓已加载的目录 → 之后点名它的事件不再读取它,不报错', async () => {
    const r = await mountLoaded(['/work/a'], ['/work/a']);
    act(() => {
      fireEvent.click(row(r.container, '/work/a')!);
    });
    await waitFor(() => expect(row(r.container, '/work/a')!.getAttribute('tabindex')).toBe('0'));
    removeA();
    act(() => {
      fireEvent.keyDown(row(r.container, '/work/a')!, { key: 'Delete', code: 'Delete' });
    });
    await waitFor(() => expect(coApi.fs.trash).toHaveBeenCalled());
    await settle();
    const before = listed('/work/a');
    act(() => h.cb!('/work', ['a'], false));
    await settle();
    expect(listed('/work/a')).toBe(before);
    expectSilent(r.container);
  });

  it('根所在卷卸载(根及其下全部读不到)再挂回:卸载期间子目录不报错,展开状态保留,挂回后展开的子目录照常显示', async () => {
    const r = await mountLoaded(['/work/a', '/work/a/sub']);
    const saved = new Map(fsTree);
    fsTree.clear();
    // 卸载:子孙目录的 watcher 先报(从深到浅),最后才到根
    act(() => {
      h.cb!('/work/a/sub', undefined, false);
      h.cb!('/work/a', undefined, false);
    });
    await settle();
    act(() => h.cb!('/work', undefined, false));
    await settle();
    await waitFor(() => expect(r.container.textContent).toMatch(ERROR_ROW));
    expect(h.notifyError).not.toHaveBeenCalled();
    let expanded = useExplorerStore.getState().expandedPaths;
    expect(expanded.has('/work/a')).toBe(true);
    expect(expanded.has('/work/a/sub')).toBe(true);
    // 挂回:根存在性变化 → 整树刷新
    for (const [k, v] of saved) fsTree.set(k, v);
    act(() => h.presenceCb!('/work'));
    await settle();
    await waitFor(() => expect(row(r.container, '/work/a/sub/x.ts')).not.toBeNull());
    expanded = useExplorerStore.getState().expandedPaths;
    expect(expanded.has('/work/a')).toBe(true);
    expect(expanded.has('/work/a/sub')).toBe(true);
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('其它读取失败(拒绝访问)照常报告:展开着的目录后台刷新失败仍播报并显示错误行', async () => {
    const r = await mountLoaded(['/work/a']);
    h.denied.add('/work/a');
    act(() => h.cb!('/work/a', undefined, false));
    await waitFor(() => expect(h.announce).toHaveBeenCalled());
    await waitFor(() => expect(r.container.textContent).toMatch(ERROR_ROW));
  });
});
