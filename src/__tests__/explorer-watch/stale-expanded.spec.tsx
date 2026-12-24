// @vitest-environment jsdom
// BDD: explorer-watch / 已不存在的持久化展开路径不在每次展开 / 折叠时重发 watchDir(边界审计第 172 轮)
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
      watchDir: vi.fn(async (p: string) => (/gone/.test(p) ? { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' } : { ok: true })),
      unwatchDir: vi.fn(async (p: string) => (/gone/.test(p) ? { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' } : { ok: true })),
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
const settle = (ms = 300) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const calls = (fn: unknown, re: RegExp) => vi.mocked(fn as typeof coApi.fs.watchDir).mock.calls.filter((c) => re.test(String(c[0]))).length;

beforeEach(() => { resetTree(); h.cb = null; vi.mocked(coApi.fs.watchDir).mockClear(); vi.mocked(coApi.fs.listDir).mockClear(); });
afterEach(() => { cleanup(); useExplorerStore.setState({ expandedPaths: new Set() }); });

describe('r172b 持久化展开集合里已不存在的目录', () => {
  for (const kind of ['collapsed'] as const) {
    it(`${kind}: 每次展开 / 折叠别的目录不应对每个不存在的展开路径重发 watchDir`, async () => {
      const N = 2000;
      const stale = Array.from({ length: N }, (_, i) => `/work/b/gone${i}`);
      useExplorerStore.setState({ expandedPaths: new Set(stale) });
      const r = render(<FolderTree root="/work" />);
      await waitFor(() => expect(h.cb).not.toBeNull());
      await settle(500);
      const atMount = { watch: calls(coApi.fs.watchDir, /gone/), list: calls(coApi.fs.listDir, /gone/), left: [...useExplorerStore.getState().expandedPaths].filter((p) => /gone/.test(p)).length };
      const per: number[] = [];
      for (let i = 0; i < 3; i++) {
        vi.mocked(coApi.fs.watchDir).mockClear();
        act(() => { fireEvent.click(row(r.container, '/work/a')!); });
        await settle(200);
        per.push(calls(coApi.fs.watchDir, /gone/));
      }
      expect(atMount.list).toBe(0);
      expect(per).toEqual([0, 0, 0]);
    }, 60000);
  }

  it('展开它们的父目录时再试一次(至多一次),之后不再重发', async () => {
    const N = 50;
    useExplorerStore.setState({ expandedPaths: new Set(Array.from({ length: N }, (_, i) => `/work/b/gone${i}`)) });
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(h.cb).not.toBeNull());
    await settle(300);
    vi.mocked(coApi.fs.watchDir).mockClear();
    act(() => { fireEvent.click(row(r.container, '/work/b')!); });
    await settle(300);
    const onParent = calls(coApi.fs.watchDir, /gone/);
    expect(onParent).toBeLessThanOrEqual(N);
    vi.mocked(coApi.fs.watchDir).mockClear();
    act(() => { fireEvent.click(row(r.container, '/work/a')!); });
    await settle(200);
    expect(calls(coApi.fs.watchDir, /gone/)).toBe(0);
  }, 60000);
});
