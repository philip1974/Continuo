// 系统(OS)焦点相关的 e2e 断言。Electron 窗口是否有系统焦点取决于应用是否在前台:机器上别的应用(如并发跑的另一套 Electron
// 测试)在前台时,BrowserWindow#focus 不会把应用切到前台,document.hasFocus() / isFocused() 一直是 false —— 与被测行为无关,
// 此前这类用例因此失败(第七十四轮)。只关心页面里焦点元素的断言比较 document.activeElement,不经这里。
//
// 「能不能验证」不能拿被测状态本身来判(第七十五轮审计 A3):此前「应用没有获焦窗口 → 跳过」在被测代码没把焦点给任何窗口时
// 同样成立,真缺陷被当成环境问题跳过;且 test.skip 一跳就丢掉整条用例后面与焦点无关的断言。现在等不到时先探测此刻能否把焦点
// 给到本应用:已有获焦窗口,或临时开一个空窗口 focus() 拿得到焦点 → 环境没问题,照常失败;探测窗口也拿不到 → 记一条
// annotation、返回 false,用例继续跑后面的断言;全部跑完由 globalSetup 的 teardown 汇总未验证条数告警(helpers/focus-summary.ts)。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { recordUnverifiedFocus } from './focus-summary';

/**
 * 此刻能否把系统焦点给到本应用的窗口:已有获焦窗口 → 能;否则临时开一个不加载页面的空窗口,showInactive 后 focus()(与被测代码
 * 同一个 API,不用 app.focus({ steal: true }) 强抢前台 —— 那会让「别的应用在前台」时也判「能」),等它的 focus 事件(拿得到时
 * 通常几十毫秒内就到),最多 1 秒,用后销毁。拿不到时应用不在前台,销毁它不会把焦点挪给别的窗口(不影响被测状态);拿到了则调用方照常判失败。
 */
export function canAppTakeOsFocus(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(async ({ BrowserWindow }) => {
    if (BrowserWindow.getFocusedWindow() !== null) return true;
    const probe = new BrowserWindow({ show: false, width: 160, height: 100, skipTaskbar: true, title: 'e2e focus probe' });
    try {
      const focused = new Promise<void>((resolve) => {
        probe.once('focus', () => resolve());
        setTimeout(resolve, 1000);
      });
      probe.showInactive();
      probe.focus();
      if (!probe.isFocused()) await focused;
      return probe.isFocused();
    } finally {
      probe.destroy();
    }
  });
}

/**
 * 等 `ready()` 为 `expected`(窗口拿到系统焦点)。等不到:此刻能把焦点给到本应用 → 照常失败(是被测行为的问题);连临时窗口都拿
 * 不到焦点 → 记 annotation、返回 false(系统焦点不是本用例能控制的),不中止用例。验证到了返回 true。
 */
export async function expectOsFocus(
  app: ElectronApplication,
  ready: () => Promise<unknown>,
  expected: unknown = true,
  timeout = 10_000,
): Promise<boolean> {
  try {
    await expect.poll(ready, { timeout }).toEqual(expected);
    return true;
  } catch (err) {
    if (await canAppTakeOsFocus(app)) throw err;
    markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证窗口焦点');
    return false;
  }
}

/** 一条焦点相关断言因系统焦点不受本用例控制而没验证:记 annotation,并进全部跑完后的汇总告警(helpers/focus-summary.ts)。 */
export function markFocusUnverified(description: string): void {
  const info = test.info();
  info.annotations.push({ type: 'focus', description });
  recordUnverifiedFocus(info.titlePath.join(' › '));
}

/** `page` 所在窗口拿到系统焦点(document.hasFocus();须先关掉该页的焦点模拟)。 */
export function expectPageOsFocus(app: ElectronApplication, page: Page): Promise<boolean> {
  return expectOsFocus(app, () => page.evaluate(() => document.hasFocus()));
}
