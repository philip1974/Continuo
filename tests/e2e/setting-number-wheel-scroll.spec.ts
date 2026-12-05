// 滚轮经过已聚焦的设置数字框:滚动设置列表、不改值(BDD: settings-panel)。
// Chromium 对已聚焦 type=number 的滚轮默认是步进数值:此前聚焦「字号」后向下滚 3 格,列表不动、字号 13 → 10 并 1 秒后提交到
// 所有窗口;聚焦「缩放级别」后向上滚一格全局放大。VSCode 设置树列表(ScrollableElement alwaysConsumeMouseWheel)自己滚动并
// preventDefault,数字步进不执行。
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_TAB, GENERAL_TAB, openSettingsTab, settingNumberInput, SETTINGS_NAV } from './helpers/settings';

const setSize = (app: ElectronApplication, w: number, h: number) =>
  app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setSize(width!, height!), [w, h] as const);

const settingValue = (page: Page, id: string) =>
  page.evaluate((k) => globalThis.__continuoTest!.getSettingValue(k), id);

async function wheelOverFocused(window: Page, id: string, tab: RegExp, deltaY: number): Promise<void> {
  await openSettingsTab(window, tab);
  const content = window.getByRole('navigation', { name: SETTINGS_NAV }).locator('xpath=following-sibling::*[1]');
  await content.evaluate((el) => {
    el.scrollTop = 0;
  });
  const input = settingNumberInput(window, id);
  await input.click();
  await expect(input).toBeFocused();
  const before = await input.inputValue();
  // 点击可能把框滚进视口:以点击后的位置为基准
  const top = await content.evaluate((el) => el.scrollTop);
  for (let i = 0; i < 3; i++) await window.mouse.wheel(0, deltaY);
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(top);
  // 等过数字框防抖提交(1s):值不变、设置未写入
  await window.waitForTimeout(1_500);
  await expect(input).toHaveValue(before);
  expect(await settingValue(window, id)).toBeUndefined();
}

test('聚焦「字号」后在框上滚轮:列表滚动、字号不变', async ({ electronApp, window }) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  await setSize(electronApp, 1000, 600);
  await wheelOverFocused(window, 'editor.fontSize', EDITOR_TAB, 100);
});

test('聚焦「缩放级别」后在框上滚轮:列表滚动、缩放级别不变', async ({ electronApp, window }) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  await setSize(electronApp, 1000, 600);
  // 向下滚(列表在顶部时向上滚无处可滚;向下滚同样会步进数值)
  await wheelOverFocused(window, 'window.zoomLevel', GENERAL_TAB, 100);
});
