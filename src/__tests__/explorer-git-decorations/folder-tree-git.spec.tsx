// @vitest-environment jsdom
// BDD: explorer-git-decorations / 文件树接线:git 快照 → 文件着色 + 字母、文件夹继承颜色;设置开关;装饰全关不查询 git
import React from 'react';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));

const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/src', name: 'src', isDirectory: true },
      { path: '/work/.gitignore', name: '.gitignore', isDirectory: false },
      { path: '/work/debug.log', name: 'debug.log', isDirectory: false },
      { path: '/work/new.ts', name: 'new.ts', isDirectory: false },
      // 指向目录的未跟踪符号链接(git 当文件列 `?? linkdir`)、嵌套仓库(`?? nested/`)
      { path: '/work/linkdir', name: 'linkdir', isDirectory: true, isSymlink: true },
      { path: '/work/nested', name: 'nested', isDirectory: true },
      // 子模块(main 给 submodule / S)
      { path: '/work/sub', name: 'sub', isDirectory: true },
      // 磁盘原样 NFD 的韩文名(git 输出 NFC)
      { path: '/work/\u1112\u1161\u11ab.ts', name: '\u1112\u1161\u11ab.ts', isDirectory: false },
    ],
  ],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    git: {
      status: vi.fn(async () => ({
        ok: true,
        data: {
          root: '/work',
          entries: [
            ['src/a.ts', 'modified', 'M'],
            ['new.ts', 'untracked', 'U'],
            ['debug.log', 'ignored', ''],
            ['\uD55C.ts', 'modified', 'M'],
            ['linkdir', 'untracked', 'U'],
            ['nested/', 'untracked', 'U'],
            ['sub', 'submodule', 'S'],
          ],
        },
      })),
    },
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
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
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn() }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) =>
    key in h.settings ? h.settings[key] : fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { t } from '../../i18n';

const nameOf = (container: HTMLElement, p: string) =>
  container.querySelector(`[title^="${p}"] span.text-ellipsis`) as HTMLElement | null;

beforeEach(() => {
  h.settings = {};
  vi.mocked(coApi.git.status).mockClear();
  useExplorerStore.setState({ expandedPaths: new Set() });
});
afterEach(() => cleanup());

describe('文件树 git 装饰', () => {
  describe('macOS', () => {
    pinNavigatorPlatform('MacIntel');
    it('默认:点文件可见;未跟踪文件着色 + U;忽略项置灰;文件夹继承子项颜色、无字母', async () => {
      const { container } = render(<FolderTree root="/work" />);
      await waitFor(() =>
        expect(nameOf(container, '/work/new.ts')?.className).toContain('text-git-untracked'),
      );
      expect(nameOf(container, '/work/.gitignore')).not.toBeNull();
      expect(container.querySelector('[title^="/work/new.ts"]')!.textContent).toMatch(/U$/);
      expect(nameOf(container, '/work/debug.log')!.className).toContain('text-git-ignored');
      expect(nameOf(container, '/work/src')!.className).toContain('text-git-modified');
      expect(container.querySelector('[title="/work/src"]')!.textContent).toBe('▸src');
      // NFD 文件名照常着色 + 字母
      expect(nameOf(container, '/work/\u1112\u1161\u11ab.ts')!.className).toContain(
        'text-git-modified',
      );
      expect(
        container.querySelector('[title^="/work/\u1112\u1161\u11ab.ts"]')!.textContent,
      ).toMatch(/M$/);
    });
  });

  // 第 299 轮 B 组:目录行自身的条目(未跟踪符号链接)显示字母 + 状态文案;badges 关时文案仍在。
  // 第 300 轮 A1:子模块 → S + 子模块色 + 「子模块」;嵌套仓库(`?? nested/` 带尾斜杠)只着色、无字母无文案
  it('目录行自身的条目:符号链接 U、子模块 S + 状态文案;嵌套仓库只着色', async () => {
    const untracked = t('panels.explorer.git.untracked');
    const submodule = t('panels.explorer.git.submodule');
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() =>
      expect(nameOf(container, '/work/linkdir')?.className).toContain('text-git-untracked'),
    );
    const badge = (row: Element, l: string) =>
      [...row.querySelectorAll('[aria-hidden="true"]')].some((e) => e.textContent === l);
    const link = container.querySelector('[title^="/work/linkdir"]')!;
    expect(badge(link, 'U')).toBe(true);
    expect(link.textContent).toContain(`, ${untracked}`);
    expect(link.getAttribute('title')).toContain(untracked);
    expect(nameOf(container, '/work/sub')!.className).toContain('text-git-submodule');
    const sub = container.querySelector('[title^="/work/sub"]')!;
    expect(badge(sub, 'S')).toBe(true);
    expect(sub.textContent).toContain(`, ${submodule}`);
    expect(sub.getAttribute('title')).toBe(`/work/sub · ${submodule}`);
    expect(nameOf(container, '/work/nested')!.className).toContain('text-git-untracked');
    const nested = container.querySelector('[title^="/work/nested"]')!;
    expect(nested.getAttribute('title')).toBe('/work/nested');
    expect(nested.textContent).toBe('▸nested');
    cleanup();
    h.settings = { 'explorer.decorations.badges': false };
    const b = render(<FolderTree root="/work" />);
    await waitFor(() =>
      expect(nameOf(b.container, '/work/linkdir')?.className).toContain('text-git-untracked'),
    );
    const row = b.container.querySelector('[title^="/work/linkdir"]')!;
    expect(badge(row, 'U')).toBe(false);
    expect(row.getAttribute('title')).toContain(untracked);
  });

  it('decorations.badges 关 → 只着色无字母;decorations.colors 关 → 只有字母', async () => {
    h.settings = { 'explorer.decorations.badges': false };
    const a = render(<FolderTree root="/work" />);
    await waitFor(() =>
      expect(nameOf(a.container, '/work/new.ts')?.className).toContain('text-git-untracked'),
    );
    expect(a.container.querySelector('[title^="/work/new.ts"]')!.textContent).not.toMatch(/U$/);
    a.unmount();

    h.settings = { 'explorer.decorations.colors': false };
    const b = render(<FolderTree root="/work" />);
    await waitFor(() =>
      expect(b.container.querySelector('[title^="/work/new.ts"]')?.textContent).toMatch(/U$/),
    );
    expect(nameOf(b.container, '/work/new.ts')!.className).toBe(
      'overflow-hidden text-ellipsis whitespace-pre',
    );
  });

  it('两项都关 → 不查询 git、无装饰', async () => {
    h.settings = { 'explorer.decorations.colors': false, 'explorer.decorations.badges': false };
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(nameOf(container, '/work/new.ts')).not.toBeNull());
    expect(coApi.git.status).not.toHaveBeenCalled();
    expect(nameOf(container, '/work/new.ts')!.className).toBe(
      'overflow-hidden text-ellipsis whitespace-pre',
    );
  });
});
