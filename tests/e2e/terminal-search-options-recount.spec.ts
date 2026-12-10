// 终端查找切换区分大小写 / 全词后,匹配计数随选项重算(上游 addon-search 0.16.0 只改选项不重建高亮,Continuo 包装层规避)。
// BDD: src/__tests__/terminal-search/(S5b)。走真实 PTY 与 shell。
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import { anyLocale } from './helpers/i18n';

const SEARCH_INPUT = /^(查找|Find|찾기)$/;
const MOD_ALT = process.platform === 'darwin' ? 'Meta+Alt' : 'Alt';

test('终端查找切换 Aa / 全词后计数随之变化,关掉后恢复', async ({ window }) => {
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
  // 用不会出现在提示符 / 路径 / 主机名里的罕见字母串 qzxj(不用 foo / oo:用户提示符、随机目录名可能含 oo,大小写不敏感时多计)。
  // 命令行本身用 '' 拆开,不含 wqzxj / qzxj,只有 60 行输出参与匹配。每行另有 kqzxj:`qzxj` 的计数(240)与 `wqzxj`(180)不同。
  await window.keyboard.type(
    "for i in $(seq 1 60); do echo row-$i Wqz''xj wqz''xj WQZ''XJ kqz''xj; done; echo ui376-done",
  );
  await window.keyboard.press('Enter');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .toMatch(/^ui376-done$/m);

  await window.keyboard.press('ControlOrMeta+f');
  const input = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.fill('wqzxj');
  const count = input.locator('xpath=..').getByRole('status');
  await expect(count).toHaveText('180 / 180', { timeout: 5_000 });

  // 当前匹配仍符合新选项时原地保留(增量),序号随之变化,只断言总数。
  await window.keyboard.press(`${MOD_ALT}+c`);
  await expect(count).toHaveText(/^\d+ \/ 60$/, { timeout: 5_000 });
  await window.keyboard.press(`${MOD_ALT}+c`);
  await expect(count).toHaveText(/^\d+ \/ 180$/, { timeout: 5_000 });

  // `qzxj` 只在 60 行输出里出现(命令行已拆开),每行 4 处共 240;全词下无匹配。选项切换先 flush 防抖中的搜索词。
  // 先确认 `qzxj` 本身的计数已出(240,与上一步 `wqzxj` 的 180 不同,旧计数满足不了),再切全词断言「无匹配」文案 ——
  // 不用「不含 240」:计数暂空 / 过渡态也会满足。
  await input.fill('qzxj');
  await expect(count).toHaveText(/^\d+ \/ 240$/, { timeout: 5_000 });
  await window.keyboard.press(`${MOD_ALT}+w`);
  await expect(count).toHaveText(anyLocale('panels.terminal.search.no_match', { exact: true }), { timeout: 5_000 });
  await window.keyboard.press(`${MOD_ALT}+w`);
  await expect(count).toHaveText(/^\d+ \/ 240$/, { timeout: 5_000 });
});

test('终端查找框只认无修饰 Enter / ⇧Enter:⌘ / ⌃ / ⌥ / ⇧⌘ 回车不跳转(VSCode SimpleFindWidget)', async ({ window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const termInput = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(termInput).toBeVisible({ timeout: 15_000 });
  await termInput.focus();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');
  // 命令行用 '' 拆开,只有 3 行输出参与匹配
  await window.keyboard.type("printf 'zq''vk\\nzq''vk\\nzq''vk\\n'; echo ui1074-done");
  await window.keyboard.press('Enter');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .toMatch(/^ui1074-done$/m);
  await window.keyboard.press('ControlOrMeta+f');
  const input = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.fill('zqvk');
  const count = input.locator('xpath=..').getByRole('status');
  await expect(count).toHaveText(/^\d \/ 3$/, { timeout: 5_000 });
  const start = await count.textContent();
  // 若各跳一次(⌘ / ⌃ / ⌥ 上一个、⇧⌘ 下一个),净移两格
  for (const key of ['Meta+Enter', 'Control+Enter', 'Alt+Enter', 'Shift+Meta+Enter']) await window.keyboard.press(key);
  await expect(input).toBeFocused();
  await expect(count).toHaveText(start!);
  // 终端 Enter = 上一个、⇧Enter = 下一个(enterFindsPrevious)
  await window.keyboard.press('Enter');
  await expect(count).not.toHaveText(start!);
  await window.keyboard.press('Shift+Enter');
  await expect(count).toHaveText(start!);
});
