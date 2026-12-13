// popout 子窗里的终端按子窗的缩放比例(devicePixelRatio)算 cell 与行列(BDD:device-pixel-ratio-change「终端换窗口」)。
// 修前 xterm 一直用主窗(只在首次 open 时取窗口):子窗 DPR 变了按过期 cell 重算,主窗 DPR 变了反而改到子窗终端。
// DPR 用 CDP Emulation.setDeviceMetricsOverride 模拟(不改系统设置)。
import type { CDPSession, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { DOCK_POPOUT, TERMINAL_PANEL_TAB } from './helpers/editor';

const HOST = '[data-testid=terminal-panel-view-xterm-host]';

/** 模拟 DPR,返回页面实际的 devicePixelRatio(1.1 会以单精度存:1.100000023…)。 */
async function setDpr(cdp: CDPSession, page: Page, dpr: number): Promise<number> {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr, mobile: false });
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(dpr, 5);
  return page.evaluate(() => devicePixelRatio);
}

/**
 * 在子窗终端里跑 `stty size` 取 PTY 行列(经主窗测试钩子读活动终端文本),并经测试钩子读 xterm 渲染所用的 devicePixelRatio 与
 * CSS cell 宽(cell 宽 × DPR = 整数设备像素)。
 */
async function geometry(
  main: Page,
  child: Page,
  marker: string,
): Promise<{ cols: number; rows: number; dpr: number; cellWidth: number; xtermCols: number }> {
  await child.keyboard.type(`echo ${marker}; stty size\n`);
  let size: [number, number] = [0, 0];
  await expect
    .poll(
      async () => {
        const text = await main.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');
        const at = text.lastIndexOf(`${marker}\n`);
        const m = at < 0 ? null : /^(\d+) (\d+)$/m.exec(text.slice(at + marker.length + 1));
        size = m ? [Number(m[1]), Number(m[2])] : [0, 0];
        return size[0];
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  const render = (await main.evaluate(() => globalThis.__continuoTest!.readActiveTerminalRender()))!;
  const [rows, cols] = size;
  return { rows, cols, dpr: render.devicePixelRatio!, cellWidth: render.cellWidth!, xtermCols: render.cols };
}

test('popout 子窗 DPR 变化后终端行列按子窗重算;主窗 DPR 变化不影响子窗终端', async ({ electronApp, window }) => {
  test.setTimeout(120_000);
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const tab = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  // 终端先在主窗里建好(xterm 已 open 在主窗)再弹出 —— 弹出前还没建好的终端会直接在子窗里 open,测不到换窗口
  await expect(window.locator(`${HOST} .xterm-screen`)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalRender()?.cols ?? 0)).toBeGreaterThan(0);
  await window.locator('.dv-groupview', { has: tab }).getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.locator(`${HOST} .xterm-screen`)).toBeVisible({ timeout: 15_000 });
  await child.locator(HOST).click();

  const mainCdp = await window.context().newCDPSession(window);
  const childCdp = await child.context().newCDPSession(child);
  await childCdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const mainDpr = await window.evaluate(() => devicePixelRatio);

  // 子窗换 DPR:xterm 按子窗 DPR 重算 cell(cell 宽 × 子窗 DPR = 整数设备像素),PTY 行列随之按它重算(修前一直按主窗 DPR)
  const before = await geometry(window, child, 'D0');
  expect(before.dpr).toBe(mainDpr);
  const childDpr = await setDpr(childCdp, child, mainDpr === 1.1 ? 1.4 : 1.1);
  await expect.poll(async () => (await geometry(window, child, 'D1')).dpr, { timeout: 20_000 }).toBeCloseTo(childDpr, 5);
  const atChild = await geometry(window, child, 'D2');
  const device = atChild.cellWidth * childDpr;
  expect(Math.abs(device - Math.round(device))).toBeLessThan(1e-3);
  expect(atChild.cols).toBe(atChild.xtermCols);
  expect(await window.evaluate(() => devicePixelRatio)).toBe(mainDpr);

  // 主窗换 DPR:子窗终端的 DPR、cell 与行列不变
  await setDpr(mainCdp, window, mainDpr === 1.5 ? 1.75 : 1.5);
  await child.waitForTimeout(1_000);
  const afterMain = await geometry(window, child, 'D3');
  expect({ cols: afterMain.cols, rows: afterMain.rows, cellWidth: afterMain.cellWidth }).toEqual({
    cols: atChild.cols,
    rows: atChild.rows,
    cellWidth: atChild.cellWidth,
  });
  expect(afterMain.dpr).toBeCloseTo(childDpr, 5);

  await mainCdp.send('Emulation.clearDeviceMetricsOverride');
  await childCdp.send('Emulation.clearDeviceMetricsOverride');
});
