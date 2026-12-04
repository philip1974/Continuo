// macOS ⌃+单击 = 右键:只弹菜单,不执行左键动作(VSCode breakpointEditorContribution / multiEditorTabsControl
// `isMacintosh && ctrlKey` 直接返回)。只在 macOS 跑(平台分支由单测覆盖:breakpoint-gutter.spec / shared-tab.spec)。
// 原生菜单(编辑器右键)换成记录器,不真正弹出、不点其中任何项。
// BDD: src/__tests__/debug-user-controls/、src/__tests__/shared-tab/
import type { ElectronApplication } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { SETTINGS } from './helpers/settings';

test.skip(process.platform !== 'darwin', '⌃+单击 = 右键只在 macOS');

async function stubNativeMenus(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {};
  });
}

test('⌃+单击断点 gutter:不新增断点;普通单击照常新增', async ({ electronApp, window }) => {
  await stubNativeMenus(electronApp);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const line = window.locator('.cm-line').first();
  await expect(line).toContainText('export const a', { timeout: 10_000 });
  const gutter = (await window.locator('.cm-breakpoint-gutter').first().boundingBox())!;
  const l1 = (await line.boundingBox())!;
  const x = gutter.x + gutter.width / 2;
  const y = l1.y + l1.height / 2;
  await window.keyboard.down('Control');
  await window.mouse.click(x, y);
  await window.keyboard.up('Control');
  await window.waitForTimeout(300);
  await expect(window.locator('.cm-debug-breakpoint-marker')).toHaveCount(0);
  await window.mouse.click(x, y);
  await expect(window.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
});

test('⌃+单击非活动 dock tab:不激活它,弹出 tab 菜单;Esc 后焦点回编辑器', async ({ electronApp, window }) => {
  await stubNativeMenus(electronApp);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await window.getByRole('button', { name: SETTINGS }).click();
  const settingsTab = window.locator('.dv-tab [role=tab]', { hasText: /^(设置|Settings|설정)/ });
  await expect(settingsTab).toBeVisible({ timeout: 10_000 });
  const editorTab = window.locator('.dv-tab [role=tab]', { hasText: /^(编辑器|Editor|편집기)$/ });
  await editorTab.click();
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await expect(settingsTab).toHaveAttribute('aria-selected', 'false');

  await settingsTab.click({ modifiers: ['Control'] });
  await expect(window.getByRole('menu')).toBeVisible({ timeout: 5_000 });
  await expect(settingsTab).toHaveAttribute('aria-selected', 'false');
  await window.keyboard.press('Escape');
  await expect(window.getByRole('menu')).toHaveCount(0);
  await expect(settingsTab).toHaveAttribute('aria-selected', 'false');
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('ctrl-click');
  await expect(cm).toContainText('ctrl-click');
});
