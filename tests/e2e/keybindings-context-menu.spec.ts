// 快捷键页行右键菜单(VSCode keybindingsEditor onContextMenu,BDD: src/__tests__/list-context-menus/):右键 / Shift+F10 打开、
// 删除快捷键 → 未绑定、重置快捷键 → 恢复默认、Esc 焦点回到原处。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { KEYBINDINGS_TAB, openSettingsTab } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const REMOVE = /^(删除快捷键|Remove Hotkey|단축키 제거)$/;
const RESET = /^(重置快捷键|Reset Hotkey|단축키 초기화)$/;
const CHANGE = /^(更改快捷键…|Change Hotkey…|단축키 변경…)$/;
const COPY_ID = /^(复制命令 ID|Copy Command ID|명령 ID 복사)$/;
const UNBOUND = /(未绑定|Unbound|바인딩 없음)/;

test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

const row = (window: Page, id: string) => window.locator(`[data-keybinding-row="${id}"]`);

test('右键「删除快捷键」→ 未绑定;右键「重置快捷键」→ 恢复默认键', async ({ window, electronApp }) => {
  // 本例不验证焦点:恢复焦点模拟。关着时系统层窗口失焦会送到页面,而菜单在窗口失焦时关闭(menu-surface,同 VSCode)——
  // 全量 e2e 里系统焦点变动曾在点「重置快捷键」途中关掉菜单(菜单项 detached、之后再不出现)。
  await (await window.context().newCDPSession(window)).send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = row(window, 'settings.toggle');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  const keys = settingsRow.getByTestId('keybinding-keys');
  await expect(keys).toBeVisible();

  await settingsRow.locator('span').first().click({ button: 'right' });
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: CHANGE })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: RESET })).toHaveAttribute('aria-disabled', 'true');
  await menu.getByRole('menuitem', { name: COPY_ID }).click();
  await expect
    .poll(() => electronApp.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 5_000 })
    .toBe('settings.toggle');

  await settingsRow.locator('span').first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: REMOVE }).click();
  await expect(menu).toHaveCount(0);
  await expect(settingsRow).toContainText(UNBOUND);
  await expect(keys).toHaveCount(0);

  await settingsRow.locator('span').first().click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: REMOVE })).toHaveAttribute('aria-disabled', 'true');
  await menu.getByRole('menuitem', { name: RESET }).click();
  await expect(menu).toHaveCount(0);
  await expect(keys).toBeVisible();
});

test('行内编辑按钮聚焦时 Shift+F10 → 该行菜单;Esc → 焦点回到该按钮', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = row(window, 'settings.toggle');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  const edit = settingsRow.locator('[data-keybinding-edit]');
  await edit.focus();
  await window.keyboard.press('Shift+F10');
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: CHANGE })).toBeVisible();
  const btnBox = (await edit.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(Math.abs(menuBox.y - (btnBox.y + btnBox.height))).toBeLessThan(40);
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(edit).toBeActiveElement();
});

// VSCode keybindingsEditor 改完 this.focus():有当前条目选中它,否则聚焦搜索框(BDD: src/__tests__/settings-focus-after-action/)。
const SEARCH_COMMANDS = /^(搜索命令名|Search commands|명령어)/;
const MAC = process.platform === 'darwin';

test('按快捷键过滤时右键「删除快捷键」→ 行被滤掉,焦点回搜索框(不掉 body)', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.fill(MAC ? 'cmd+b' : 'ctrl+b');
  const explorerRow = row(window, 'explorer.toggleSidebar');
  await expect(explorerRow).toBeVisible({ timeout: 10_000 });
  await explorerRow.locator('span').first().click({ button: 'right' });
  await window.getByRole('menu').getByRole('menuitem', { name: REMOVE }).click();
  await expect(explorerRow).toHaveCount(0);
  await expect(search).toBeActiveElement();
});

test('按快捷键过滤时右键「更改快捷键…」录新组合 Enter 保存 → 行被滤掉,焦点回搜索框', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.fill(MAC ? 'cmd+,' : 'ctrl+,');
  const settingsRow = row(window, 'settings.toggle');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('span').first().click({ button: 'right' });
  await window.getByRole('menu').getByRole('menuitem', { name: CHANGE }).click();
  const area = window.getByTestId('keybinding-capture-area');
  await expect(area).toBeActiveElement();
  await window.keyboard.press(MAC ? 'Alt+Meta+9' : 'Control+Alt+9');
  await expect(area).toContainText('9');
  await window.keyboard.press('Enter');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect(settingsRow).toHaveCount(0);
  await expect(search).toBeActiveElement();
});

// VSCode filterByText 先去首尾引号再匹配:引号查询里的无修饰单键(`"f5"`)也按键位精确匹配。
const SHOW_SAME = /^(显示相同的快捷键|Show Same Hotkeys|같은 단축키 표시)$/;
test('右键「继续」(F5)「显示相同的快捷键」→ 列出 F5 的绑定,不连带 ⇧F5', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const continueRow = row(window, 'workbench.action.debug.continue');
  await expect(continueRow).toBeVisible({ timeout: 10_000 });
  await continueRow.locator('span').first().click({ button: 'right' });
  await window.getByRole('menu').getByRole('menuitem', { name: SHOW_SAME }).click();
  await expect(window.getByRole('textbox', { name: SEARCH_COMMANDS })).toHaveValue('"f5"');
  await expect(continueRow).toBeVisible();
  await expect(row(window, 'workbench.action.debug.stop')).toHaveCount(0);
});

test('右键行后 Esc:焦点回到该行,行上画出键盘焦点环(focus-ring 轮廓)', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = row(window, 'settings.toggle');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('span').first().click({ button: 'right' });
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: CHANGE })).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(settingsRow).toBeActiveElement();
  const outline = await settingsRow.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, visible: el.matches(':focus-visible') };
  });
  expect(outline.visible).toBe(true);
  expect(outline.style).toBe('solid');
  expect(outline.width).toBe('1px');
  await window.screenshot({ path: test.info().outputPath('keybinding-row-focus-ring.png') });
});
