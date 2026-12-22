// @vitest-environment jsdom
// FolderTree 按 explorer.sortOrder 排序;切换设置后已加载目录重排。见同目录 README。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  dirChanged: null as null | ((path: string, files?: readonly string[], changeOnly?: boolean) => void),
}));

// listDir 顺序 = default(目录在前 + 名字自然序)
const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/src', name: 'src', isDirectory: true, mtime: 10 },
      { path: '/work/a.ts', name: 'a.ts', isDirectory: false, mtime: 1 },
      { path: '/work/z.md', name: 'z.md', isDirectory: false, mtime: 9 },
    ],
  ],
  [
    '/work/src',
    [
      { path: '/work/src/lib', name: 'lib', isDirectory: true, mtime: 1 },
      { path: '/work/src/b.ts', name: 'b.ts', isDirectory: false, mtime: 1 },
      { path: '/work/src/a.json', name: 'a.json', isDirectory: false, mtime: 2 },
    ],
  ],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: NonNullable<typeof h.dirChanged>) => {
        h.dirChanged = cb;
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
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: async () => ({ ok: true }) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key in h.settings ? h.settings[key] : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const order = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[role=treeitem]')).map((el) => el.getAttribute('title'));

async function mount() {
  useExplorerStore.setState({ expandedPaths: new Set(['/work/src']) });
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(order(r.container)).toHaveLength(6));
  return r;
}

beforeEach(() => {
  h.settings = {};
  useEditorStore.setState({ activeTabId: null });
});
afterEach(cleanup);

describe('FolderTree · explorer.sortOrder', () => {
  it('缺省 default:目录在前,名字自然序(按 renderer 的 collator 排,不直接沿用 listDir 的顺序)', async () => {
    const { container } = await mount();
    expect(order(container)).toEqual([
      '/work/src',
      '/work/src/lib',
      '/work/src/a.json',
      '/work/src/b.ts',
      '/work/a.ts',
      '/work/z.md',
    ]);
  });

  it('filesFirst:各层都是文件在前', async () => {
    h.settings['explorer.sortOrder'] = 'filesFirst';
    const { container } = await mount();
    expect(order(container)).toEqual([
      '/work/a.ts',
      '/work/z.md',
      '/work/src',
      '/work/src/a.json',
      '/work/src/b.ts',
      '/work/src/lib',
    ]);
  });

  // 保存已有文件是原地写:watcher 只报内容变化(changeOnly),资源管理器为省 listDir 不重读目录 —— 「修改时间」排序下不重排、mtime 也
  // 一直是旧值。VSCode explorerService:sortOrder 为 Modified 时 UPDATED 也刷新
  it('modified:仅内容变化(保存已有文件)也重读目录并重排', async () => {
    h.settings['explorer.sortOrder'] = 'modified';
    const { container } = await mount();
    expect(order(container).slice(-2)).toEqual(['/work/z.md', '/work/a.ts']);
    const original = fsTree.get('/work')!;
    fsTree.set('/work', original.map((e) => (e.name === 'a.ts' ? { ...e, mtime: 100 } : e)));
    try {
      act(() => h.dirChanged!('/work', ['a.ts'], true));
      await waitFor(() => expect(order(container).slice(-2)).toEqual(['/work/a.ts', '/work/z.md']), { timeout: 3000 });
    } finally {
      fsTree.set('/work', original);
    }
  });

  it('切换设置 → 已加载的目录按新方式重排(type:同层文件按扩展名)', async () => {
    const { container, rerender } = await mount();
    h.settings['explorer.sortOrder'] = 'type';
    rerender(<FolderTree root="/work" />);
    await waitFor(() =>
      expect(order(container)).toEqual([
        '/work/src',
        '/work/src/lib',
        '/work/src/a.json',
        '/work/src/b.ts',
        '/work/z.md',
        '/work/a.ts',
      ]),
    );
  });

  it('modified:最近修改的在前(目录仍在前);键盘 ↓ 按显示顺序走', async () => {
    h.settings['explorer.sortOrder'] = 'modified';
    const { container } = await mount();
    expect(order(container)).toEqual([
      '/work/src',
      '/work/src/lib',
      '/work/src/a.json',
      '/work/src/b.ts',
      '/work/z.md',
      '/work/a.ts',
    ]);
    const a = container.querySelector('[title="/work/src/a.json"]') as HTMLElement;
    act(() => {
      fireEvent.click(a);
    });
    act(() => {
      fireEvent.keyDown(a, { key: 'ArrowDown', code: 'ArrowDown' });
    });
    await waitFor(() =>
      expect(container.querySelector('[role=treeitem][tabindex="0"]')?.getAttribute('title')).toBe('/work/src/b.ts'),
    );
  });

  it('未知取值按 default', async () => {
    h.settings['explorer.sortOrder'] = 'foldersNestsFiles';
    const { container } = await mount();
    expect(order(container)[0]).toBe('/work/src');
    expect(order(container)[4]).toBe('/work/a.ts');
  });
});
