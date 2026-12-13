// 隐私:主窗与 popout 子窗都关掉 Chromium 拼写检查,会话拼写服务也关(Windows / Linux 不从 Google CDN 下载词典)。
// Electron 不暴露窗口生效的 webPreferences.spellcheck(由 spellcheck-disabled 单测钉 buildCommonWebPreferences);这里验运行中的会话。
// VSCode windows.ts defaultBrowserWindowOptions 同(spellcheck: false)。BDD: src/__tests__/spellcheck-disabled/
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { DOCK_POPOUT, TERMINAL_PANEL_TAB } from './helpers/editor';

test('主窗与 popout 子窗所在会话的拼写检查关闭(webPreferences.spellcheck=false 见单测)', async ({ electronApp, window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const tab = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  await window.locator('.dv-groupview', { has: tab }).getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length).toBe(2);

  const prefs = await electronApp.evaluate(({ BrowserWindow, session }) => ({
    session: session.defaultSession.isSpellCheckerEnabled(),
    windows: BrowserWindow.getAllWindows().map((w) => w.webContents.session.isSpellCheckerEnabled()),
  }));
  expect(prefs.session).toBe(false);
  expect(prefs.windows).toEqual([false, false]);
});
