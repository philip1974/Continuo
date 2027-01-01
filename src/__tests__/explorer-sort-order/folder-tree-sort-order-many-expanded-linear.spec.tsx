// @vitest-environment jsdom
// BDD: explorer-sort-order / 很多文件夹处于展开状态(工作区根下 1000 个文件夹、每个 20 个文件,2.1 万行)时切换 explorer.sortOrder,
// 全部已加载目录重读重排应在近线性时间内完成。现状 FolderTree 对每个已加载目录各调一次 refreshParent:每个目录的 listDir 回包
// (各自一个宏任务)到达后 updateCachedChildrenIds → rebuildTree 把整棵已展开的树重新扁平化一遍;此时没有别的目录在 loader 里读、
// 也不在「全部展开」中,batchedExpandAllFeature 不合并,D 个目录累计 O(D × 行数)。React 生产构建下挂真实 FolderTree 实测
// 250 / 500 / 1000 个文件夹 ≈ 0.7 / 2.5 / 12.6 秒 CPU(同规模恢复展开状态只要 0.5 / 0.8 / 2.1 秒)。显示隐藏文件开关、侧栏
// 隐藏期间积攒的脏目录在再次显示时逐个刷新,走同一路径。VSCode:排序 / 显示设置变化时 explorerView 刷新整棵树,
// tree.updateChildren(root, recursive) 一次 splice,代价与行数成正比。(边界审计第 355 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { cpuMsAsync } from '../_helpers/cpu-time';

const FOLDERS = 1000;
const EXT = ['ts', 'md', 'js', 'css'];
const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, reads: 0 }));

// 读目录像真实 IPC 回包一样各自在一个新的宏任务里到达
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(
        (p: string) =>
          new Promise((resolve) =>
            setTimeout(() => {
              h.reads += 1;
              resolve({
                ok: true,
                data:
                  p === '/w'
                    ? Array.from({ length: FOLDERS }, (_, i): FileEntry => ({ path: `/w/d${i}`, name: `d${i}`, isDirectory: true }))
                    : Array.from({ length: 20 }, (_, i): FileEntry => {
                        const name = `f${i}.${EXT[i % EXT.length]}`;
                        return { path: `${p}/${name}`, name, isDirectory: false };
                      }),
              });
            }, 0),
          ),
      ),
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
      Array.from({ length: Math.min(opts.count, 30) }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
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

import { FolderTree } from '../../panels/Explorer/FolderTree';

const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('[role=treeitem]')).map((el) => el.getAttribute('title'));
const settle = () => new Promise((r) => setTimeout(r, 100));

afterEach(cleanup);

describe('很多文件夹展开时切换排序方式', () => {
  it('1000 个展开的文件夹 × 20 个文件:切到 type 排序,全部目录重排不卡', async () => {
    h.settings = {};
    h.reads = 0;
    Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
    useExplorerStore.setState({ expandedPaths: new Set(Array.from({ length: FOLDERS }, (_, i) => `/w/d${i}`)) });
    const r = render(<FolderTree root="/w" />);
    await waitFor(() => expect(h.reads).toBe(FOLDERS + 1), { timeout: 60_000, interval: 5 });
    await act(settle);
    expect(rows(r.container)[1]).toBe('/w/d0/f0.ts');
    h.reads = 0;
    const ms = await cpuMsAsync(async () => {
      h.settings['explorer.sortOrder'] = 'type';
      r.rerender(<FolderTree root="/w" />);
      await waitFor(() => expect(h.reads).toBe(FOLDERS + 1), { timeout: 60_000, interval: 5 });
      await act(settle);
    });
    // type:同层文件按扩展名(css 在前)
    expect(rows(r.container)[1]).toBe('/w/d0/f3.css');
    // 逐目录重建时约 12 秒(生产构建);合并重建后应与恢复展开状态(约 2 秒)同阶
    expect(ms).toBeLessThan(4000);
  }, 120_000);
});
