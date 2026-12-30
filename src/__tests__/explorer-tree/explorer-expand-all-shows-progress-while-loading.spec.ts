// @vitest-environment jsdom
// BDD: explorer-tree / 「全部展开」合并重建(每个任务最多重建一次,结束时同步重建)后,子项异步加载慢时仍逐批显示进度:
// 先加载完的目录其子项在整个全部展开结束前就出现在树里;结束后行数完整。(边界审计第 351 轮)
import { describe, expect, it, vi } from 'vitest';
import { createTree } from '@headless-tree/core';
import { createTreeConfig } from '../../panels/Explorer/tree-config';
import type { FileEntry, IpcResult } from '../../lib/fs/types';

describe('全部展开期间的进度显示', () => {
  it('慢目录还在加载时,已加载目录的子项已经显示', async () => {
    let releaseSlow: () => void = () => {};
    const slow = new Promise<void>((r) => (releaseSlow = r));
    const listDir = async (p: string): Promise<IpcResult<readonly FileEntry[]>> => {
      if (p === '/w') {
        return {
          ok: true,
          data: [
            { path: '/w/fast', name: 'fast', isDirectory: true },
            { path: '/w/slow', name: 'slow', isDirectory: true },
          ],
        };
      }
      if (p === '/w/slow') await slow;
      return { ok: true, data: [{ path: `${p}/x.ts`, name: 'x.ts', isDirectory: false }] };
    };
    const tree = createTree<FileEntry>(createTreeConfig({ root: '/w', fs: { listDir } }));
    tree.setMounted(true);
    tree.rebuildTree();
    await vi.waitFor(() => expect(tree.getItems()).toHaveLength(2));
    let done = false;
    const all = tree.expandAll().then(() => (done = true));
    await vi.waitFor(() => expect(tree.getItems().map((i) => i.getId())).toContain('/w/fast/x.ts'));
    expect(done).toBe(false);
    releaseSlow();
    await all;
    expect(tree.getItems().map((i) => i.getId())).toEqual(['/w/fast', '/w/fast/x.ts', '/w/slow', '/w/slow/x.ts']);
  });
});
