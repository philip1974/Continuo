// 高对比度下终端查找装饰照 VSCode(terminal.findMatchBackground / findMatchHighlightBackground hcDark 为 null,边框 contrastActiveBorder):
// 不铺底,当前 / 其它匹配都画 contrastActiveBorder 轮廓。此前生产构建把 HC 底色 #000000 / #ffffff 压成 3 位 hex,token 校验只认
// #RRGGBB → 整组退回暗色兜底配色(蓝底浅蓝框)。亮 / 暗主题与编辑器查找同色(混合到终端底色的 #rrggbb)。
// BDD: src/__tests__/terminal-search/(S13)。走真实 PTY 与 shell。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';

const SEARCH_INPUT = /^(查找|Find|찾기)$/;

/** 视口内全部查找装饰的 outline 颜色 / 线型与底色(xterm 把 matchBorder 写成内联 outline)。 */
const decorationStyles = (win: Page): Promise<{ outline: string; style: string; background: string }[]> =>
  win.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.xterm-find-result-decoration')].map((el) => {
      const cs = getComputedStyle(el);
      return { outline: cs.outlineColor, style: cs.outlineStyle, background: cs.backgroundColor };
    }),
  );

const setTheme = (win: Page, theme: string): Promise<void> =>
  win.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);

test('高对比度深 / 浅:终端查找装饰无底色、轮廓为 contrastActiveBorder;切回暗色恢复编辑器同色', async ({ window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB }).first()).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  const termInput = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(termInput).toBeVisible({ timeout: 15_000 });
  await termInput.focus();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');
  // 罕见串 wqzxj(命令行用 '' 拆开,只有输出参与匹配):3 处
  await window.keyboard.type("echo wqz''xj wqz''xj wqz''xj; echo ui779-done");
  await window.keyboard.press('Enter');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .toMatch(/^ui779-done$/m);

  await window.keyboard.press('ControlOrMeta+f');
  const input = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.fill('wqzxj');
  await expect(input.locator('xpath=..').getByRole('status')).toHaveText(/^\d \/ 3$/, { timeout: 5_000 });

  // 暗色:其它匹配的轮廓 = 警告色 60% 混合到终端底色(非 HC 轮廓色)
  await expect.poll(async () => (await decorationStyles(window)).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
  const dark = await decorationStyles(window);
  expect(dark.map((d) => d.outline)).not.toContain('rgb(243, 133, 24)');

  // 主题切换后下一帧按当前词重搜(S13)
  for (const [theme, border] of [
    ['hcDark', 'rgb(243, 133, 24)'],
    ['hcLight', 'rgb(0, 107, 189)'],
  ] as const) {
    await setTheme(window, theme);
    await expect
      .poll(async () => {
        const all = await decorationStyles(window);
        return all.length >= 3 && all.every((d) => d.outline === border && d.style === 'solid');
      }, { timeout: 5_000 })
      .toBe(true);
    for (const d of await decorationStyles(window)) expect(d.background).toBe('rgba(0, 0, 0, 0)');
  }

  await setTheme(window, 'dark');
  await expect
    .poll(async () => (await decorationStyles(window)).map((d) => d.outline).sort(), { timeout: 5_000 })
    .toEqual(dark.map((d) => d.outline).sort());
});
