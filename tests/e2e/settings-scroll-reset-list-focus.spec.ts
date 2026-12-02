// 设置页内容区滚动归零(BDD: settings-panel)与「受信任的域」移除后的焦点(BDD: settings-focus-after-action)。
// - 各分类与搜索结果共用一个滚动容器:切换分类 / 查询改变后回到顶部(VSCode settingsEditor2 settingsTree.scrollTop = 0),
//   此前保留上一页 scrollTop,新页开头被遮住。
// - 移除受信任的域后焦点移到下一项 / 上一项的移除按钮,清空后到添加输入框,不掉到 body。
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_TAB, GENERAL_TAB, SEARCH_SETTINGS, SETTINGS, SETTINGS_NAV } from './helpers/settings';

test('切换分类、开始搜索后内容区回到顶部', async ({ window }) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  const nav = window.getByRole('navigation', { name: SETTINGS_NAV });
  await expect(nav).toBeVisible({ timeout: 10_000 });
  const content = nav.locator('xpath=following-sibling::*[1]');

  const scrollToBottom = () =>
    content.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });

  await nav.getByRole('button', { name: EDITOR_TAB }).click();
  // 编辑器页内容须足够长,滚动后才有意义
  await expect.poll(scrollToBottom).toBeGreaterThan(100);
  await nav.getByRole('button', { name: GENERAL_TAB }).click();
  await expect(nav.getByRole('button', { name: GENERAL_TAB })).toHaveAttribute('aria-current', 'page');
  expect(await content.evaluate((el) => el.scrollTop)).toBe(0);

  await nav.getByRole('button', { name: EDITOR_TAB }).click();
  await expect.poll(scrollToBottom).toBeGreaterThan(100);
  await window.getByRole('textbox', { name: SEARCH_SETTINGS }).fill('font');
  await expect(nav.getByRole('button', { name: GENERAL_TAB })).toBeDisabled();
  expect(await content.evaluate((el) => el.scrollTop)).toBe(0);
});

test('受信任的域:移除后焦点移到下一项 / 上一项的移除按钮,清空后到添加输入框', async ({ window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.manageTrustedDomain'))).toBe(true);
  const row = window.locator('[data-setting-row="workbench.trustedDomains"]');
  await expect(row).toBeVisible({ timeout: 10_000 });
  const input = row.locator('input[type="text"]');
  for (const d of ['a.example', 'b.example', 'c.example']) {
    await input.fill(d);
    await input.press('Enter');
    await expect(row.getByText(d, { exact: true })).toBeVisible();
  }
  const removeButtons = row.locator('li button');
  await expect(removeButtons).toHaveCount(3);
  const activeText = () =>
    window.evaluate(() => {
      const a = document.activeElement;
      if (a === null || a === document.body) return 'body';
      if (a.tagName === 'INPUT') return 'input';
      return a.closest('li')?.querySelector('code')?.textContent ?? a.tagName;
    });

  // 键盘移除中间项 → 焦点到下一项(c)
  await removeButtons.nth(1).focus();
  await window.keyboard.press('Enter');
  await expect(row.getByText('b.example', { exact: true })).toHaveCount(0);
  await expect.poll(activeText).toBe('c.example');

  // 最后一项 → 上一项(a)
  await window.keyboard.press('Enter');
  await expect(row.getByText('c.example', { exact: true })).toHaveCount(0);
  await expect.poll(activeText).toBe('a.example');

  // 清空 → 添加输入框
  await window.keyboard.press('Enter');
  await expect(removeButtons).toHaveCount(0);
  await expect.poll(activeText).toBe('input');
});
