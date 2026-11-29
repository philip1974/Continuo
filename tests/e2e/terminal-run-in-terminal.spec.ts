// 终端:在活动终端中运行所选文本 / 活动文件(src/__tests__/terminal-run-in-terminal)。走真实 PTY、shell 与 python3。
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB, openWorkspaceFile } from './helpers/editor';

const RUN_SELECTION = 'workbench.action.terminal.runSelectedText';
const RUN_FILE = 'workbench.action.terminal.runActiveFile';
const DOC_START = process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home';

const terminalText = (window: Page) =>
  window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');
const execute = (window: Page, id: string) =>
  window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);

/** 激活终端 tab 后,等缓冲区里出现内容恰为 line 的行(输出行,不是回显的命令)。标题随前台程序变,按面板 id 找 tab。 */
async function expectTerminalLine(window: Page, line: string) {
  await window.locator('[role=tab][data-panel-id^="terminal-"]').first().click();
  await expect.poll(async () => (await terminalText(window)).split('\n'), { timeout: 15_000 }).toContain(line);
}

test('所选两行 python 在终端运行出现输出;无选区运行光标所在行;编辑器保持活动', async ({ window, workspaceRoot }) => {
  writeFileSync(
    path.join(workspaceRoot, 'src', 'two.py'),
    'print("RUN-" + "A1")\nprint("RUN-" + "A2")\n    print("RUN-" + "CUR")  \n',
  );
  await waitForTestHooks(window);
  expect(await execute(window, 'terminal.new')).toBe(true);
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).not.toBe('');
  await window.keyboard.type('python3 -q');
  await window.keyboard.press('Enter');
  await expect
    .poll(async () => (await terminalText(window)).split('\n').filter((l) => l !== '').at(-1), { timeout: 15_000 })
    .toMatch(/^>>>/);

  await openWorkspaceFile(window, ['src', 'two.py']);
  const content = window.locator('.cm-content').first();
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await window.keyboard.press(DOC_START);
  await window.keyboard.press('Shift+ArrowDown');
  await window.keyboard.press('Shift+ArrowDown');
  expect(await window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText())).toBeNull();
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  // 不抢焦点 / 不换活动面板:活动 dock 面板仍是编辑器(读活动终端文本 → null)
  expect(await window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText())).toBeNull();
  await expectTerminalLine(window, 'RUN-A1');
  await expectTerminalLine(window, 'RUN-A2');
  expect((await terminalText(window)).split('\n')).not.toContain('RUN-CUR');

  // 无选区:光标所在行(去首尾空白,缩进行在 REPL 里也能跑)。终端与编辑器同组时上面切到了终端 tab,先切回编辑器。
  await window.getByRole('tab', { name: /^(Editor|编辑器|편집기)$/ }).click();
  await window.locator('.cm-line', { hasText: 'CUR' }).click();
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  await expectTerminalLine(window, 'RUN-CUR');
});

test('没有终端时运行活动 .py 文件:新建终端并执行该文件', async ({ window, workspaceRoot }) => {
  const script = path.join(workspaceRoot, 'src', 'run_me.py');
  writeFileSync(script, '#!/usr/bin/env python3\nprint("RAN-" + "FILE")\n');
  chmodSync(script, 0o755);
  await waitForTestHooks(window);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0);
  await openWorkspaceFile(window, ['src', 'run_me.py']);
  // 文本编辑器(CodeMirror)挂载后命令才有活动编辑器可用
  await expect(window.locator('.cm-content').first()).toBeVisible({ timeout: 10_000 });
  expect(await execute(window, RUN_FILE)).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 15_000 });
  await expectTerminalLine(window, 'RAN-FILE');
  // 发的是路径本身(无需引号的路径原样;需要时按 shell 规则加引号)
  expect((await terminalText(window)).split('\n').some((l) => l.endsWith(` ${script}`))).toBe(true);
});
