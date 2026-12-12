// BDD:src/__tests__/tab-context-menu(触摸 / 笔长按)—— 长按 = 在按下处右键(VSCode Gesture Contextmenu 带 initialTarget):
// 只开所按项的菜单,菜单作用于所按项(资源管理器多选作用集、搜索结果行)。CDP 触摸模拟。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EXPLORER_COPY_PATH, EXPLORER_NEW_FILE, EXPLORER_RENAME } from './helpers/explorer';
import { EDITOR_TABS } from './helpers/editor';

const ITEMS_COUNT = /(\d+ items|\d+ 项|\d+개 항목)/;
const DISMISS = /^(消除|Dismiss|해제)$/;
const CLOSE = /^(关闭|Close|닫기)$/;
const QUERY = /^(搜索|Search|검색)$/;

async function touchLongPress(window: Page, loc: Locator) {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const b = (await loc.boundingBox())!;
  const p = { x: b.x + Math.min(b.width / 2, 40), y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await window.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

/** 含被其它模态菜单 aria-hidden 的菜单。 */
const allMenus = (window: Page) => window.locator('[role=menu]');

test('资源管理器:多选后右键再 Esc、改选别处,长按原多选中的行 → 只出一个行菜单,只作用于该行', async ({ window }) => {
  const tree = window.getByRole('tree');
  await tree.getByRole('treeitem', { name: 'src' }).click();
  await tree.getByRole('treeitem', { name: 'a.ts' }).click();
  await tree.getByRole('treeitem', { name: 'b.ts' }).click({ modifiers: ['ControlOrMeta'] });
  await tree.getByRole('treeitem', { name: 'a.ts' }).click({ button: 'right' });
  await expect(window.getByRole('menuitem', { name: EXPLORER_COPY_PATH })).toContainText(ITEMS_COUNT);
  await window.keyboard.press('Escape');
  await expect(allMenus(window)).toHaveCount(0);
  await tree.getByRole('treeitem', { name: 'README.md' }).click();

  await touchLongPress(window, tree.getByRole('treeitem', { name: 'a.ts' }));
  await expect(allMenus(window)).toHaveCount(1);
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: EXPLORER_RENAME })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: EXPLORER_NEW_FILE })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: EXPLORER_COPY_PATH })).not.toContainText(ITEMS_COUNT);
  await window.keyboard.press('Escape');
  await expect(allMenus(window)).toHaveCount(0);
});

test('搜索结果:长按第 N 行 →「消除」移除的是第 N 行', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'c.ts'), 'needle1\nneedle2\nneedle3\nneedle4\nneedle5\nneedle6\n');
  await waitForTestHooks(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeActiveElement({ timeout: 10_000 });
  await input.fill('needle');
  const tree = window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });
  const rows = tree.getByRole('treeitem');
  await expect(rows).toHaveCount(7, { timeout: 10_000 });
  // 先右键第 1 个匹配行再 Esc:长按不得沿用这次登记的行
  await rows.nth(1).click({ button: 'right' });
  await expect(window.getByRole('menuitem', { name: DISMISS })).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(allMenus(window)).toHaveCount(0);

  await touchLongPress(window, rows.nth(5));
  await expect(allMenus(window)).toHaveCount(1);
  await window.getByRole('menu').getByRole('menuitem', { name: DISMISS }).click();
  await expect(rows).toHaveCount(6);
  await expect(tree.getByText('needle5')).toHaveCount(0);
  await expect(tree.getByText('needle1')).toHaveCount(1);
  await expect(tree.getByText('needle6')).toHaveCount(1);
});

// 长按同右键:打开前焦点在 tab 上 → 菜单关闭后焦点回该组活动编辑器(VSCode editorTabsControl onTabContextMenu
// `onHide: () => this.groupsView.activeGroup.focus()`,见 tab-context-menu.spec「右键非活动编辑器 tab … Esc → 焦点回活动编辑器」)
test('编辑器 tab:长按 → tab 菜单;Esc → 焦点回该组活动编辑器', async ({ window }) => {
  await window.locator('text=README.md').first().dblclick();
  const tab = window.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(tab).toHaveCount(1, { timeout: 10_000 });
  const cm = window.locator('[data-editor-panel-root] .cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await tab.focus();
  await touchLongPress(window, tab);
  await expect(allMenus(window)).toHaveCount(1);
  await expect(window.getByRole('menu').getByRole('menuitem', { name: CLOSE })).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(allMenus(window)).toHaveCount(0);
  await expect(cm).toBeActiveElement();
});
