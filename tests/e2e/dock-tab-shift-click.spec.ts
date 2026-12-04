// BDD:src/__tests__/dock-no-floating-groups —— dock tab 上 Shift + 单击只激活该 tab,不把面板弹成浮动组
// (VSCode Shift + 单击 tab 从不浮动;dockview 默认会 addFloatingGroup → `.dv-resize-container`)。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import { dockHeaderMoreActionsButton } from './helpers/explorer';
import { SETTINGS, TERMINAL_TAB } from './helpers/settings';

const EDITOR_DOCK_TAB = /^(编辑器|Editor|편집기)$/;
const EDITOR_2_DOCK_TAB = /^(编辑器 2|Editor 2|편집기 2)/;

const dockTab = (win: Page, name: RegExp) => win.locator('.dv-tab').filter({ has: win.getByRole('tab', { name }) });

async function shiftClickActivates(win: Page, name: RegExp): Promise<void> {
  const tab = dockTab(win, name);
  await expect(tab).toHaveCount(1);
  await tab.click({ modifiers: ['Shift'] });
  await expect(tab).toHaveClass(/dv-active-tab/);
  await expect(win.locator('.dv-resize-container')).toHaveCount(0);
}

test('Shift + 单击设置 / 终端 / 编辑器组的 dock tab:只激活该 tab,不出现浮动组', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const groups = window.locator('[data-editor-panel-root]');
  await expect(groups.first().locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await groups.first().locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });

  await window.keyboard.press('ControlOrMeta+Comma');
  await expect(dockTab(window, SETTINGS)).toHaveCount(1, { timeout: 10_000 });

  await dockHeaderMoreActionsButton(window).click();
  const menu = window.getByRole('menu').last();
  await menu.getByRole('menuitem', { name: TERMINAL_TAB }).click();
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT })).toBeVisible({ timeout: 15_000 });

  for (const name of [EDITOR_DOCK_TAB, SETTINGS, TERMINAL_PANEL_TAB, EDITOR_2_DOCK_TAB, SETTINGS]) {
    await shiftClickActivates(window, name);
  }
});
