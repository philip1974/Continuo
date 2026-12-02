// ⌘F 打开终端查找只在焦点在终端面板(正文或查找条)时由按键触发(VSCode workbench.action.terminal.focusFind
// when: or(terminalFindFocus, terminalFocusInAny)):活动面板是终端、焦点在资源管理器树时 ⌘F 不打开终端查找、不抢焦点。
// BDD: src/__tests__/terminal-search/(S1d)。
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';

const SEARCH_INPUT = /^(查找|Find|찾기)$/;

test('焦点在资源管理器树时 ⌘F 不打开终端查找;焦点在终端 / 终端查找框时照常', async ({ window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB }).first()).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  const termInput = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(termInput).toBeVisible({ timeout: 15_000 });
  const search = window.getByRole('textbox', { name: SEARCH_INPUT });

  // 焦点在资源管理器树(活动面板仍是终端)
  const treeItem = window.getByRole('treeitem').first();
  await treeItem.focus();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[role=tree]') !== null)).toBe(true);
  await window.keyboard.press('ControlOrMeta+f');
  // 命令同步执行:打开的话下一帧查找框已挂载
  await window.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(search).toHaveCount(0);
  expect(await window.evaluate(() => document.activeElement?.closest('[role=tree]') !== null)).toBe(true);

  // 焦点在终端正文 → 打开查找条并聚焦查找框
  await termInput.focus();
  await window.keyboard.press('ControlOrMeta+f');
  await expect(search).toBeFocused({ timeout: 5_000 });
  await search.fill('ui502');

  // 焦点在查找条的按钮上 → ⌘F 重新聚焦查找框并全选
  await search.locator('xpath=..').getByRole('group').getByRole('button').first().focus();
  await window.keyboard.press('ControlOrMeta+f');
  await expect(search).toBeFocused({ timeout: 5_000 });
  expect(await search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 5]);
});
