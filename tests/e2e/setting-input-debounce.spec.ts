// 设置页数字框防抖提交(VSCode settingsEditor2 SETTING_UPDATE_SLOW_DEBOUNCE 1000ms;BDD: src/__tests__/setting-item-row/)。
// 键入 1000:中途合法前缀 10 不存盘(此前 10 已提交,所有窗口字号变 10,框里却显示 1000 + 越界红字);
// 键入 16 停下 → 生效,另一窗口同步。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { openSettings, settingNumberInput, settingsSearch } from './helpers/settings';

const dirs: string[] = [];
test.afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const fontSize = (page: Page) =>
  page.evaluate(() => globalThis.__continuoTest!.getSettingValue('editor.fontSize'));

async function openSecondWindow(app: ElectronApplication): Promise<Page> {
  const dir = mkdtempSync(path.join(tmpdir(), 'setting-debounce-ws-'));
  dirs.push(dir);
  const next = app.waitForEvent('window');
  // e2e 下应用菜单被禁用,走 macOS open-file 入口开新窗口(同 workspace-snapshot.spec)
  await app.evaluate(({ app: electronApp }, p) => {
    electronApp.emit('open-file', { preventDefault: () => undefined }, p);
  }, dir);
  const page = await next;
  await page.waitForLoadState('domcontentloaded');
  await waitForAppReady(page);
  await waitForTestHooks(page);
  return page;
}

test('键入 1000 不提交中途的 10、红字提示范围;键入 16 停下后生效且第二窗口同步', async ({ electronApp, window }) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  const w2 = await openSecondWindow(electronApp);
  await window.bringToFront();

  await openSettings(window);
  await settingsSearch(window).fill('@id:editor.fontSize');
  const input = settingNumberInput(window, 'editor.fontSize');
  await expect(input).toHaveValue('13');

  await input.click();
  await input.press('ControlOrMeta+a');
  await input.pressSequentially('1000', { delay: 150 });
  await expect(input).toHaveValue('1000');
  // 停下超过防抖时长:越界不提交,中途的 10 也没提交
  await window.waitForTimeout(1_800);
  expect(await fontSize(window)).toBeUndefined();
  expect(await fontSize(w2)).toBeUndefined();
  await expect(input).toHaveValue('1000');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  const err = window.locator('[id="setting-error-editor.fontSize"]');
  await expect(err).toBeVisible();
  await expect(err).toHaveText(/10.*28/);
  await expect(window.locator('[data-setting-row="editor.fontSize"]')).not.toHaveAttribute('data-modified', 'true');

  await input.press('ControlOrMeta+a');
  await input.pressSequentially('16');
  await expect(err).toHaveCount(0);
  await expect.poll(() => fontSize(window)).toBe(16);
  await expect.poll(() => fontSize(w2)).toBe(16);
  await expect(input).toHaveValue('16');
});
