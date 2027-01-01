// @vitest-environment jsdom
// BDD: explorer-tree / 「刷新资源管理器」后 DOM 焦点回到原焦点行(边界审计第 181 轮)
// 「刷新资源管理器」(refreshAll:invalidate 根与全部展开目录)的各目录读取先后返回(各是一次 IPC)时,先返回的那次重建树,仍在读取的
// 目录下的行暂时卸载 —— DOM 焦点原在其中一行上时掉到 body(焦点修正 effect 对「父目录正在重新读取」刻意等读完)。读完后行重新
// 出现,却没有把 DOM 焦点还回去:此后 ↓ / Delete / F2 / ⌘C / ⌘V 全部落在 body 上不生效(无误操作,只是被丢),直到再点一次树。
// 各目录同一时刻返回 / 同一轮微任务返回时行不卸载(对照)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { TreeInstance } from '@headless-tree/core';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { requestExplorer } from '../../panels/Explorer/explorer-requests';

const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/a', name: 'a', isDirectory: true },
      { path: '/work/a.md', name: 'a.md', isDirectory: false },
    ],
  ],
  ['/work/a', [{ path: '/work/a/x.ts', name: 'x.ts', isDirectory: false }]],
]);
const hoisted = vi.hoisted(() => ({ tree: null as unknown, latency: new Map<string, number>() }));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      // IPC 往返:各目录各自返回
      listDir: vi.fn(async (p: string) => {
        const ms = hoisted.latency.get(p);
        if (ms !== undefined) await new Promise<void>((r) => setTimeout(r, ms));
        return { ok: true, data: fsTree.get(p) ?? [] };
      }),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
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
// 没有布局:所有行都渲染
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (o: { count: number }) => ({
    getTotalSize: () => o.count * 22,
    getVirtualItems: () => Array.from({ length: o.count }, (_, index) => ({ index, start: index * 22, size: 22, key: index })),
    scrollToIndex: () => undefined,
    measureElement: () => undefined,
  }),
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

import { FolderTree } from '../../panels/Explorer/FolderTree';

const tree = () => hoisted.tree as TreeInstance<FileEntry>;
const ids = () => tree().getItems().map((i) => i.getId());
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 250)));
/** 分步等待:每步一个 act(act 结束才提交渲染 —— 真实环境里两次 IPC 回执之间 React 会渲染)。 */
async function settleStepwise() {
  for (let i = 0; i < 8; i++) await act(() => new Promise<void>((r) => setTimeout(r, 15)));
  await settle();
}
const focusedLabel = () => {
  const el = document.activeElement;
  return el?.getAttribute('role') === 'treeitem' ? el.getAttribute('aria-label') : (el?.tagName ?? null);
};

async function mountAndFocus(id: string) {
  useExplorerStore.setState({ expandedPaths: new Set(['/work/a']) });
  render(<FolderTree root="/work" />);
  await waitFor(() => expect(ids()).toContain('/work/a/x.ts'));
  await settle();
  const el = tree().getItemInstance(id).getElement() as HTMLElement;
  act(() => {
    el.click();
    el.focus();
  });
  await settle();
}

beforeEach(() => {
  hoisted.tree = null;
  hoisted.latency.clear();
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' } as never);
});
afterEach(() => {
  cleanup();
});

describe('FolderTree ·「刷新资源管理器」后 DOM 焦点仍在原来的行上', () => {
  it.each([
    ['展开目录里的文件,该目录后读完', '/work/a/x.ts', 'x.ts', 20, 60],
    ['展开目录里的文件,根后读完', '/work/a/x.ts', 'x.ts', 60, 20],
    ['根下的文件,根后读完', '/work/a.md', 'a.md', 60, 20],
  ])('焦点在%s → 刷新读完后焦点仍在该行(不留在 body)', async (_kind, id, label, rootMs, dirMs) => {
    await mountAndFocus(id);
    expect(focusedLabel()).toBe(label);
    hoisted.latency.set('/work', rootMs).set('/work/a', dirMs);
    act(() => requestExplorer({ kind: 'refresh' }));
    await settleStepwise();
    expect(ids()).toContain(id); // 已读完,行回来了
    expect(tree().getState().focusedItem).toBe(id);
    expect(focusedLabel()).toBe(label);
  });

  it('对照:各目录同一时刻返回(行未被卸载)→ 焦点不动', async () => {
    await mountAndFocus('/work/a/x.ts');
    hoisted.latency.set('/work', 40).set('/work/a', 40);
    act(() => requestExplorer({ kind: 'refresh' }));
    await settleStepwise();
    expect(focusedLabel()).toBe('x.ts');
  });
});
