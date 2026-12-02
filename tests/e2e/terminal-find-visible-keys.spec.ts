// 终端按键对齐 VSCode(第 147 轮):⌘K 只在终端获焦时清屏(when terminalFocus);查找条开着、焦点在终端正文时 Esc 关闭查找条、
// ⌥⌘C / ⌥⌘W / ⌥⌘R 切换查找选项,都不发给 shell(⌥⌘C 不再落到全局「复制路径」);mac ⌥⌦ 发 ESC d(此前 `ESC[3;3~`)。
// BDD: src/__tests__/terminal-vscode-parity/(2、10)、src/__tests__/terminal-search/(S5c、S6d)。走真实 PTY 与 shell。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';

const SEARCH_INPUT = /^(查找|Find|찾기)$/;
const MOD_ALT = process.platform === 'darwin' ? 'Meta+Alt' : 'Alt';

const terminalText = (window: Page) =>
  window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

async function newTerminal(window: Page) {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB }).first()).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).not.toBe('');
  return input;
}

async function run(window: Page, command: string) {
  await window.keyboard.type(command);
  await window.keyboard.press('Enter');
}

test('mac:焦点在资源管理器树 / 终端查找框时 ⌘K 不清空终端,焦点回到终端后 ⌘K 照常清屏', async ({ window }) => {
  test.skip(process.platform !== 'darwin', 'terminal.clear 仅 mac 有默认键');
  const termInput = await newTerminal(window);
  await run(window, 'for i in $(seq 1 50); do echo ui497-line-$i; done');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('ui497-line-50');

  // 焦点在资源管理器树(活动面板仍是终端)
  const treeItem = window.getByRole('treeitem').first();
  await treeItem.focus();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[role=tree]') !== null)).toBe(true);
  await window.keyboard.press('Meta+KeyK');

  // 焦点在终端查找框
  await termInput.focus();
  await window.keyboard.press('Meta+KeyF');
  const search = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(search).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('Meta+KeyK');

  // 清屏若发生是按键时同步执行:之后的命令输出出现时,前面的行必须仍在
  await termInput.focus();
  await run(window, 'echo ui497-marker-$((1+1))');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('ui497-marker-2');
  expect(await terminalText(window)).toContain('ui497-line-50');

  await window.keyboard.press('Meta+KeyK');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).not.toContain('ui497-line-50');
});

test('查找条开着、焦点在终端正文:⌥⌘C / ⌥⌘W / ⌥⌘R 切换选项、Esc 关闭查找条,都不发给 shell', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  const termInput = await newTerminal(window);
  const outFile = path.join(workspaceRoot, 'ui497-keys.txt');
  // cat -v 把 shell 收到的原始字节可视化写入文件(ESC 显示为 ^[)
  await run(window, `cat -v > '${outFile}'`);
  await expect.poll(() => existsSync(outFile), { timeout: 15_000 }).toBe(true);
  await window.keyboard.type('a');

  await window.keyboard.press('ControlOrMeta+f');
  const search = window.getByRole('textbox', { name: SEARCH_INPUT });
  await expect(search).toBeFocused({ timeout: 5_000 });
  await search.fill('zq');
  const toggles = search.locator('xpath=..').getByRole('group').getByRole('button');
  await expect(toggles).toHaveCount(3);

  await termInput.focus();
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText('ui497-sentinel'));
  for (const [i, letter] of ['c', 'w', 'r'].entries()) {
    await window.keyboard.press(`${MOD_ALT}+${letter}`);
    await expect(toggles.nth(i)).toHaveAttribute('aria-pressed', 'true', { timeout: 5_000 });
  }
  await expect(termInput).toBeFocused();
  // ⌥⌘C 归查找选项,不执行全局「复制路径」
  expect(await electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe('ui497-sentinel');

  await window.keyboard.press('Escape');
  await expect(search).toBeHidden({ timeout: 5_000 });
  await expect(termInput).toBeFocused();
  await window.keyboard.type('b');
  if (process.platform === 'darwin') {
    // ⌥⌦ = ESC d(VSCode sendSequence 默认绑定;此前 xterm 发 ESC[3;3~)
    await window.keyboard.press('Alt+Delete');
  }
  await window.keyboard.press('Enter');
  await window.keyboard.press('Control+KeyD');
  const expected = process.platform === 'darwin' ? 'ab^[d\n' : 'ab\n';
  await expect.poll(() => (existsSync(outFile) ? readFileSync(outFile, 'utf8') : ''), { timeout: 15_000 }).toBe(expected);
});
