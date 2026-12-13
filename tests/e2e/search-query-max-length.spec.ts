// 搜索框 query 上限(src/__tests__/search-query-limit 规则 4):到 1024 码元后在中间输入被拒绝 —— 已有内容与光标不变、
// 末尾字符不被删;超长粘贴截断到上限且不切开代理对。insertText 走与粘贴相同的插入路径(不碰系统剪贴板)。
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openSettings, settingsSearch } from './helpers/settings';
import { commandPaletteInput } from './helpers/palette';
import { dispatchModKey } from './helpers/hotkeys';

const MAX = 1024;
const FULL = 'a'.repeat(MAX - 1) + 'z';

async function expectInsertRejectedAtLimit(window: Page, input: Locator) {
  await input.fill(FULL);
  await expect(input).toHaveValue(FULL);
  await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(10, 10));
  await window.keyboard.type('X');
  await window.waitForTimeout(200);
  await expect(input).toHaveValue(FULL);
  expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([10, 10]);

  // 超长「粘贴」:1023 个 a + emoji → 浏览器截断到上限且不留孤立高位代理
  await input.fill('');
  await window.keyboard.insertText('a'.repeat(MAX - 1) + '😀');
  await expect(input).toHaveValue('a'.repeat(MAX - 1));
}

test('设置搜索:到上限后中间插字被拒、光标不动;超长粘贴不留孤立代理', async ({ window }) => {
  await waitForTestHooks(window);
  await openSettings(window);
  const input = settingsSearch(window);
  await input.click();
  await expectInsertRejectedAtLimit(window, input);
});

// 第 323 轮 A1:经共享 picker 切片截断的选择器输入框(主题 / 语言 / 编码 / 切换窗口 / 最近打开 / 定义)同样要原生 maxLength。
test('颜色主题选择器:到上限后中间插字被拒、光标不动;超长粘贴不留孤立代理', async ({ window }) => {
  await waitForTestHooks(window);
  await dispatchModKey(window, 'p', { shift: true });
  await expect(commandPaletteInput(window)).toBeVisible({ timeout: 5_000 });
  await commandPaletteInput(window).fill('Color Theme');
  await expect(window.locator('[role="option"][aria-selected="true"]')).toHaveText(
    /(首选项:\s*颜色主题|Preferences:\s*Color Theme|기본 설정:\s*색 테마)/,
    { timeout: 5_000 },
  );
  await commandPaletteInput(window).press('Enter');
  const input = window.getByRole('combobox', { name: /^(搜索颜色主题|Search color themes|색 테마 검색)$/ });
  await expect(input).toBeFocused({ timeout: 5_000 });
  await expectInsertRejectedAtLimit(window, input);
});

test('搜索视图:到上限后中间插字被拒、光标不动;超长粘贴不留孤立代理', async ({ window }) => {
  await waitForTestHooks(window);
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expectInsertRejectedAtLimit(window, input);
});
