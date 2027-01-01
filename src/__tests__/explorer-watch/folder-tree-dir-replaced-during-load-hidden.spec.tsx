// @vitest-environment jsdom
// BDD: explorer-watch / 「刷新资源管理器」读取 /work/a 在途时资源管理器被隐藏(切到搜索等别的侧栏视图),隐藏期间 /work/a 被外部整个替换
// (事件只落在父目录并点名 a),旧列表随后迟到落地;资源管理器再显示后,树应显示替换后的内容。现状:隐藏期间点名在途目录的刷新按「未加载」丢弃、
// 不记入待刷新,再显示时只重读父目录(列表不变)→ 旧子项成为最终内容(同 6d8788d25 的可见路径;VSCode 隐藏期间的文件事件在视图再显示时照样生效)。(边界审计第 236 轮)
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
import { ExplorerVisibleContext } from '../../panels/Explorer/visibility';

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

describe('FolderTree · 资源管理器隐藏期间读取在途的目录被整个替换', () => {
  it('刷新读取 /work/a 在途、资源管理器隐藏期间它被替换 → 再显示后最终显示新内容', async () => {
    useExplorerStore.setState({ expandedPaths: new Set(['/work/a']) });
    const el = (v: boolean) => <ExplorerVisibleContext.Provider value={v}><FolderTree root="/work" /></ExplorerVisibleContext.Provider>;
    const view = render(el(true));
    await waitFor(() => expect(hoisted.cb).not.toBeNull());
    for (const p of ['/work', '/work/a']) await waitFor(() => expect(listed(p)).toBeGreaterThan(0));
    await settle();
    const release = deferNextList('/work/a');
    const before = listed('/work/a');
    act(() => requestExplorer({ kind: 'refresh' }));
    await waitFor(() => expect(listed('/work/a')).toBe(before + 1));
    view.rerender(el(false));
    replaceDirA();
    await settle();
    await release([OLD]);
    await settle();
    view.rerender(el(true));
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
    expect(ids()).not.toContain('/work/a/old.ts');
  });
});
