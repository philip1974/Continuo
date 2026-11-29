// 系统(OS)焦点相关的 e2e 断言。Electron 窗口是否有系统焦点取决于应用是否在前台:机器上别的应用(如并发跑的另一套 Electron
// 测试)在前台时,BrowserWindow#focus 不会把应用切到前台,document.hasFocus() / isFocused() 一直是 false —— 与被测行为无关,
// 此前这类用例因此失败(第七十四轮)。只关心页面里焦点元素的断言比较 document.activeElement,不经这里。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';

/** 应用是否在前台(有获焦窗口)。 */
export function appHasOsFocus(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow() !== null);
}

/**
 * 等 `ready()` 为真(窗口拿到系统焦点);等不到且应用不在前台 → 跳过本用例(系统焦点不是本用例能控制的),应用在前台却等不到 →
 * 照常失败。
 */
export async function expectOsFocus(
  app: ElectronApplication,
  ready: () => Promise<unknown>,
  expected: unknown = true,
  timeout = 10_000,
): Promise<void> {
  try {
    await expect.poll(ready, { timeout }).toEqual(expected);
  } catch (err) {
    test.skip(!(await appHasOsFocus(app)), '应用不在前台(别的应用占着系统焦点),无法验证窗口焦点');
    throw err;
  }
}

/** `page` 所在窗口拿到系统焦点(document.hasFocus();须先关掉该页的焦点模拟)。 */
export function expectPageOsFocus(app: ElectronApplication, page: Page): Promise<void> {
  return expectOsFocus(app, () => page.evaluate(() => document.hasFocus()));
}
