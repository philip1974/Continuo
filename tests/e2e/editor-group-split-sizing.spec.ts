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

/** dock 组(按 tab 选择器)的矩形。 */
const groupRect = (window: Page, tabSelector: string) =>
  window.evaluate((sel) => {
    const r = document.querySelector(sel)?.closest('.dv-groupview')?.getBoundingClientRect();
    return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: Math.round(r.width), height: Math.round(r.height) } : null;
  }, tabSelector);
const TERMINAL_TAB = '[role=tab][data-panel-id^="terminal-"]';
const SEARCH_TAB = '[role=tab][data-panel-id="search"]';

// 第 209 轮 A1:VSCode 终端面板 / 侧栏不在编辑器网格里,激活最小编辑器组的展开不动它们
test('单个编辑器组 + 下方终端:编辑器拖到最小高后点编辑器 → 不展开,终端高不变', async ({ window }) => {
  await waitForTestHooks(window);
  await openTreeItem(window, 'README.md');
  const cm = window.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await cm.click();
  await window.keyboard.press('Control+Backquote');
  await expect(window.locator(TERMINAL_TAB)).toHaveCount(1, { timeout: 20_000 });
  // 终端 tab 拖到编辑器组下缘 → 终端组在编辑器组下方
  const content = window.locator('.dv-groupview:has([role=tab][data-panel-id="editor"]) .dv-content-container').first();
  const box = (await content.boundingBox())!;
  await window.locator(TERMINAL_TAB).dragTo(content, { targetPosition: { x: box.width / 2, y: box.height - 10 } });
  await expect
    .poll(async () => (await groupRect(window, TERMINAL_TAB))!.top)
    .toBeGreaterThan((await groupRect(window, '[role=tab][data-panel-id="editor"]'))!.top + 100);
  const editorRect = await groupRect(window, '[role=tab][data-panel-id="editor"]');
  const termRect = await groupRect(window, TERMINAL_TAB);
  expect(termRect!.top).toBeGreaterThanOrEqual(editorRect!.bottom - 8);
  // 编辑器与终端之间的横向分隔条往上拖到底
  const x = editorRect!.left + editorRect!.width / 2;
  await window.mouse.move(x, editorRect!.bottom);
  await window.mouse.down();
  for (let i = 1; i <= 8; i += 1) await window.mouse.move(x, editorRect!.bottom - (editorRect!.height * i) / 8);
  await window.mouse.up();
  await expect.poll(async () => (await groupRect(window, '[role=tab][data-panel-id="editor"]'))!.height).toBeLessThanOrEqual(72);
  const termHeight = (await groupRect(window, TERMINAL_TAB))!.height;

  // 点编辑器组的 dock tab 激活它(编辑区只剩一行高)
  await window.locator('[role=tab][data-panel-id="editor"]').click();
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.closest('.dv-groupview')?.querySelector('[role=tab][data-panel-id="editor"]') != null))
    .toBe(true);
  await window.waitForTimeout(300);
  expect((await groupRect(window, TERMINAL_TAB))!.height).toBe(termHeight);
});

test('搜索侧栏 + 两编辑器组:右组拖到最小后 ⌘2 → 只在编辑器组之间展开,侧栏宽不变', async ({ window }) => {
  await twoGroups(window);
  await focusGroup(window, 'editor');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.locator(SEARCH_TAB)).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))?.width ?? -1).toBeGreaterThan(150);
  await focusGroup(window, 'editor');
  await dragRightSash(window, 'editor', 2000);
  await expect.poll(() => widthOf(window, 'editor:2')).toBeLessThanOrEqual(102);
  const searchWidth = (await groupRect(window, SEARCH_TAB))!.width;
  const [left] = await widths(window, ['editor']);

  await window.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => widthOf(window, 'editor:2')).toBeGreaterThan(left! - 10);
  expect(await widthOf(window, 'editor')).toBeLessThanOrEqual(102);
  expect((await groupRect(window, SEARCH_TAB))!.width).toBe(searchWidth);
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
