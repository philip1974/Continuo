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

/** 显示中的 toast 的几何与 × 命中情况(从旧到新)。 */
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
  expect(shown.at(-1)?.text).toContain(names[2]);
  for (const t of shown) {
    expect(t.top).toBeGreaterThanOrEqual(0);
    expect(t.dismissHit).toBe(true);
  }
  // 隐藏的仍在 DOM(计时照常)
  await expect(window.locator('.toast')).toHaveCount(3);

  // 关掉最新的 → 之前隐藏的重新显示
  await window.locator('.toast', { hasText: names[2] }).locator('.toast__dismiss').click();
  await expect.poll(async () => (await shownToasts(window)).at(-1)?.text ?? '').toContain(names[1]);
  for (const t of await shownToasts(window)) expect(t.top).toBeGreaterThanOrEqual(0);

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
    expect(toast!.top).toBeGreaterThanOrEqual(0);
    expect(toast!.dismissHit).toBe(true);
    expect(toast!.bodyOverflow).toBe('auto');
    expect(toast!.bodyScrollable).toBe(true);
  } finally {
    await setZoom(electronApp, 1);
  }
});
