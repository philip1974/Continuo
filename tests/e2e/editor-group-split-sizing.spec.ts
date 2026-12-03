// 加组 / 删组不再把整排均分、激活被缩到最小的编辑器组时展开(VSCode workbench.editor.splitSizing 'auto' 与 doRestoreGroup;
// BDD: src/__tests__/dock-group-sizes/ 5–6)。真实鼠标拖分隔条 / 双击 tab、真实按键 ⌘\ / ⌘W / ⌘1。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openTreeItem } from './helpers/explorer';

/** 编辑器组(dock 面板 id)所在 dock 组的宽度;不存在 → -1。 */
const widthOf = (window: Page, id: string) =>
  window.evaluate((panelId) => {
    const g = document.querySelector(`[role=tab][data-panel-id="${panelId}"]`)?.closest('.dv-groupview');
    return Math.round(g?.getBoundingClientRect().width ?? -1);
  }, id);
const widths = (window: Page, ids: string[]) => Promise.all(ids.map((id) => widthOf(window, id)));

/** 把编辑器组 id 右缘的竖向分隔条横向拖 dx。 */
async function dragRightSash(window: Page, id: string, dx: number): Promise<void> {
  const point = await window.evaluate((panelId) => {
    const g = document.querySelector(`[role=tab][data-panel-id="${panelId}"]`)?.closest('.dv-groupview')?.getBoundingClientRect();
    const sash = [...document.querySelectorAll('.dv-sash')]
      .map((s) => s.getBoundingClientRect())
      .find((r) => g !== undefined && r.width > 0 && r.height > 50 && Math.abs(r.left + r.width / 2 - g.right) < 8);
    return sash ? { x: sash.left + sash.width / 2, y: sash.top + sash.height / 2 } : null;
  }, id);
  expect(point).not.toBeNull();
  await window.mouse.move(point!.x, point!.y);
  await window.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) await window.mouse.move(point!.x + (dx * i) / steps, point!.y);
  await window.mouse.up();
}

async function focusGroup(window: Page, id: string): Promise<void> {
  await window.locator(`.dv-groupview:has([role=tab][data-panel-id="${id}"]) [data-editor-panel-root] .cm-content`).first().click();
}

/** 打开 README.md 并 ⌘\ 拆出第二个编辑器组(editor | editor:2)。 */
async function twoGroups(window: Page): Promise<void> {
  await waitForTestHooks(window);
  await openTreeItem(window, 'README.md');
  const cm = window.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[role=tab][data-panel-id="editor:2"]')).toBeVisible({ timeout: 15_000 });
}

test('两组不等宽时在左组 ⌘\\ → 左组对半分给新组,右组宽度不变', async ({ window }) => {
  await twoGroups(window);
  await dragRightSash(window, 'editor', -200);
  await expect.poll(async () => { const [a, b] = await widths(window, ['editor', 'editor:2']); return b! - a!; }).toBeGreaterThan(300);
  const [left, right] = await widths(window, ['editor', 'editor:2']);

  await focusGroup(window, 'editor');
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[role=tab][data-panel-id="editor:3"]')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => widthOf(window, 'editor:2')).toBe(right);
  const [a, c] = await widths(window, ['editor', 'editor:3']);
  expect(Math.abs(a! - c!)).toBeLessThanOrEqual(2);
  expect(Math.abs(a! + c! - left!)).toBeLessThanOrEqual(2);
});

test('三组不等宽时关掉最右组 → 宽度并给相邻组,最左组宽度不变', async ({ window }) => {
  await twoGroups(window);
  await focusGroup(window, 'editor:2');
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[role=tab][data-panel-id="editor:3"]')).toBeVisible({ timeout: 15_000 });
  // [宽, 窄, 中]
  await dragRightSash(window, 'editor', 120);
  await dragRightSash(window, 'editor:2', -60);
  const [w1, w2, w3] = await widths(window, ['editor', 'editor:2', 'editor:3']);
  expect(w1! - w2!).toBeGreaterThan(100);

  await focusGroup(window, 'editor:3');
  await window.keyboard.press('ControlOrMeta+w');
  await expect(window.locator('[role=tab][data-panel-id="editor:3"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => widthOf(window, 'editor')).toBe(w1);
  expect(Math.abs((await widthOf(window, 'editor:2')) - (w2! + w3!))).toBeLessThanOrEqual(2);
});

test('双击组 2 的 tab 展开(组 1 缩到最小)→ ⌘1 后组 1 恢复可用宽度', async ({ window }) => {
  await twoGroups(window);
  const [before] = await widths(window, ['editor']);
  await window.locator('[role=tab][data-panel-id="editor:2"]').dblclick();
  await expect.poll(() => widthOf(window, 'editor')).toBeLessThan(before! - 100);
  const minimized = await widthOf(window, 'editor');

  await window.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => widthOf(window, 'editor')).toBeGreaterThan(minimized + 200);
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.dv-groupview')?.querySelector('[role=tab][data-panel-id="editor"]') != null)).toBe(true);
});
