// 窗口矮 / 窄时 toast 仍完整留在窗口里(BDD: src/__tests__/unified-toast-notification/ T11d、T32):
// 1. 400×270 最小窗口里三条错误 toast:显示的每条都不越过窗口上沿,× 的命中测试是 × 本身;放不下的旧通知隐藏(VSCode
//    notificationsToasts layoutContainer),最新的一条总在。
// 2. 放大缩放后的最小窗口(CSS 宽度不足 280 + 24):toast 不伸出左缘;单条 toast 高不过可用高度,正文在 toast 内滚动。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';

/** 打开一个二进制文件 → 一条错误 toast(正文含文件名,各条不同、不合并)。 */
async function openBinary(window: Page, workspaceRoot: string, name: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, name), Buffer.from([0, 1, 2, 0xff, 0xfe, 0, 0x80, 0x81]));
  await openTreeItem(window, name);
  await expect(window.locator('.toast[data-level="error"]', { hasText: name })).toHaveCount(1, { timeout: 10_000 });
}

async function setSize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setSize(w!, h!), [width, height]);
}

async function setZoom(app: ElectronApplication, factor: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(f), factor);
}

/** toast 上沿允许的最高位置:窗口上沿(Windows / Linux 原生标题栏)或 macOS 应用内标题栏底边,再留 12px(TOAST_EDGE_GAP)。 */
function minToastTop(window: Page): Promise<number> {
  return window.evaluate(() => (document.querySelector('[data-titlebar]')?.getBoundingClientRect().bottom ?? 0) + 12);
}

/** 断言显示中的每条 toast 都在标题栏下方留够 12px(亚像素取整容差 0.5px)。 */
async function expectBelowTitleBar(window: Page): Promise<void> {
  const minTop = await minToastTop(window);
  for (const t of await shownToasts(window)) expect(t.top).toBeGreaterThanOrEqual(minTop - 0.5);
}

/** 显示中的 toast 的几何与 × 命中情况(从新到旧:最新在最上)。 */
function shownToasts(window: Page) {
  return window.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.toast')]
      .filter((el) => getComputedStyle(el).display !== 'none')
      .map((el) => {
        const r = el.getBoundingClientRect();
        const x = el.querySelector('.toast__dismiss')!;
        const b = x.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        const body = el.querySelector<HTMLElement>('.toast__body')!;
        return {
          text: el.querySelector('.toast__message')?.textContent ?? '',
          top: r.top,
          left: r.left,
          right: r.right,
          height: r.height,
          dismissHit: hit === x || x.contains(hit),
          bodyScrollable: body.scrollHeight > body.clientHeight,
          bodyOverflow: getComputedStyle(body).overflowY,
        };
      }),
  );
}

test('400×270 窗口三条错误 toast:显示的都在窗口内、× 点得到;放不下的旧通知隐藏,最新的总在', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  const names = ['first-binary-file-with-a-rather-long-name.dat', 'second-binary-file-with-a-rather-long-name.dat', 'third-binary-file-with-a-rather-long-name.dat'];
  for (const name of names) await openBinary(window, workspaceRoot, name);
  await expect.poll(async () => (await shownToasts(window)).length).toBe(3);

  await setSize(electronApp, 400, 270);
  await expect.poll(() => window.evaluate(() => globalThis.innerHeight)).toBeLessThan(300);
  await expect.poll(async () => (await shownToasts(window)).length).toBeLessThan(3);
  const shown = await shownToasts(window);
  expect(shown[0]?.text).toContain(names[2]);
  for (const t of shown) expect(t.dismissHit).toBe(true);
  await expectBelowTitleBar(window);
  // 隐藏的仍在 DOM(计时照常)
  await expect(window.locator('.toast')).toHaveCount(3);

  // 关掉最新的 → 之前隐藏的重新显示
  await window.locator('.toast', { hasText: names[2] }).locator('.toast__dismiss').click();
  await expect.poll(async () => (await shownToasts(window))[0]?.text ?? '').toContain(names[1]);
  await expectBelowTitleBar(window);

  // 窗口变高 → 都显示
  await setSize(electronApp, 1000, 800);
  await expect.poll(async () => (await shownToasts(window)).length).toBe(2);
});

test('放大缩放后的最小窗口:toast 不伸出左缘;单条高不过可用高度,正文在 toast 内滚动、× 点得到', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  await openBinary(window, workspaceRoot, `${'very-long-binary-file-name-'.repeat(8)}.dat`);
  await setSize(electronApp, 400, 270);
  await setZoom(electronApp, 2);
  try {
    await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBeLessThan(280 + 24);
    await expect.poll(async () => (await shownToasts(window)).length).toBe(1);
    const [toast] = await shownToasts(window);
    const innerWidth = await window.evaluate(() => globalThis.innerWidth);
    expect(toast!.left).toBeGreaterThanOrEqual(0);
    expect(toast!.right).toBeLessThanOrEqual(innerWidth);
    expect(toast!.dismissHit).toBe(true);
    expect(toast!.bodyOverflow).toBe('auto');
    expect(toast!.bodyScrollable).toBe(true);
    await expectBelowTitleBar(window);
  } finally {
    await setZoom(electronApp, 1);
  }
});

test('键盘进到可滚动的正文区后 ↓ / ↑ 滚动正文,焦点留在正文区', async ({ window, electronApp, workspaceRoot }) => {
  await openBinary(window, workspaceRoot, `${'very-long-binary-file-name-'.repeat(8)}.dat`);
  await setSize(electronApp, 400, 270);
  await setZoom(electronApp, 2);
  try {
    await expect.poll(async () => (await shownToasts(window))[0]?.bodyScrollable ?? false).toBe(true);
    await window.evaluate(() => globalThis.__continuoTest!.executeCommand('notifications.focusToasts'));
    await expect(window.locator('.toast')).toBeFocused();
    // 可滚动的正文区可经 Tab 获焦(Chromium 键盘可聚焦的滚动容器;从整条 toast Tab 进来的第一站)
    await window.keyboard.press('Tab');
    const body = window.locator('.toast__body');
    await expect(body).toBeFocused();
    await window.keyboard.press('ArrowDown');
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(body).toBeFocused();
    await window.keyboard.press('ArrowUp');
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(body).toBeFocused();
  } finally {
    await setZoom(electronApp, 1);
  }
});

test('不改窗口尺寸的布局变化也重排:隐藏状态栏再显示后,矮窗口里超高 toast 不压进标题栏', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  await openBinary(window, workspaceRoot, `${'very-long-binary-file-name-'.repeat(8)}.dat`);
  await setSize(electronApp, 400, 270);
  await setZoom(electronApp, 2);
  const toggleStatusBar = () =>
    window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.toggleStatusbarVisibility'));
  try {
    await expect.poll(async () => (await shownToasts(window)).length).toBe(1);
    await toggleStatusBar();
    await expect(window.locator('[data-statusbar]')).toHaveCount(0);
    // 状态栏隐藏期间重排一次(可用高度变大)
    await window.evaluate(() => globalThis.dispatchEvent(new Event('resize')));
    await toggleStatusBar();
    await expect(window.locator('[data-statusbar]')).toHaveCount(1);
    await expect
      .poll(async () => {
        const [toast] = await shownToasts(window);
        return (toast?.top ?? 0) - (await minToastTop(window));
      })
      .toBeGreaterThanOrEqual(-0.5);
    expect((await shownToasts(window))[0]!.dismissHit).toBe(true);
  } finally {
    if ((await window.locator('[data-statusbar]').count()) === 0) await toggleStatusBar();
    await setZoom(electronApp, 1);
  }
});
