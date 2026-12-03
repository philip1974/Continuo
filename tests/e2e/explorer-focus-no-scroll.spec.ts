// ⇧⌘E(显示并聚焦资源管理器)不把滚开的文件树拉回顶部:VSCode explorerView.focus → tree.domFocus()(容器 focus({ preventScroll: true })),
// 只有已有焦点项时才 reveal。还没在树里移过焦点 → 焦点落到视口内第一行,scrollTop 不变;⇧⌘F 切到搜索再 ⇧⌘E 回来同样不变。
// BDD: src/__tests__/explorer-tree/folder-tree-load-state.spec.tsx(「焦点进树请求不滚动」)
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect } from './fixtures/with-workspace';
import { EXPLORER_COLLAPSE_ALL } from './helpers/explorer';

const name = (i: number) => `f${String(i).padStart(3, '0')}.txt`;
// 120 个文件在应用启动前建好(启动后再建会触发大量 watcher 刷新)
const test = base.extend({
  workspaceRoot: async ({ workspaceRoot }, use) => {
    for (let i = 0; i < 120; i++) writeFileSync(path.join(workspaceRoot, name(i)), '');
    await use(workspaceRoot);
  },
});

test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

const SCROLLER = '[data-explorer-file-tree]';
const scrollTop = (window: Page) =>
  window.locator(SCROLLER).evaluate((tree) => (tree.parentElement as HTMLElement).scrollTop);

/** 鼠标滚轮把树滚到 scrollTop = 1200(不点树:树里还没有焦点项),焦点移到树外。 */
async function scrollTreeAway(window: Page, root: string): Promise<void> {
  const first = window.locator(`[role=treeitem][title="${path.join(root, name(0))}"]`);
  await expect(first).toBeVisible({ timeout: 10_000 });
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const box = (await window.locator(SCROLLER).boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + 40);
  await window.mouse.wheel(0, 1200);
  await expect.poll(() => scrollTop(window)).toBe(1200);
  await window.waitForTimeout(200);
}

/** 焦点在树内某行,且该行在滚动容器视口内。 */
const focusedRowVisible = (window: Page) =>
  window.evaluate((sel) => {
    const el = document.activeElement as HTMLElement | null;
    if (el?.getAttribute('role') !== 'treeitem') return false;
    const box = document.querySelector(sel)!.parentElement!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  }, SCROLLER);

test('滚开后 ⇧⌘E → scrollTop 不变,焦点落在视口内的行', async ({ window, workspaceRoot }) => {
  await scrollTreeAway(window, workspaceRoot);
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect.poll(() => focusedRowVisible(window)).toBe(true);
  await window.waitForTimeout(300);
  expect(await scrollTop(window)).toBe(1200);
  // 之后 ↓ 从该行往下走,不跳回顶部
  await window.keyboard.press('ArrowDown');
  await window.waitForTimeout(200);
  expect(await scrollTop(window)).toBe(1200);
  expect(await focusedRowVisible(window)).toBe(true);
});

test('滚开后从「折叠全部」按钮 Tab 进树 → scrollTop 不变', async ({ window, workspaceRoot }) => {
  await scrollTreeAway(window, workspaceRoot);
  const collapse = window
    .locator('aside[data-workbench-part="sidebar"]')
    .getByRole('button', { name: EXPLORER_COLLAPSE_ALL })
    .first();
  await collapse.focus();
  let inTree = false;
  for (let i = 0; i < 8 && !inTree; i++) {
    await window.keyboard.press('Tab');
    inTree = await window.evaluate(() => document.activeElement?.getAttribute('role') === 'treeitem');
  }
  expect(inTree).toBe(true);
  await window.waitForTimeout(300);
  expect(await scrollTop(window)).toBe(1200);
  expect(await focusedRowVisible(window)).toBe(true);
});

test('滚开后 ⇧⌘F 切到搜索、再 ⇧⌘E 回来 → scrollTop 不变', async ({ window, workspaceRoot }) => {
  await scrollTreeAway(window, workspaceRoot);
  await window.keyboard.press('ControlOrMeta+Shift+F');
  await expect(window.locator('[data-testid=search-panel]').getByRole('textbox').first()).toBeActiveElement({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect.poll(() => focusedRowVisible(window)).toBe(true);
  await window.waitForTimeout(300);
  expect(await scrollTop(window)).toBe(1200);
});
