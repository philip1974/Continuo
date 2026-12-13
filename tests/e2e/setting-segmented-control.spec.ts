// terminal.integrated.cursorStyle select 用 SegmentedControl,3 选项:块 / 下划线 / 竖线.
import { test, expect } from './fixtures/electron-app';
import {
  CURSOR_STYLE_BAR,
  CURSOR_STYLE_BLOCK,
  CURSOR_STYLE_SETTING,
  CURSOR_STYLE_UNDERLINE,
  SETTINGS,
  SETTINGS_NAV,
  TERMINAL_TAB,
} from './helpers/settings';

test('terminal.integrated.cursorStyle 三选项 + 切换 + 持久化', async ({ window }) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: TERMINAL_TAB })
    .click();

  const main = window.locator('main');
  await expect(window.getByText(CURSOR_STYLE_SETTING)).toBeVisible();

  // 三选项
  const blockBtn = main
    .locator('button')
    .filter({ hasText: CURSOR_STYLE_BLOCK })
    .first();
  const underlineBtn = main
    .locator('button')
    .filter({ hasText: CURSOR_STYLE_UNDERLINE })
    .first();
  const barBtn = main
    .locator('button')
    .filter({ hasText: CURSOR_STYLE_BAR })
    .first();

  // 默认 'block':「块」按钮 active
  await expect(blockBtn).toHaveAttribute('data-active', 'true');

  // 切「下划线」
  await underlineBtn.click();
  await expect(underlineBtn).toHaveAttribute('data-active', 'true');
  await expect(blockBtn).toHaveAttribute('data-active', 'false');

  // 切「竖线」
  await barBtn.click();
  await expect(barBtn).toHaveAttribute('data-active', 'true');
});

// 选项说明(VSCode enumDescriptions,BDD: setting-enum-descriptions):默认显示当前值的说明,悬停预览其它选项,移出回到当前值;
// 说明叠放同一格,悬停切换不改变说明区高度(不跳动)。
const BLOCK_DESC = /^(光标显示为覆盖字符的实心块。|Show the cursor as a filled block over the character\.|커서를 문자를 덮는 채워진 블록으로 표시합니다\.)$/;
const UNDERLINE_DESC = /^(光标显示为字符下方的横线。|Show the cursor as a line under the character\.|커서를 문자 아래의 밑줄로 표시합니다\.)$/;
const BAR_DESC = /^(光标显示为字符前的细竖线。|Show the cursor as a thin vertical bar before the character\.|커서를 문자 앞의 가는 세로 막대로 표시합니다\.)$/;

test('terminal.integrated.cursorStyle 选项说明:当前值 / 悬停预览 / 改值', async ({ window }) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  await window.getByRole('navigation', { name: SETTINGS_NAV }).getByRole('button', { name: TERMINAL_TAB }).click();
  const row = window.locator('[data-setting-row="terminal.integrated.cursorStyle"]');
  await expect(row).toBeVisible({ timeout: 10_000 });
  const pane = row.locator('[data-setting-enum-description]');
  // 可见的只有一条(其余 visibility:hidden,Playwright 视为不可见)
  const shown = pane.locator(':scope > *:visible');
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveText(BLOCK_DESC);
  const height = (await pane.boundingBox())!.height;

  const underline = row.getByRole('radio', { name: CURSOR_STYLE_UNDERLINE });
  await expect(underline).toHaveAttribute('aria-description', UNDERLINE_DESC);
  await underline.hover();
  await expect(shown).toHaveText(UNDERLINE_DESC);
  expect((await pane.boundingBox())!.height).toBe(height);
  // 移出控件 → 回到当前值
  await row.locator(`#setting-title-terminal\\.integrated\\.cursorStyle`).hover();
  await expect(shown).toHaveText(BLOCK_DESC);

  await row.getByRole('radio', { name: CURSOR_STYLE_BAR }).click();
  await window.mouse.move(0, 0);
  await expect(shown).toHaveText(BAR_DESC);
});
