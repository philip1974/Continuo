// 纯键盘在工作台区域间移动(VSCode 对齐):F6 循环经过活动栏;状态栏 roving + ←/→ / Home / End / Esc;空编辑器组键盘获焦有可见
// 描边;⌘0 聚焦侧栏(不再重置缩放)、⌘1 回编辑器;命令面板「聚焦通知」→ 通知里 Esc 还回焦点。
// BDD: src/__tests__/keyboard-focus-parity/、src/__tests__/unified-toast-notification/
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';

/** 测焦点:关掉 Playwright 的焦点模拟,按真实窗口焦点走。 */
async function realFocus(window: Page): Promise<void> {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

const inPart = (window: Page, part: string) =>
  window.evaluate((p) => Boolean(document.activeElement?.closest(`[data-workbench-part="${p}"]`)), part);

/** Quick Open(⌘P)打开 a.ts,编辑器获焦。 */
async function openATs(window: Page): Promise<void> {
  await expect(window.locator('[data-workbench-part="sidebar"] [role="treeitem"]').first()).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+KeyP');
  await window.keyboard.type('a.ts');
  await expect(window.getByRole('option').filter({ hasText: 'a.ts' }).first()).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Enter');
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
}

test('F6 / ⇧F6:编辑器 → 状态栏 → 活动栏 → 侧栏 → 编辑器(VSCode findVisibleNeighbour 顺序)', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  const cm = window.locator('.cm-content');
  for (const part of ['statusbar', 'activitybar', 'sidebar']) {
    await window.keyboard.press('F6');
    await expect.poll(() => inPart(window, part)).toBe(true);
  }
  await window.keyboard.press('F6');
  await expect(cm).toBeFocused();
  for (const part of ['sidebar', 'activitybar', 'statusbar']) {
    await window.keyboard.press('Shift+F6');
    await expect.poll(() => inPart(window, part)).toBe(true);
  }
  await window.keyboard.press('Shift+F6');
  await expect(cm).toBeFocused();
});

test('活动栏:一个 Tab 停靠点,↓ / ↑ 在图标间移动', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  await window.keyboard.press('F6');
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'activitybar')).toBe(true);
  const bar = window.locator('[data-workbench-part="activitybar"]');
  const index = () =>
    bar.evaluate((el) => [...el.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement));
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowDown');
  expect(await index()).toBe(1);
  await window.keyboard.press('ArrowUp');
  expect(await index()).toBe(0);
  expect(await bar.locator('button[tabindex="0"]').count()).toBe(1);
});

test('状态栏:←/→ / Home / End 在项间移动(循环),整栏一个 Tab 停靠点,Esc 回编辑器', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  const footer = window.locator('footer[data-workbench-part="statusbar"]');
  const index = () =>
    footer.evaluate((el) => [...el.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement));
  const count = await footer.locator('button').count();
  expect(count).toBeGreaterThan(1);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'statusbar')).toBe(true);
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowRight');
  expect(await index()).toBe(1);
  await window.keyboard.press('ArrowLeft');
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowLeft');
  expect(await index()).toBe(count - 1);
  await window.keyboard.press('Home');
  expect(await index()).toBe(0);
  await window.keyboard.press('End');
  expect(await index()).toBe(count - 1);
  expect(await footer.locator('button[tabindex="0"]').count()).toBe(1);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeFocused();
});

test('空编辑器组键盘获焦:focus-ring 内描边可见(截图)', async ({ window }, testInfo) => {
  await realFocus(window);
  const root = window.locator('[data-editor-panel-root]');
  await expect(root).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('[data-workbench-part="sidebar"] [role="treeitem"]').first()).toBeVisible({ timeout: 10_000 });
  // 键盘进侧栏(⌘0)再 F6 回编辑区:焦点落到空编辑器组的面板根
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await window.keyboard.press('F6');
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.hasAttribute('data-editor-panel-root') ?? false))
    .toBe(true);
  const style = await root.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--md-focus-ring)';
    document.body.appendChild(probe);
    const ring = getComputedStyle(probe).color;
    probe.remove();
    const s = getComputedStyle(el);
    return { visible: el.matches(':focus-visible'), outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, offset: s.outlineOffset, ring };
  });
  expect(style.visible).toBe(true);
  expect(style.outline).toBe(`solid 1px ${style.ring}`);
  expect(style.offset).toBe('-1px');
  const shot = testInfo.outputPath('empty-group-focus.png');
  await root.screenshot({ path: shot });
  await testInfo.attach('empty-group-focus.png', { path: shot, contentType: 'image/png' });
});

test('⌘0 聚焦侧栏(隐藏时先显示)、⌘1 回编辑器;缩放后 ⌘0 不再重置缩放', async ({ window, electronApp }) => {
  await realFocus(window);
  await openATs(window);
  const cm = window.locator('.cm-content');
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeFocused();

  // ⌘B 收起侧栏(焦点留在编辑器)→ ⌘0 先显示再聚焦
  await window.keyboard.press('ControlOrMeta+KeyB');
  await expect(window.locator('[data-workbench-part="sidebar"]:not([hidden])')).toHaveCount(0);
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar'), { timeout: 5_000 }).toBe(true);
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeFocused();

  const zoom = () => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel());
  await window.keyboard.press('ControlOrMeta+Equal');
  await expect.poll(zoom).toBe(1);
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  // 稍等一拍:若 ⌘0 仍重置缩放,级别会回到 0
  await window.waitForTimeout(300);
  expect(await zoom()).toBe(1);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.zoomReset'));
  await expect.poll(zoom).toBe(0);
});

test('命令面板「聚焦通知」→ 焦点进最新通知;Esc 还回编辑器', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  // TS 文件没有格式化程序 → 一条 info 通知(键盘 ⇧⌥F 同一命令)
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.formatDocument'));
  const toast = window.locator('.toast-viewport > .toast');
  await expect(toast).toHaveCount(1, { timeout: 5_000 });
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Focus Notification');
  await expect(window.getByRole('option').filter({ hasText: /(Focus Notification Toast|聚焦通知提示|알림 토스트에 포커스)/ })).toHaveCount(1);
  await window.keyboard.press('Enter');
  await expect.poll(() => toast.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeFocused();
  await expect(toast).toHaveCount(1);
});
