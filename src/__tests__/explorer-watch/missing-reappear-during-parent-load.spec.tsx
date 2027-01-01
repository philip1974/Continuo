// BDD: explorer-watch / 被记为「已知不存在」的展开路径在自己被读到时补装 watcher(边界审计第 174 轮)
// @vitest-environment jsdom
// r174a 缺陷规范:持久化的展开路径 P 首次 watchDir 返回「找不到」(记为已知不存在),此时父目录的 listDir 还在途;
// 其间 P 被创建 → 父目录列表含 P、P 不被剪除、展开并显示内容,但没有 watcher,之后展开 / 折叠别的目录也不再重试
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const fsTree = new Map<string, FileEntry[]>();
type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  cb: null as null | ((p: string, files?: readonly string[], changeOnly?: boolean) => void),
  files: new Set<string>(),
  watched: new Map<string, number>(),
  tree: null as null | Map<string, unknown>,
  gate: null as null | { path: string; promise: Promise<void> },
}));
h.tree = fsTree;
const dir = (p: string): FileEntry => ({ path: p, name: p.slice(p.lastIndexOf('/') + 1), isDirectory: true });
const file = (p: string): FileEntry => ({ path: p, name: p.slice(p.lastIndexOf('/') + 1), isDirectory: false });
function resetTree(): void {
  fsTree.clear();
  h.files.clear();
  h.watched.clear();
  fsTree.set('/work', [dir('/work/a'), dir('/work/b')]);
  fsTree.set('/work/a', []);
  fsTree.set('/work/b', [dir('/work/b/c')]);
  fsTree.set('/work/b/c', []);
}
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        if (h.gate && h.gate.path === p) await h.gate.promise; // 读盘在途:放行后才读「磁盘」
        if (h.files.has(p)) return { ok: false, code: 'FS_NOT_DIRECTORY', message: 'ENOTDIR' };
        const data = h.tree!.get(p);
        return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' } : { ok: true, data };
      }),
      move: vi.fn(), copy: vi.fn(), trash: vi.fn(async () => ({ ok: true, data: undefined })), deletePermanently: vi.fn(), reveal: vi.fn(),
      watchDir: vi.fn(async (p: string) => {
        if (h.files.has(p)) return { ok: false, code: 'FS_NOT_DIRECTORY', message: 'ENOTDIR' };
        if (!h.tree!.has(p)) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        h.watched.set(p, (h.watched.get(p) ?? 0) + 1);
        return { ok: true };
      }),
      unwatchDir: vi.fn(async (p: string) => { const n = (h.watched.get(p) ?? 0) - 1; if (n <= 0) h.watched.delete(p); else h.watched.set(p, n); return { ok: true }; }),
      onDirChanged: vi.fn((cb: DirChangedCb) => { h.cb = cb; return vi.fn(); }),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/announce', () => ({ announce: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () => Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({ useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }) }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key === 'explorer.confirmDelete' ? false : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;
const settle = (ms = 400) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const P = '/work/b/c/p';
const snap = (c: HTMLElement) => ({
  expanded: useExplorerStore.getState().expandedPaths.has(P),
  rowP: row(c, P) !== null,
  rowChild: row(c, `${P}/f.ts`) !== null,
  watched: h.watched.has(P),
  watchCalls: vi.mocked(coApi.fs.watchDir).mock.calls.filter((x) => x[0] === P).length,
});
function createP(): void {
  h.files.delete(P);
  fsTree.set('/work/b/c', [dir(P)]);
  fsTree.set(P, [file(`${P}/f.ts`)]);
}

beforeEach(() => { resetTree(); h.gate = null; h.cb = null; vi.mocked(coApi.fs.watchDir).mockClear(); });
afterEach(() => { cleanup(); useExplorerStore.setState({ expandedPaths: new Set() }); });



describe('已知不存在的展开路径:父目录读盘在途期间它出现了', () => {
  it('父目录加载出它(仍展开、显示内容)后必须有 watcher', async () => {
    let open!: () => void;
    h.gate = { path: '/work/b/c', promise: new Promise<void>((r) => { open = r; }) };
    useExplorerStore.setState({ expandedPaths: new Set(['/work/b', '/work/b/c', P]) });
    const r = render(<FolderTree root="/work" />);
    await waitFor(() => expect(h.cb).not.toBeNull());
    await settle();
    // watchDir(P) 已返回找不到;c 的 listDir 在途
    expect(snap(r.container).watchCalls).toBe(1);
    expect(h.watched.has(P)).toBe(false);
    createP();
    open();
    h.gate = null;
    await settle();
    // P 没被剪除、展开着、内容显示着
    expect(snap(r.container)).toMatchObject({ expanded: true, rowP: true, rowChild: true });
    // 用户再展开一个不相干的目录(修复前的实现在这次 diff 会重试)
    act(() => { fireEvent.click(row(r.container, '/work/a')!); });
    await settle();
    expect(h.watched.has(P)).toBe(true);
  }, 30000);
});
