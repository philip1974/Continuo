// @vitest-environment jsdom
// BDD: explorer-watch / 首次展开 /work/a 时目录加载器对它发出了两次读取(第一次读完写入缓存后又读一次,此时它已有缓存、不在「读取中」集合里),
// 第二次读取在途期间 /work/a 被外部整个替换(事件只落在父目录并点名 a)→ 点名刷新读到并显示了新内容,但替换前发出的那次读取迟到落地后又写回旧列表,
// 旧子项成为最终内容。期望:最终显示替换后的内容(同 6d8788d25「读取在途时被替换 → 读完再刷」;VSCode explorerService 已解析目录被替换即重新解析,
// 刷新在途时到达的事件在其结束后再跑一轮,不让早于变更的读取结果成为最终内容)。(边界审计第 236 轮)
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { TreeInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useWorkspaceStore } from '../../stores/workspace.store';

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

describe('FolderTree · 展开后目录被整个替换,替换前发出的那次读取迟到', () => {
  it('首次展开 /work/a 后它被替换 → 替换前发出、迟到的旧列表落地后,最终显示新内容', async () => {
    await mountLoaded([]);
    // /work/a 的第 1 次读取立即返回,其后发出的(替换之前)读取挂起
    let n = 0;
    let resolveLate!: () => void;
    const late = new Promise<void>((r) => (resolveLate = r));
    vi.mocked(coApi.fs.listDir).mockImplementation((async (p: string) => {
      const snapshot = fsTree.get(p) ?? [];
      if (p === '/work/a' && ++n === 2) await late;
      return { ok: true, data: snapshot };
    }) as never);
    act(() => tree().getItemInstance('/work/a').expand());
    await waitFor(() => expect(listed('/work/a')).toBe(2));
    replaceDirA();
    await settle();
    await act(async () => resolveLate());
    await settle();
    expect(ids()).toContain('/work/a/new.ts');
    expect(ids()).not.toContain('/work/a/old.ts');
  });
});
