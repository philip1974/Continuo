// Theme 切换:Settings → 通用 → general.theme select.
// 从 dark 切到 light → html.dark 移除;切回 → 加上.
import { test, expect } from './fixtures/electron-app';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { capturePixels } from './helpers/pixels';
import { DOCK_POPOUT } from './helpers/editor';
import {
  DARK_THEME,
  LIGHT_THEME,
  SETTINGS,
  SETTINGS_NAV,
} from './helpers/settings';

test('通用 → 主题切到 light → html.dark 移除', async ({ window }) => {
  // 默认 dark:html 上有 .dark
  // index.html 静态带 class="dark":先等应用就绪(ThemeProvider 已生效),默认 dark 断言才有意义
  await waitForAppReady(window);
  await expect(window.locator('html')).toHaveClass(/dark/);

  // 打开 Settings,留在「通用」tab(默认首项)
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });

  // 找到 general.theme 行的 SegmentedControl,点 light option
  const lightBtn = window
    .locator('button, [role=tab]')
    .filter({ hasText: LIGHT_THEME });
  await expect(lightBtn.first()).toBeVisible();
  await lightBtn.first().click();

  await expect(window.locator('html')).not.toHaveClass(/dark/);

  // 切回默认暗色
  const darkBtn = window
    .locator('button, [role=tab]')
    .filter({ hasText: DARK_THEME });
  await darkBtn.first().click();
  await expect(window.locator('html')).toHaveClass(/dark/);
});

// 第 145 轮 B 组:全应用没有 color-scheme → 暗色 / 高对比深色下原生控件按浅色绘制(未勾选复选框是亮白方块)。主题根按明暗声明
// color-scheme(popout 子窗同)。BDD: src/__tests__/design-system/(style-contracts「主题根 color-scheme」)
test('原生控件按主题明暗绘制:color-scheme 随主题(含 popout 子窗),暗色下未勾选复选框不是亮白方块', async ({ window, electronApp }) => {
  test.setTimeout(60_000);
  await waitForAppReady(window);
  await waitForTestHooks(window);
  await window.getByRole('button', { name: DOCK_POPOUT }).first().click();
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const popout = electronApp.windows().find((w) => w.url().includes('popout=1'))!;
  const scheme = (p: typeof window) => p.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  /** 页面左上角临时放一个未勾选复选框,取其中心亮度(0–255)。 */
  const checkboxLuma = async (): Promise<number> => {
    await window.evaluate(() => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = 'ui490-probe';
      box.style.cssText = 'position:fixed;left:200px;top:200px;width:24px;height:24px;margin:0;z-index:2147483647;outline:none';
      document.body.append(box);
    });
    const px = await capturePixels(electronApp, window, { x: 200, y: 200, width: 24, height: 24 });
    await window.evaluate(() => document.getElementById('ui490-probe')?.remove());
    const [r, g, b] = px.at(12, 12);
    return (r + g + b) / 3;
  };
  for (const [theme, expected] of [
    ['light', 'light'],
    ['dark', 'dark'],
    ['hcDark', 'dark'],
    ['hcLight', 'light'],
  ] as const) {
    await window.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);
    await expect.poll(() => scheme(window)).toBe(expected);
    await expect.poll(() => scheme(popout)).toBe(expected);
    const luma = await checkboxLuma();
    if (expected === 'dark') expect(luma, theme).toBeLessThan(128);
    else expect(luma, theme).toBeGreaterThan(128);
  }
});
