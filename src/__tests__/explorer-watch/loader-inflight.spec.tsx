// BDD: explorer-watch / loader 读取在途时到达的刷新请求不丢:读完后再刷一次(边界审计第 174 轮)
// @vitest-environment jsdom
// 第 174 轮 B 线:目录经 loader 读取在途(首次展开 / 标题栏「刷新」)时到达的 dir-changed 被丢掉,迟到的旧列表成为最终内容。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { TreeInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

const fsTree = new Map<string, FileEntry[]>();
const X: FileEntry = { path: '/work/a/x.ts', name: 'x.ts', isDirectory: false };
const NEW: FileEntry = { path: '/work/a/new.ts', name: 'new.ts', isDirectory: false };
const ROOT_OLD: FileEntry[] = [
  { path: '/work/a', name: 'a', isDirectory: true },
  { path: '/work/a.md', name: 'a.md', isDirectory: false },
];
const ROOT_NEW: FileEntry[] = [...ROOT_OLD, { path: '/work/z.md', name: 'z.md', isDirectory: false }];
function resetFs(): void {
  fsTree.clear();
  fsTree.set('/work', ROOT_OLD);
  fsTree.set('/work/a', [X]);
}
const hoisted = vi.hoisted(() => ({ cb: null as null | ((p: string) => void), tree: null as unknown }));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: (p: string) => void) => {
        hoisted.cb = cb;
        return vi.fn();
      }),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@headless-tree/react', async (importOriginal) => {
  const m = await importOriginal<typeof import('@headless-tree/react')>();
  return {
    ...m,
    useTree: (config: Parameters<typeof m.useTree>[0]) => {
      const t = m.useTree(config);
      hoisted.tree = t;
      return t;
    },
  };
});
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const tree = () => hoisted.tree as TreeInstance<FileEntry>;
const listed = (p: string) => vi.mocked(coApi.fs.listDir).mock.calls.filter((c) => c[0] === p).length;
const ids = () => tree().getItems().map((i) => i.getId());
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 250)));

async function mountLoaded(expanded: string[] = []) {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  render(<FolderTree root="/work" />);
  await waitFor(() => expect(hoisted.cb).not.toBeNull());
  for (const p of ['/work', ...expanded]) await waitFor(() => expect(listed(p)).toBeGreaterThan(0));
  await settle();
}

// 下一次 listDir(p) 挂起,返回放行函数(放行时给出「发起那一刻」读到的旧列表)
function deferNextList(p: string) {
  let resolve!: (entries: FileEntry[]) => void;
  const gate = new Promise<FileEntry[]>((r) => (resolve = r));
  const impl = vi.mocked(coApi.fs.listDir).getMockImplementation()!;
  let used = false;
  vi.mocked(coApi.fs.listDir).mockImplementation((async (path: string, ...rest: unknown[]) => {
    if (!used && path === p) {
      used = true;
      return { ok: true, data: await gate };
    }
    return (impl as (...a: unknown[]) => unknown)(path, ...rest);
  }) as never);
  return (entries: FileEntry[]) => act(async () => resolve(entries));
}

beforeEach(() => {
  resetFs();
  hoisted.cb = null;
  hoisted.tree = null;
  vi.mocked(coApi.fs.listDir).mockReset();
  vi.mocked(coApi.fs.listDir).mockImplementation((async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })) as never);
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' } as never);
});
afterEach(() => {
  cleanup();
});

describe('FolderTree · loader 读取在途时的 dir-changed', () => {
  it('首次展开在途:期间目录里新建了文件(dir-changed 已到)→ 迟到的旧列表落地后,树最终应含新文件', async () => {
    await mountLoaded();
    const release = deferNextList('/work/a');
    act(() => tree().getItemInstance('/work/a').expand());
    await waitFor(() => expect(listed('/work/a')).toBe(1));
    // 读取在途时磁盘变了,watcher 事件先于迟到的读取结果到达
    fsTree.set('/work/a', [NEW, X]);
    act(() => hoisted.cb!('/work/a'));
    await settle();
    await release([X]); // 发起那一刻读到的旧列表
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
  });

  it('「刷新资源管理器」在途:期间展开目录里新建了文件 → 最终应含新文件', async () => {
    await mountLoaded(['/work/a']);
    const release = deferNextList('/work/a');
    const before = listed("/work/a");
    act(() => requestExplorer({ kind: "refresh" }));
    await waitFor(() => expect(listed("/work/a")).toBe(before + 1));
    fsTree.set('/work/a', [NEW, X]);
    act(() => hoisted.cb!('/work/a'));
    await settle();
    await release([X]);
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
  });

  it('「刷新资源管理器」在途:期间根目录新建了文件 → 最终应含新文件', async () => {
    await mountLoaded();
    const release = deferNextList('/work');
    const before = listed('/work');
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(listed('/work')).toBe(before + 1));
    fsTree.set('/work', ROOT_NEW);
    act(() => hoisted.cb!('/work'));
    await settle();
    await release(ROOT_OLD);
    await settle();
    expect(ids()).toContain('/work/z.md');
  });

  it('对照:读取不在途时同样的事件 → 新文件出现', async () => {
    await mountLoaded(['/work/a']);
    fsTree.set('/work/a', [NEW, X]);
    act(() => hoisted.cb!('/work/a'));
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
  });
});
