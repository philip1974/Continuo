// @vitest-environment jsdom
// BDD: explorer-tree / 子文件夹很多的目录被重读:核对已不在的子文件夹与子项数成线性(边界审计第 211 轮)
// 已加载的目录有大量子文件夹(大 monorepo 的 packages / 展开的 node_modules)时,该目录的每个变更事件都会重读并核对
// 缓存里的子文件夹是否仍在;核对应按子项数线性完成,不能随子项数平方增长(1 万个子文件夹时单次核对阻塞界面数秒)。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

type DirChangedCb = (p: string, files?: readonly string[], changeOnly?: boolean) => void;
const h = vi.hoisted(() => ({
  dirs: new Map<string, string[]>(),
  folders: new Set<string>(),
  cbs: new Set<(p: string, files?: readonly string[], changeOnly?: boolean) => void>(),
  pathEqualsCalls: 0,
}));

vi.mock('@/lib/path-cross', async (orig) => {
  const real = await orig<typeof import('../../lib/path-cross')>();
  return {
    ...real,
    pathEquals: (a: string, b: string) => {
      h.pathEqualsCalls += 1;
      return real.pathEquals(a, b);
    },
  };
});
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        const names = h.dirs.get(p);
        if (names === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' };
        return {
          ok: true,
          data: names.map((name): FileEntry => ({ path: `${p}/${name}`, name, isDirectory: h.folders.has(`${p}/${name}`) })),
        };
      }),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn((cb: DirChangedCb) => {
        h.cbs.add(cb);
        return () => {
          h.cbs.delete(cb);
        };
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
      Array.from({ length: Math.min(opts.count, 30) }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => (await import('../_helpers/values-store-mock')).emptyValuesStore());
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useWorkspaceStore } from '../../stores/workspace.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';

const N = 400;
const row = (c: HTMLElement, p: string) => c.querySelector(`[title="${p}"]`);
const emit = (dir: string, files?: readonly string[]) =>
  act(() => {
    for (const cb of [...h.cbs]) cb(dir, files);
  });

beforeEach(() => {
  const names = Array.from({ length: N }, (_, i) => `d${String(i).padStart(4, '0')}`);
  h.dirs = new Map([['/work', names]]);
  h.folders = new Set(names.map((n) => `/work/${n}`));
  h.cbs.clear();
  h.pathEqualsCalls = 0;
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useWorkspaceStore.setState({ root: '/work' });
});
afterEach(() => cleanup());

describe('子文件夹很多的目录被重读', () => {
  it('核对缓存子文件夹是否仍在的路径比较次数与子项数成线性', async () => {
    const r = render(<FolderTree key="/work" root="/work" />);
    await waitFor(() => expect(row(r.container, '/work/d0000')).not.toBeNull());
    // 目录里多出一个排在最前的文件夹(事件不带文件名 → 整体重读);它出现即表示这次重读已处理完
    h.dirs.set('/work', ['!new', ...h.dirs.get('/work')!]);
    h.folders.add('/work/!new');
    const before = h.pathEqualsCalls;
    emit('/work');
    await waitFor(() => expect(row(r.container, '/work/!new')).not.toBeNull());
    expect(h.pathEqualsCalls - before).toBeLessThanOrEqual(20 * N);
  });
});
