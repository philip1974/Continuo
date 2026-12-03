// Cmd+P + 直接 Enter → 打开第一项.
import { test, expect } from './fixtures/with-workspace';
import { openQuickOpen, quickOpenInput, quickOpenOptionName, quickOpenOptions } from './helpers/palette';

test('Cmd+P → Enter → 第一项打开', async ({ window }) => {
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await expect(input).toBeVisible();
  await expect(window.locator('.wm-modal-content')).toContainText('a.ts', {
    timeout: 10_000,
  });

  // 第一项的文件名
  const firstName = await quickOpenOptionName(quickOpenOptions(window).first());
  expect(firstName).toBeTruthy();

  await window.keyboard.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });

  // 打开的正是第一项
  await expect(window.locator('header').first()).toContainText(firstName, { timeout: 5_000 });
});
