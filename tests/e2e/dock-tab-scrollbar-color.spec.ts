// dock tab 栏溢出时 dockview 自绘滚动条(.dv-scrollbar,悬停 / 滚动时显示)的滑块色 = --md-scrollbar-slider(VSCode 全局一律
// scrollbarSlider.background,与终端 / 其它滚动条同一 token)。此前未设 --dv-scrollbar-background-color,四套主题都回落
// rgba(255,255,255,0.25),亮色白底几乎看不见。BDD: src/__tests__/design-system/(样式契约「滚动条」)
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_PANEL_TAB } from './helpers/editor';

test('连开 10 个终端:悬停溢出的 dock tab 栏,自绘滚动条滑块色 = --md-scrollbar-slider(dark / light / hcLight)', async ({
  window,
  electronApp,
}) => {
  await waitForTestHooks(window);
  for (let i = 0; i < 10; i++) {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(i + 1, { timeout: 15_000 });
  }
  await electronApp.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const [, h] = w.getSize();
    w.setSize(800, h!);
  });
  // 溢出的 tab 栏:dockview 每次计算都写滑块宽度——溢出时为滑块像素宽,不溢出时为 `width: 0px`(未计算过则无 width)
  const overflowing = window.locator('.dv-dockview .dv-tabs-and-actions-container .dv-scrollable', {
    has: window.locator('.dv-scrollbar[style*="width"]:not([style*="width: 0px"])'),
  });
  await expect(overflowing.first()).toBeVisible({ timeout: 10_000 });
  const scrollable = overflowing.first();
  // 前提:其 tab 容器确实溢出
  expect(
    await scrollable.evaluate((el) => {
      const tabs = el.firstElementChild!;
      return tabs.scrollWidth > tabs.clientWidth;
    }),
  ).toBe(true);

  for (const theme of ['dark', 'light', 'hcLight'] as const) {
    await window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.theme', v), theme);
    const want = await window.evaluate(() => {
      // token 计算值可能被构建压缩成别的写法,经探针元素解析成计算后的颜色再比
      const probe = document.createElement('div');
      probe.style.color = 'var(--md-scrollbar-slider)';
      document.querySelector('.dockview-theme-abyss')!.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(want).toMatch(/^rgba\(/);
    await window.mouse.move(0, 0);
    await scrollable.hover();
    // 滑块底色有 1s 过渡,轮询到终值
    await expect
      .poll(() => scrollable.locator('.dv-scrollbar').evaluate((el) => getComputedStyle(el).backgroundColor), {
        timeout: 5_000,
      })
      .toBe(want);
  }
});
