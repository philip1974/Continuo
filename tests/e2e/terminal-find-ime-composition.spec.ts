// 终端查找框输入法组字期间不查找(VSCode TerminalFindWidget checkImeCompletionState):未确认的 `zqkx` 不更新计数,
// 确认后用最终值查一次。BDD: src/__tests__/terminal-search/(S4d)。走真实 PTY 与 shell。
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import { anyLocale } from './helpers/i18n';

const SEARCH_INPUT = /^(查找|Find|찾기)$/;

test('终端查找框组字中计数不更新,确认后按最终值查找', async ({ window }) => {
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
  // 命令行本身用 '' 拆开,不含 zqkx,只有 5 行输出参与匹配
  await window.keyboard.type("for i in 1 2 3 4 5; do echo row-$i zq''kx; done; echo ui623-done");
  await window.keyboard.press('Enter');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .toMatch(/^ui623-done$/m);

  await window.keyboard.press('ControlOrMeta+f');
  const input = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(input).toBeFocused({ timeout: 5_000 });
  const count = input.locator('xpath=..').getByRole('status');
  const noMatch = anyLocale('panels.terminal.search.no_match', { exact: true });
  await expect(count).toHaveText(noMatch);

  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Input.imeSetComposition', { text: 'zq', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.imeSetComposition', { text: 'zqkx', selectionStart: 4, selectionEnd: 4 });
  await expect(input).toHaveValue('zqkx');
  // 超过查找防抖(100ms)仍未查找:计数保持「无匹配」
  await window.waitForTimeout(600);
  await expect(count).toHaveText(noMatch);

  await cdp.send('Input.insertText', { text: 'zqkx' });
  await expect(input).toHaveValue('zqkx');
  await expect(count).toHaveText(/^\d+ \/ 5$/, { timeout: 5_000 });
  await cdp.detach();
});
