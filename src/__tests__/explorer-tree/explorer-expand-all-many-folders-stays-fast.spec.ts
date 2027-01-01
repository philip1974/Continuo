// @vitest-environment jsdom
// BDD: explorer-tree / 资源管理器「全部展开」:工作区根下 1000 个文件夹、每个 20 个文件(展开后 2.1 万行,常见中型仓库规模)。
// 期望:首次全部展开、以及「全部折叠」后再全部展开都在近线性时间内完成,不冻结界面。现状每展开一个文件夹就把整棵已展开的树
// 重新扁平化一遍(headless-tree item.expand → rebuildTree),1000 个文件夹累计约 1000 × 1 万行;子项已加载时整个过程在同一个任务里
// 跑完(期间不让出主线程),界面卡住数秒。VSCode 的树递归展开(AbstractTree expand(recursive) → IndexTreeModel.setCollapsed
// 一次 splice)只处理被展开的子树,代价与展开出的行数成正比。(边界审计第 351 轮)
import { describe, expect, it, vi } from 'vitest';
import { createTree } from '@headless-tree/core';
import { createTreeConfig } from '../../panels/Explorer/tree-config';
import type { FileEntry, IpcResult } from '../../lib/fs/types';
import { cpuMsAsync } from '../_helpers/cpu-time';

const FOLDERS = 1000;
const FILES_PER_FOLDER = 20;

const listDir = async (p: string): Promise<IpcResult<readonly FileEntry[]>> => {
  if (p === '/w') {
    return {
      ok: true,
      data: Array.from({ length: FOLDERS }, (_, i) => ({ path: `/w/d${i}`, name: `d${i}`, isDirectory: true })),
    };
  }
  return {
    ok: true,
    data: Array.from({ length: FILES_PER_FOLDER }, (_, i) => ({ path: `${p}/f${i}.ts`, name: `f${i}.ts`, isDirectory: false })),
  };
};

async function mountTree() {
  const tree = createTree<FileEntry>(createTreeConfig({ root: '/w', fs: { listDir } }));
  tree.setMounted(true);
  tree.rebuildTree();
  await vi.waitFor(() => expect(tree.getItems()).toHaveLength(FOLDERS));
  return tree;
}

describe('全部展开大量文件夹', () => {
  it('1000 个文件夹 × 20 个文件:首次全部展开不卡', async () => {
    const tree = await mountTree();
    const ms = await cpuMsAsync(() => tree.expandAll());
    expect(tree.getItems()).toHaveLength(FOLDERS * (FILES_PER_FOLDER + 1));
    // 首次展开还要逐目录异步加载子项(库每项若干 Promise / 实例,线性,jsdom 下约 0.9–1.7 秒,CI ubuntu 实测 3.8 秒);
    // 逐目录重建时约 7 秒(本机)
    expect(ms).toBeLessThan(5000);
  }, 60_000);

  it('全部折叠后再全部展开(子项已加载)不卡', async () => {
    const tree = await mountTree();
    await tree.expandAll();
    tree.collapseAll();
    expect(tree.getItems()).toHaveLength(FOLDERS);
    const ms = await cpuMsAsync(() => tree.expandAll());
    expect(tree.getItems()).toHaveLength(FOLDERS * (FILES_PER_FOLDER + 1));
    expect(ms).toBeLessThan(1500);
  }, 60_000);
});
