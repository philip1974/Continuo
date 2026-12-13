// @vitest-environment jsdom
// 拖放落点高亮跟随实际落点(VSCode explorerViewer.ts FileDragAndDrop.onDragOver:文件目标 bubble Up 到父文件夹,
// 文件夹目标 bubble Down —— 反馈画在落点文件夹行及其可见子项整块;落点是根 → 整个列表)。
// 此前经过文件行时只高亮该文件行,实际落点却是父目录。树内拖动与 Finder 拖入同。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const listing: Record<string, FileEntry[]> = {
  '/work': [
    { path: '/work/dir', name: 'dir', isDirectory: true },
    { path: '/work/f0.ts', name: 'f0.ts', isDirectory: false },
    { path: '/work/f1.ts', name: 'f1.ts', isDirectory: false },
  ],
  '/work/dir': [
    { path: '/work/dir/c.ts', name: 'c.ts', isDirectory: false },
    { path: '/work/dir/d.ts', name: 'd.ts', isDirectory: false },
  ],
};

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: listing[p] ?? [] })),
      move: vi.fn(),
      copy: vi.fn(),
      trash: vi.fn(),
      reveal: vi.fn(),
      writeBinary: vi.fn(async () => ({ ok: true })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => {
  const editorFile = { openFileByPath: async () => ({ ok: true }) };
  return { useEditorFile: () => editorFile };
});
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';

const ROWS = ['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts', '/work/f0.ts', '/work/f1.ts'];
const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[role=treeitem][title="${p}"]`) as HTMLElement;
const DROP = 'bg-accent/30';
const highlighted = (container: HTMLElement) =>
  ROWS.filter((p) => row(container, p).className.split(' ').includes(DROP));
const treeHighlighted = (container: HTMLElement) =>
  (container.querySelector('.overflow-auto') as HTMLElement).className.split(' ').includes(DROP);
const filesDT = () => ({ types: ['Files'], items: [], files: [], effectAllowed: 'all' });

beforeEach(() => {
  useExplorerStore.setState({ expandedPaths: new Set(['/work/dir']) });
});
afterEach(() => cleanup());

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/dir/d.ts')).not.toBeNull());
  return r;
}

describe('Finder 拖入:高亮落点文件夹行 + 其可见子项', () => {
  it('经过子目录里的文件 → 父文件夹行与它的子项整块高亮(不是只高亮该文件)', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragEnter(row(container, '/work/dir/c.ts'), { dataTransfer: filesDT() });
    });
    expect(highlighted(container)).toEqual(['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts']);
  });

  it('经过文件夹 → 该文件夹与其可见子项', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragEnter(row(container, '/work/dir'), { dataTransfer: filesDT() });
    });
    expect(highlighted(container)).toEqual(['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts']);
  });

  it('经过根下的文件 → 落点是根:不单独高亮任何行(整面板落点层已覆盖)', async () => {
    const { container } = await mount();
    act(() => {
      fireEvent.dragEnter(row(container, '/work/f1.ts'), { dataTransfer: filesDT() });
    });
    expect(highlighted(container)).toEqual([]);
    expect(container.querySelector('.border-dashed')).not.toBeNull();
  });
});

describe('树内拖动:高亮落点文件夹行 + 其可见子项;根 → 整树', () => {
  const dragFrom = (container: HTMLElement, p: string) =>
    act(() => {
      fireEvent.dragStart(row(container, p), { dataTransfer: { setData: () => {}, setDragImage: () => {}, types: [] } });
    });
  const over = (container: HTMLElement, p: string) =>
    act(() => {
      fireEvent.dragOver(row(container, p), { dataTransfer: { types: [] } });
    });

  it('经过子目录里的文件 → 父文件夹块高亮', async () => {
    const { container } = await mount();
    dragFrom(container, '/work/f0.ts');
    over(container, '/work/dir/d.ts');
    expect(highlighted(container)).toEqual(['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts']);
    expect(treeHighlighted(container)).toBe(false);
  });

  it('经过根下的文件 → 整树高亮,不单独高亮该文件行', async () => {
    const { container } = await mount();
    dragFrom(container, '/work/dir/c.ts');
    over(container, '/work/f1.ts');
    expect(highlighted(container)).toEqual([]);
    expect(treeHighlighted(container)).toBe(true);
  });

  // 库在 canDrop 为假时直接返回、不清上一次的 dragTarget;VSCode handleDragOver 对拖到自身 / 自己子树返回 false,不显示落点反馈。
  it('经过不能放的行(源自身)→ 不再保留上一个落点的高亮', async () => {
    const { container } = await mount();
    dragFrom(container, '/work/f0.ts');
    over(container, '/work/dir/d.ts');
    expect(highlighted(container)).toEqual(['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts']);
    over(container, '/work/f0.ts');
    expect(highlighted(container)).toEqual([]);
    expect(treeHighlighted(container)).toBe(false);
    over(container, '/work/dir/c.ts');
    expect(highlighted(container)).toEqual(['/work/dir', '/work/dir/c.ts', '/work/dir/d.ts']);
  });

  it('文件夹经过自己的子项(不能放)→ 不再保留上一个落点(根)的整树高亮', async () => {
    const { container } = await mount();
    dragFrom(container, '/work/dir');
    over(container, '/work/f1.ts');
    expect(treeHighlighted(container)).toBe(true);
    over(container, '/work/dir/c.ts');
    expect(treeHighlighted(container)).toBe(false);
    expect(highlighted(container)).toEqual([]);
  });
});
