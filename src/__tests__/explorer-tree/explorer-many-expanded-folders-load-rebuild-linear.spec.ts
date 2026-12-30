// @vitest-environment jsdom
// BDD: explorer-tree / 很多文件夹处于展开状态(工作区根下 1000 个文件夹、每个 20 个文件,「全部展开」后 2.1 万行)时,
// 重新打开工作区恢复展开状态、以及「刷新资源管理器」重读全部展开目录,都应在近线性时间内完成。现状每个目录的子项读取
// (各自一个 IPC 回包、各自一个宏任务)回来都把整棵已展开的树重新扁平化一遍(headless-tree loadChildrenIds → rebuildTree),
// D 个目录累计 O(D × 行数):React 生产构建下挂真实 FolderTree 实测 250 / 500 / 1000 个文件夹,恢复 ≈ 0.8 / 2.1 / 8.1 秒 CPU、
// 刷新 ≈ 0.5 / 1.8 / 8.2 秒 CPU,期间界面卡顿(行组件只渲染了几十次,代价全在逐目录重建)。「全部展开」的同族问题已在
// 第 351 轮修复(batchedExpandAllFeature),这两个入口没有覆盖。VSCode:刷新走 tree.updateChildren(root, recursive) 一次
// splice;恢复视图状态由 AsyncDataTree 按 viewState 展开、子项到齐后批量渲染,代价与行数成正比。(边界审计第 354 轮)
import { describe, expect, it, vi } from 'vitest';
import { createTree } from '@headless-tree/core';
import { createTreeConfig } from '../../panels/Explorer/tree-config';
import type { FileEntry, IpcResult } from '../../lib/fs/types';
import { cpuMsAsync } from '../_helpers/cpu-time';

const FOLDERS = 1000;
const FILES_PER_FOLDER = 20;
const ROWS = FOLDERS * (FILES_PER_FOLDER + 1);
const folderIds = Array.from({ length: FOLDERS }, (_, i) => `/w/d${i}`);

let reads = 0;
// 读目录像真实 IPC 回包一样各自在一个新的宏任务里到达
const listDir = (p: string): Promise<IpcResult<readonly FileEntry[]>> =>
  new Promise((resolve) =>
    setTimeout(() => {
      reads += 1;
      resolve(
        p === '/w'
          ? { ok: true, data: folderIds.map((path, i) => ({ path, name: `d${i}`, isDirectory: true })) }
          : {
              ok: true,
              data: Array.from({ length: FILES_PER_FOLDER }, (_, i) => ({
                path: `${p}/f${i}.ts`,
                name: `f${i}.ts`,
                isDirectory: false,
              })),
            },
      );
    }, 0),
  );

function makeTree(expanded: readonly string[]) {
  const config = createTreeConfig({ root: '/w', fs: { listDir } });
  const tree = createTree<FileEntry>({ ...config, initialState: { ...config.initialState, expandedItems: ['/w', ...expanded] } });
  tree.setMounted(true);
  return tree;
}

describe('大量展开中的文件夹逐个读回', () => {
  it('1000 个展开的文件夹 × 20 个文件:恢复展开状态不卡', async () => {
    reads = 0;
    const tree = makeTree(folderIds);
    const ms = await cpuMsAsync(async () => {
      tree.rebuildTree();
      await vi.waitFor(() => expect(tree.getItems()).toHaveLength(ROWS), { timeout: 60_000, interval: 5 });
    });
    expect(reads).toBe(FOLDERS + 1);
    // 逐目录重建时 jsdom 下约 7–8 秒;合并重建后与首次「全部展开」(含逐目录加载,约 1–1.7 秒)同阶
    expect(ms).toBeLessThan(3000);
  }, 120_000);

  it('1000 个展开的文件夹 × 20 个文件:「刷新资源管理器」重读全部展开目录不卡', async () => {
    const tree = makeTree([]);
    tree.rebuildTree();
    await vi.waitFor(() => expect(tree.getItems()).toHaveLength(FOLDERS), { timeout: 60_000, interval: 5 });
    await tree.expandAll();
    await vi.waitFor(() => expect(tree.getItems()).toHaveLength(ROWS), { timeout: 60_000, interval: 5 });
    reads = 0;
    // 同 FolderTree refreshAll:根与每个展开目录各 invalidateChildrenIds 一次
    const ms = await cpuMsAsync(async () => {
      await Promise.all(tree.getState().expandedItems.map((id) => tree.getItemInstance(id).invalidateChildrenIds()));
      await vi.waitFor(() => expect(tree.getItems()).toHaveLength(ROWS), { timeout: 60_000, interval: 5 });
    });
    expect(reads).toBe(FOLDERS + 1);
    expect(ms).toBeLessThan(3000);
  }, 120_000);
});
