// tab 顺序不变时也把活动 tab 滚入 tab 栏可视区:固定 / 取消固定、再次打开已活动的文件(资源管理器单击 / 双击)、点另一组激活它
//(VSCode multiEditorTabsControl doHandleStickyEditorChange / handleOpenedEditors / setActive 均 layout forceRevealActiveTab)。
// BDD: src/__tests__/editor-header/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_TABS } from './helpers/editor';

/** tab 栏的滚动状态与激活 tab 是否在可视区内。 */
function tabBar(list: Locator): Promise<{ scrollLeft: number; max: number; activeInView: boolean }> {
  return list.evaluate((el) => {
    const active = el.querySelector<HTMLElement>('[role=tab][aria-selected="true"]')!;
    const l = el.getBoundingClientRect();
    const t = active.getBoundingClientRect();
    return {
      scrollLeft: el.scrollLeft,
      max: el.scrollWidth - el.clientWidth,
      activeInView: t.left >= l.left - 1 && t.right <= l.right + 1,
    };
  });
}

/** 用户把 tab 栏滚到最左,确认激活 tab 因此不可见。 */
async function scrollAway(list: Locator): Promise<void> {
  await list.evaluate((el) => {
    el.scrollLeft = 0;
  });
  expect((await tabBar(list)).activeInView).toBe(false);
}

const name = (i: number) => `file-${String(i).padStart(2, '0')}.ts`;

/** 窗口宽 900,打开 file-01 … file-16(最后打开的 file-16 活动,tab 栏溢出)。 */
async function openSixteen(window: Page, workspaceRoot: string, electronApp: ElectronApplication): Promise<void> {
  await electronApp.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const [, h] = w.getSize();
    w.setSize(900, h!);
  });
  for (let i = 1; i <= 16; i++) writeFileSync(path.join(workspaceRoot, 'src', name(i)), `export const f${i} = ${i};\n`);
  await window.locator('text=src').first().click();
  for (let i = 1; i <= 16; i++) {
    await treeItem(window, workspaceRoot, i).dblclick();
    await expect(window.locator('.cm-content').first()).toContainText(`f${i} = ${i}`, { timeout: 10_000 });
  }
}

const treeItem = (window: Page, workspaceRoot: string, i: number): Locator =>
  window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src', name(i))}"]`);

test('固定 / 取消固定最左 tab(顺序不变)、资源管理器再次单击 / 双击活动文件 → 活动 tab 滚入', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  await openSixteen(window, workspaceRoot, electronApp);
  const list = window.getByRole('tablist', { name: EDITOR_TABS });
  const active = window.getByRole('tab', { name: name(16) });
  await expect(active).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(list)).activeInView).toBe(true);

  // 右键 file-01 →「固定」:固定后仍在最左,活动 tab(file-16)滚入
  await scrollAway(list);
  await window.getByRole('tab', { name: name(1) }).click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(固定|Pin|고정)$/ }).click();
  await expect(window.getByRole('tab', { name: new RegExp(`^${name(1).replace('.', '\\.')}`) })).toHaveAttribute('data-pinned', 'true');
  await expect(active).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(list)).activeInView).toBe(true);

  // 点 file-01 的图钉取消固定(DOM click:不让 Playwright 先滚 tab 栏)→ 活动 tab 滚入
  await scrollAway(list);
  await window
    .getByRole('button', { name: new RegExp(`^(取消固定 |Unpin )?${name(1).replace('.', '\\.')}( 고정 해제)?$`) })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(window.getByRole('tab', { name: name(1) })).not.toHaveAttribute('data-pinned', 'true');
  await expect(active).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(list)).activeInView).toBe(true);

  // 资源管理器再次单击 / 双击已活动的 file-16 → 滚入
  for (const open of ['click', 'dblclick'] as const) {
    await scrollAway(list);
    await treeItem(window, workspaceRoot, 16)[open]();
    await expect(active).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await tabBar(list)).activeInView).toBe(true);
  }
});

test('两组:组 1 的 tab 栏滚开后点组 1 的编辑区激活它 → 组 1 活动 tab 滚入', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  await openSixteen(window, workspaceRoot, electronApp);
  const groups = window.locator('[data-editor-panel-root]');
  const cm1 = groups.nth(0).locator('.cm-content');
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const list1 = groups.nth(0).getByRole('tablist', { name: EDITOR_TABS });
  await expect(groups.nth(0).getByRole('tab', { name: name(16) })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(list1)).max).toBeGreaterThan(0);

  // 新组(组 2)获焦;组 1 的 tab 栏滚开,点组 1 编辑区激活组 1
  await expect(groups.nth(1).locator('.cm-content')).toBeFocused();
  await scrollAway(list1);
  await cm1.click();
  await expect(cm1).toBeFocused();
  await expect.poll(async () => (await tabBar(list1)).activeInView).toBe(true);
});

/** 等两帧:同步的滚入(layout effect)与随后的尺寸观察回调都已发生。 */
const settle = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

// VSCode:tab mousedown 直接打开该编辑器(被点的 tab 可见,不滚);标题区焦点不激活组,不会先把旧活动 tab 滚入。
test('两组:组 2 获焦、组 1 的 tab 栏滚开后单击组 1 可见的 tab → 选中它且 tab 栏不跳', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  await openSixteen(window, workspaceRoot, electronApp);
  const groups = window.locator('[data-editor-panel-root]');
  await groups.nth(0).locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  await expect(groups.nth(1).locator('.cm-content')).toBeFocused();
  const list1 = groups.nth(0).getByRole('tablist', { name: EDITOR_TABS });
  await expect.poll(async () => (await tabBar(list1)).max).toBeGreaterThan(0);

  await scrollAway(list1);
  const target = groups.nth(0).getByRole('tab', { name: name(2) });
  await target.click();
  await expect(target).toHaveAttribute('aria-selected', 'true');
  await settle(window);
  expect((await tabBar(list1)).scrollLeft).toBe(0);
});

// VSCode:主窗与辅助窗口的 EditorPart 各自 _activeGroup,子窗的组获焦 / 点回主窗都不让主窗唯一的组 setActive(不滚入)。
test('组移到新窗口后,主窗 tab 栏滚开:点子窗编辑器、再点回主窗编辑区 → 主窗 tab 栏不动', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  test.setTimeout(120_000);
  await openSixteen(window, workspaceRoot, electronApp);
  const groups = window.locator('[data-editor-panel-root]');
  const cm1 = groups.nth(0).locator('.cm-content');
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  const childCm = child.locator('.cm-content');
  await expect(childCm).toContainText('f16 = 16', { timeout: 10_000 });
  await expect(groups).toHaveCount(1);
  const list = window.getByRole('tablist', { name: EDITOR_TABS });
  await expect.poll(async () => (await tabBar(list)).max).toBeGreaterThan(0);

  await childCm.click();
  await expect(childCm).toBeFocused();
  await scrollAway(list);
  await cm1.click();
  await expect(cm1).toBeFocused();
  await settle(window);
  expect((await tabBar(list)).scrollLeft).toBe(0);
  await childCm.click();
  await expect(childCm).toBeFocused();
  await settle(window);
  expect((await tabBar(list)).scrollLeft).toBe(0);
});

/** 两组(组 2 获焦),组 1 的 tab 栏滚到最左;返回组 1 的 tab 栏与已开触摸模拟的 CDP 会话。 */
async function twoGroupsGroup1ScrolledAway(window: Page, workspaceRoot: string, electronApp: ElectronApplication) {
  await openSixteen(window, workspaceRoot, electronApp);
  const groups = window.locator('[data-editor-panel-root]');
  await groups.nth(0).locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  await expect(groups.nth(1).locator('.cm-content')).toBeFocused();
  const list1 = groups.nth(0).getByRole('tablist', { name: EDITOR_TABS });
  await expect.poll(async () => (await tabBar(list1)).max).toBeGreaterThan(0);
  await scrollAway(list1);
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const center = async (loc: Locator) => {
    const b = (await loc.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  return { groups, list1, cdp, center };
}

// 触摸点按:兼容 mousedown(焦点进组激活它)与 click 排在 pointerup 之后。VSCode:tab 的 TouchEventType.Tap 直接 openEditor。
test('两组:组 2 获焦、组 1 的 tab 栏滚开后触摸点按组 1 可见的 tab → 选中它且 tab 栏不跳;之后 ⌃0 切到屏外 tab 照常滚入', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  const { groups, list1, cdp, center } = await twoGroupsGroup1ScrolledAway(window, workspaceRoot, electronApp);
  const target = groups.nth(0).getByRole('tab', { name: name(2) });
  const p = await center(target);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(target).toHaveAttribute('aria-selected', 'true');
  await settle(window);
  expect((await tabBar(list1)).scrollLeft).toBe(0);

  await expect(groups.nth(0).locator('.cm-content')).toBeFocused();
  await window.keyboard.press('Control+0');
  await expect(groups.nth(0).getByRole('tab', { name: name(16) })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(list1)).activeInView).toBe(true);
});

test('两组:触摸在组 1 的 tab 上横滑 tab 栏(pointercancel)→ 不残留跳过,之后点组 1 编辑区激活它照常滚入', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  const { groups, list1, cdp, center } = await twoGroupsGroup1ScrolledAway(window, workspaceRoot, electronApp);
  const p = await center(groups.nth(0).getByRole('tab', { name: name(3) }));
  await window.evaluate(() => {
    (globalThis as { __cancels?: number }).__cancels = 0;
    document.addEventListener('pointercancel', () => (globalThis as { __cancels?: number }).__cancels!++, true);
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  for (let dx = 20; dx <= 200; dx += 20) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x - dx, y: p.y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(await window.evaluate(() => (globalThis as { __cancels?: number }).__cancels)).toBeGreaterThan(0);
  await settle(window);
  expect((await tabBar(list1)).activeInView).toBe(false);
  await expect(groups.nth(1).locator('.cm-content')).toBeFocused();

  const cm1 = groups.nth(0).locator('.cm-content');
  await cm1.click();
  await expect(cm1).toBeFocused();
  await expect.poll(async () => (await tabBar(list1)).activeInView).toBe(true);
});
