// 搜索结果树的滚动(BDD: src/__tests__/workspace-search/ 5,第 149 轮):
// - 新搜索后先滚轮再单击 / 右键结果:作用于指针下的行,树不跳回顶部(VSCode 单击 / 右键作用于指针下的行);
// - 编辑活动行上方的结果文件(实时重算):用户滚开的位置保持,不被拉回活动行(VSCode 只在用户导航时 reveal)。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openWorkspaceFile } from './helpers/editor';

const QUERY = /^(搜索|Search|검색)$/;
const resultsTree = (window: Page) => window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });
const DISMISS = /^(消除|Dismiss|해제)$/;

/** 40 个文件各 3 处 needle(160 行,远超可视高度)。 */
function seedFiles(root: string): void {
  for (let i = 0; i < 40; i += 1) {
    writeFileSync(path.join(root, `f${String(i).padStart(2, '0')}.txt`), 'needle 1\nneedle 2\nneedle 3\n');
  }
}

async function searchNeedle(window: Page) {
  await waitForTestHooks(window);
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('needle');
  await input.press('Enter');
  const tree = resultsTree(window);
  await expect(tree.getByRole('treeitem', { name: /f00\.txt/ })).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => tree.evaluate((el) => el.scrollHeight), { timeout: 10_000 }).toBeGreaterThan(3000);
  return { input, tree };
}

const scrollTop = (tree: ReturnType<typeof resultsTree>) => tree.evaluate((el) => el.scrollTop);

async function scrollToBottom(window: Page, tree: ReturnType<typeof resultsTree>): Promise<number> {
  await tree.hover();
  await window.mouse.wheel(0, 10_000);
  await expect.poll(() => tree.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
  return scrollTop(tree);
}

test('新搜索后滚到底单击最后一个匹配:不跳回顶部,打开该文件', async ({ window, workspaceRoot }) => {
  seedFiles(workspaceRoot);
  const { tree } = await searchNeedle(window);
  const bottom = await scrollToBottom(window, tree);
  expect(bottom).toBeGreaterThan(1000);
  const last = tree.getByRole('treeitem').last();
  await expect(last).toContainText('needle');
  await last.click();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/f39\.txt$/);
  expect(Math.abs((await scrollTop(tree)) - bottom)).toBeLessThan(30);
  await expect(last).toHaveAttribute('aria-selected', 'true');
});

test('新搜索后滚到底右键最后一个匹配:不跳回顶部,菜单作用于该行', async ({ window, workspaceRoot }) => {
  seedFiles(workspaceRoot);
  const { tree } = await searchNeedle(window);
  const bottom = await scrollToBottom(window, tree);
  const last = tree.getByRole('treeitem').last();
  await last.click({ button: 'right' });
  await expect(window.getByRole('menuitem', { name: DISMISS })).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Escape');
  expect(Math.abs((await scrollTop(tree)) - bottom)).toBeLessThan(30);
  await expect(last).toHaveAttribute('aria-selected', 'true');
});

// 第 307 轮:活动行被滚轮滚出视口后仍常驻渲染 —— aria-activedescendant 仍指向它;Shift+F10 弹该行的菜单(VSCode 列表键盘菜单
// 作用于焦点项),菜单在窗口内可见,「消除」作用于该行
test('点第 3 行后滚到底:aria-activedescendant 仍指向该行,Shift+F10 弹该行菜单且「消除」作用于它', async ({ window, workspaceRoot }) => {
  seedFiles(workspaceRoot);
  const { tree } = await searchNeedle(window);
  const third = tree.getByRole('treeitem').nth(2); // f00.txt 的第 2 个匹配
  await expect(third).toContainText('needle 2');
  await third.click();
  await expect(third).toHaveAttribute('aria-selected', 'true');
  const activeId = await third.getAttribute('id');
  await tree.focus();
  await scrollToBottom(window, tree);
  await expect(tree).toBeFocused();
  await expect(tree).toHaveAttribute('aria-activedescendant', activeId!);
  await window.keyboard.press('Shift+F10');
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: DISMISS })).toBeVisible({ timeout: 5_000 });
  await expect(menu.getByRole('menuitem', { name: /^(复制|Copy|복사)$/ })).toBeVisible();
  // 菜单落在窗口可视区内(不被定位到屏幕外)
  const box = (await menu.boundingBox())!;
  const vp = await window.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.h);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.w);
  await menu.getByRole('menuitem', { name: DISMISS }).click();
  await expect(menu).toHaveCount(0);
  await expect(tree.getByRole('treeitem', { name: /f00\.txt/ })).toHaveAttribute('aria-label', /\b2\b/);
  await expect(tree).toBeFocused();
});

// VSCode list.select / toggleExpand / expand / collapse 在没有焦点项时什么都不做(第 150 轮)
test('滚到中部拖动获焦后按 Space / Enter / ← / →:无活动行,不折叠屏幕外的第一个文件、不跳回顶部', async ({ window, workspaceRoot }) => {
  seedFiles(workspaceRoot);
  const { tree } = await searchNeedle(window);
  await tree.hover();
  await window.mouse.wheel(0, 1500);
  await expect.poll(() => scrollTop(tree)).toBeGreaterThan(1000);
  const top = await scrollTop(tree);
  const box = (await tree.boundingBox())!;
  // 拖动(按下与松开在不同行):不触发行的单击,只让结果树获焦
  await window.mouse.move(box.x + 60, box.y + 40);
  await window.mouse.down();
  await window.mouse.move(box.x + 60, box.y + 120, { steps: 4 });
  await window.mouse.up();
  await expect(tree).toBeFocused();
  for (const key of ['Space', 'Enter', 'ArrowLeft', 'ArrowRight']) await window.keyboard.press(key);
  await window.waitForTimeout(300);
  expect(Math.abs((await scrollTop(tree)) - top)).toBeLessThan(30);
  await expect(tree.locator('[aria-selected="true"]')).toHaveCount(0);
  await tree.hover();
  await window.mouse.wheel(0, -10_000);
  await expect.poll(() => scrollTop(tree)).toBe(0);
  await expect(tree.getByRole('treeitem', { name: /f00\.txt/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(window.locator('main .cm-editor')).toHaveCount(0); // 没有打开任何匹配
});

test('编辑活动行上方的结果文件:滚开的结果树不被拉回活动行', async ({ window, workspaceRoot }) => {
  seedFiles(workspaceRoot);
  await openWorkspaceFile(window, ['f00.txt']);
  await expect(window.locator('main .cm-content .cm-line').first()).toHaveText('needle 1', { timeout: 10_000 });
  const { tree } = await searchNeedle(window);
  // 键盘导航到最后一行(滚入视图),再用滚轮滚回顶部
  await tree.focus();
  await window.keyboard.press('End');
  await expect(tree.getByRole('treeitem').last()).toHaveAttribute('aria-selected', 'true');
  await tree.hover();
  await window.mouse.wheel(0, -10_000);
  await expect.poll(() => scrollTop(tree)).toBe(0);
  // 在 f00.txt(第一个结果文件)里加 needle:活动行序号后移,视图保持在顶部
  await window.locator('main .cm-content .cm-line').first().click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.type('needle 0\nneedle 00\n');
  await expect(tree.getByRole('treeitem', { name: /f00\.txt/ })).toHaveAttribute('aria-label', /5/, { timeout: 10_000 });
  await window.waitForTimeout(500);
  expect(await scrollTop(tree)).toBe(0);
});
