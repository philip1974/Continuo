// 资源管理器树内拖动:落点高亮跟随实际落点(BDD: src/__tests__/explorer-dropzone/ drop-target-highlight)。
// VSCode explorerViewer.ts FileDragAndDrop.onDragOver:经过文件 → bubble Up 到父文件夹,反馈画在父文件夹行及其可见子项整块;
// 父文件夹是根 → 整个列表。修前经过文件行只高亮该文件行,实际落点却是父目录。真实鼠标拖动,松手前检查。
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { expandTreeItem } from './helpers/explorer';

const DROP = 'bg-accent/30';
const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
const highlightedRows = (window: Page) =>
  window
    .locator('[role=treeitem]')
    .evaluateAll((els, cls) => els.filter((el) => el.classList.contains(cls)).map((el) => el.getAttribute('title')), DROP);
const treeHighlighted = (window: Page) =>
  window.locator('[role=tree]').evaluate((el, cls) => el.parentElement!.classList.contains(cls), DROP);

/** 真实鼠标从 from 按下拖到 to 上方(中途多次移动,dragover 足够密),不松手。 */
async function dragOver(window: Page, from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await window.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + ((b.y - a.y) * i) / 12);
  }
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}

/** 回到源行上松手(拖到自身 = 不可放,不改动磁盘)。 */
async function releaseOn(window: Page, row: Locator): Promise<void> {
  const r = (await row.boundingBox())!;
  for (let i = 0; i < 4; i += 1) await window.mouse.move(r.x + r.width / 2, r.y + r.height / 2 + i);
  await window.mouse.up();
}

test('树内拖动经过文件:高亮父文件夹行及其子项;父文件夹是根 → 整树高亮、不单独高亮该文件', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = path.join(workspaceRoot, 'src');
  const a = path.join(src, 'a.ts');
  const b = path.join(src, 'b.ts');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, b)).toBeVisible();

  // 根下的 README 拖过 src/b.ts → 落点 src:src 行 + a.ts + b.ts 整块
  await dragOver(window, rowOf(window, readme), rowOf(window, b));
  await expect.poll(() => highlightedRows(window)).toEqual([src, a, b]);
  expect(await treeHighlighted(window)).toBe(false);
  await releaseOn(window, rowOf(window, readme));
  await expect.poll(() => highlightedRows(window)).toEqual([]);

  // src/a.ts 拖过根下的 README → 落点是根:整树高亮,README 行不单独高亮
  await dragOver(window, rowOf(window, a), rowOf(window, readme));
  await expect.poll(() => treeHighlighted(window)).toBe(true);
  expect(await highlightedRows(window)).toEqual([]);
  await releaseOn(window, rowOf(window, a));
  await expect.poll(() => treeHighlighted(window)).toBe(false);
});

// 经过不能放的行(拖回源自身):库不清上一次的落点,此前 src 整块一直高亮、松手却无动作。VSCode handleDragOver 对拖到
// 自身 / 自己子树返回 false,不显示落点反馈。
test('树内拖动经过不能放的行(源自身)→ 上一个落点的高亮收起;再经过能放的行恢复', async ({ window, workspaceRoot }) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = path.join(workspaceRoot, 'src');
  const a = path.join(src, 'a.ts');
  const b = path.join(src, 'b.ts');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, b)).toBeVisible();

  await dragOver(window, rowOf(window, readme), rowOf(window, a));
  await expect.poll(() => highlightedRows(window)).toEqual([src, a, b]);
  const r = (await rowOf(window, readme).boundingBox())!;
  for (let i = 0; i < 4; i += 1) await window.mouse.move(r.x + r.width / 2, r.y + r.height / 2 + i);
  await expect.poll(() => highlightedRows(window)).toEqual([]);
  expect(await treeHighlighted(window)).toBe(false);
  // 再经过 b.ts → 落点 src 恢复高亮
  const bb = (await rowOf(window, b).boundingBox())!;
  for (let i = 0; i < 4; i += 1) await window.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + i);
  await expect.poll(() => highlightedRows(window)).toEqual([src, a, b]);
  await releaseOn(window, rowOf(window, readme));
  await expect.poll(() => highlightedRows(window)).toEqual([]);
});
