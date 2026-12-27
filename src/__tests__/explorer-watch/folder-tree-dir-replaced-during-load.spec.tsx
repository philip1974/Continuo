// @vitest-environment jsdom
// BDD: explorer-watch / 目录经 loader 读取在途(「刷新资源管理器」或首次展开)时被外部整个替换(`mv 新目录 a`、git checkout),
// 事件只落在父目录并点名该目录 → 迟到的旧列表落地后,树最终应显示替换后的内容(不留已不存在的旧子项)。
// 依据:VSCode explorerService 对已解析 / 解析中的目录收到 DELETED/ADDED 时重新解析,刷新在途时到达的事件在其结束后再跑一轮;
// 此处现状:useFsWatcher 的「点名已加载目录」判定按子项缓存是否存在,读取在途时缓存为空 → 事件被丢,旧列表成为最终内容。(边界审计第 235 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { TreeInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

const fsTree = new Map<string, FileEntry[]>();
const ROOT: FileEntry[] = [
  { path: '/work/a', name: 'a', isDirectory: true },
  { path: '/work/b.md', name: 'b.md', isDirectory: false },
];
const OLD: FileEntry = { path: '/work/a/old.ts', name: 'old.ts', isDirectory: false };
const NEW: FileEntry = { path: '/work/a/new.ts', name: 'new.ts', isDirectory: false };
const hoisted = vi.hoisted(() => ({
  cb: null as null | ((p: string, files?: string[], changeOnly?: boolean) => void),
  tree: null as unknown,
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: (p: string, files?: string[], changeOnly?: boolean) => void) => {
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

// 下一次 listDir(p) 挂起,返回放行函数(放行时给出发起那一刻读到的旧列表)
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

async function mountLoaded(expanded: string[]) {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  render(<FolderTree root="/work" />);
  await waitFor(() => expect(hoisted.cb).not.toBeNull());
  for (const p of ['/work', ...expanded]) await waitFor(() => expect(listed(p)).toBeGreaterThan(0));
  await settle();
}

// 外部把 /work/a 整个换成另一个目录(rename 进来):父目录列表不变,事件只落在 /work 并点名 a
function replaceDirA() {
  fsTree.set('/work/a', [NEW]);
  act(() => hoisted.cb!('/work', ['a'], false));
}

beforeEach(() => {
  fsTree.clear();
  fsTree.set('/work', ROOT);
  fsTree.set('/work/a', [OLD]);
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

describe('FolderTree · 读取在途时目录被整个替换(事件只点名父目录下的该目录)', () => {
  it('对照:读取不在途时替换 → 显示新内容', async () => {
    await mountLoaded(['/work/a']);
    replaceDirA();
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
    expect(ids()).not.toContain('/work/a/old.ts');
  });

  it('「刷新资源管理器」读取 /work/a 在途时它被替换 → 旧列表迟到落地后,最终显示新内容', async () => {
    await mountLoaded(['/work/a']);
    const release = deferNextList('/work/a');
    const before = listed('/work/a');
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(listed('/work/a')).toBe(before + 1));
    replaceDirA();
    await settle();
    await release([OLD]);
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
    expect(ids()).not.toContain('/work/a/old.ts');
  });

  it('首次展开 /work/a 读取在途时它被替换 → 旧列表迟到落地后,最终显示新内容', async () => {
    await mountLoaded([]);
    const release = deferNextList('/work/a');
    act(() => tree().getItemInstance('/work/a').expand());
    await waitFor(() => expect(listed('/work/a')).toBe(1));
    replaceDirA();
    await settle();
    await release([OLD]);
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
    expect(ids()).not.toContain('/work/a/old.ts');
  });
});
