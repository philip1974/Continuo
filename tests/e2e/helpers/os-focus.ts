// 系统(OS)焦点相关的 e2e 断言。Electron 窗口是否有系统焦点取决于应用是否在前台:机器上别的应用(如并发跑的另一套 Electron
// 测试)在前台时,BrowserWindow#focus 不会把应用切到前台,document.hasFocus() / isFocused() 一直是 false —— 与被测行为无关,
// 此前这类用例因此失败(第七十四轮)。只关心页面里焦点元素的断言比较 document.activeElement(下面的 toBeActiveElement),
// 不用 Playwright toBeFocused —— 它还要求 document.hasFocus(),关掉焦点模拟后取决于系统前台(第二百轮:explorer-drag-out 等)。
//
// 「能不能验证」不能拿被测状态本身来判(第七十五轮审计 A3):此前「应用没有获焦窗口 → 跳过」在被测代码没把焦点给任何窗口时
// 同样成立,真缺陷被当成环境问题跳过;且 test.skip 一跳就丢掉整条用例后面与焦点无关的断言。现在等不到时先探测此刻能否把焦点
// 给到本应用:已有获焦窗口,或临时开一个空窗口 focus() 拿得到焦点 → 环境没问题,照常失败;探测窗口也拿不到 → 记一条
// annotation、返回 false,用例继续跑后面的断言;全部跑完由 globalSetup 的 teardown 汇总未验证条数告警(helpers/focus-summary.ts)。
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { recordUnverifiedFocus } from './focus-summary';

/**
 * 加了 `toBeActiveElement` 的 expect(fixtures 导出的 expect 即此):`await expect(locator).toBeActiveElement()` 等到 locator
 * 唯一匹配的元素是其所在文档(或 shadow root)的 activeElement;`.not` 取反(唯一匹配的元素不是 activeElement,或没有匹配)。
 * 与 toBeFocused 的区别只在不看 document.hasFocus():页面内焦点不随系统前台变。匹配多个元素时两种方向都失败(同 strict 模式)。
 */
export const focusExpect = expect.extend({
  async toBeActiveElement(locator: Locator, options?: { timeout?: number }) {
    const state = () =>
      locator.evaluateAll((els) =>
        els.length > 1
          ? `匹配 ${els.length} 个元素`
          : els.length === 1 && (els[0]!.getRootNode() as Document | ShadowRoot).activeElement === els[0],
      );
    const wanted = !this.isNot;
    let actual: unknown;
    try {
      await expect.poll(async () => (actual = await state()), { timeout: options?.timeout ?? this.timeout }).toBe(wanted);
    } catch {
      // 等不到期望状态:actual 为最后一次读到的状态
    }
    // .not 时 Playwright 对 pass 取反:匹配多个(actual 为字符串)须仍判失败
    const pass = this.isNot ? actual !== false : actual === true;
    return {
      name: 'toBeActiveElement',
      pass,
      expected: wanted,
      actual,
      message: () =>
        `${this.utils.matcherHint('toBeActiveElement', locator.toString(), '', { isNot: this.isNot })}\n\n` +
        `期望${this.isNot ? '不' : ''}是所在文档的 activeElement,实际:${String(actual)}`,
    };
  },
});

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

/**
 * `page` 所在的 BrowserWindow 此刻是否有系统焦点(主进程 isFocused)。不能看 document.hasFocus():页面经 CDP 收到过点击 / 按键后,
 * 即使窗口没有系统焦点(应用不在前台、app.hide() 后)它也恒为 true(第八十二轮审计)。
 */
export async function isPageWindowFocused(app: ElectronApplication, page: Page): Promise<boolean> {
  const win = await app.browserWindow(page);
  try {
    return await win.evaluate((w) => !w.isDestroyed() && w.isFocused());
  } finally {
    await win.dispose();
  }
}

/** `page` 所在窗口拿到系统焦点:主进程看该窗口 isFocused,页面里 document.hasFocus() 也为 true(须先关掉该页的焦点模拟)。 */
export function expectPageOsFocus(app: ElectronApplication, page: Page): Promise<boolean> {
  return expectOsFocus(
    app,
    async () => (await isPageWindowFocused(app, page)) && (await page.evaluate(() => document.hasFocus())),
  );
}

/**
 * 记录此后应用对窗口调用的 BrowserWindow#focus(被激活窗口的 URL),返回读取函数。用来断言应用激活了 / 没激活哪个窗口 —— 产品行为,
 * 与系统焦点(应用不在前台时 getFocusedWindow 一直是 null)无关。canAppTakeOsFocus 的探测窗口不加载页面(URL 为空),不计入。
 * 再次调用清空记录。
 */
export async function recordWindowFocusCalls(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { __e2eFocusCalls?: string[]; __e2eFocusHooked?: boolean };
    g.__e2eFocusCalls = [];
    if (g.__e2eFocusHooked) return;
    g.__e2eFocusHooked = true;
    const proto = BrowserWindow.prototype as unknown as { focus: (this: Electron.BrowserWindow) => void };
    const orig = proto.focus;
    proto.focus = function (this: Electron.BrowserWindow) {
      const url = this.webContents.getURL();
      if (url !== '') g.__e2eFocusCalls?.push(url);
      return orig.call(this);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { __e2eFocusCalls?: string[] }).__e2eFocusCalls ?? []);
}

/**
 * 开始记录 `page` 所在 BrowserWindow 失去系统焦点(主进程 blur 事件)的次数,返回读取函数。窗口失去系统焦点时 Chromium 会提交
 * 进行中的输入法组字(焦点模拟也挡不住;真实输入法同样如此),慢速组字的用例据此区分「别的应用抢了前台」与被测行为的问题 ——
 * 不拿被测状态本身来判。
 */
export async function countWindowBlurs(app: ElectronApplication, page: Page): Promise<() => Promise<number>> {
  const win = await app.browserWindow(page);
  await win.evaluate((w) => {
    const g = w as unknown as { __e2eBlurs?: number };
    g.__e2eBlurs = 0;
    w.on('blur', () => {
      g.__e2eBlurs = (g.__e2eBlurs ?? 0) + 1;
    });
  });
  return () => win.evaluate((w) => (w as unknown as { __e2eBlurs?: number }).__e2eBlurs ?? 0);
}
