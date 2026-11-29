// 终端:在活动终端中运行所选文本 / 活动文件(src/__tests__/terminal-run-in-terminal)。走真实 PTY、shell 与 python3。
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, TERMINAL_INPUT, TERMINAL_PANEL_TAB, editorModeButton, openWorkspaceFile } from './helpers/editor';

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

/** 新建终端并等 shell 就绪(有输出)。 */
async function newTerminal(window: Page) {
  await waitForTestHooks(window);
  expect(await execute(window, 'terminal.new')).toBe(true);
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).not.toBe('');
}

test('超过单次写入上限(2.1 MB)的选区:分块写入,终端里的程序收到全部内容', async ({ window, workspaceRoot }) => {
  test.setTimeout(120_000);
  // 21000 行 × 100 字节 + END 行:超过 terminal:write 单次 2 MB 上限(此前整段被拒、提示「终端会话可能已关闭」)
  writeFileSync(path.join(workspaceRoot, 'src', 'big.txt'), `${`${'x'.repeat(99)}\n`.repeat(21_000)}END\n`);
  await newTerminal(window);
  // 关回显(2 MB 回显渲染很慢);python 逐行读到 END 为止,打印收到的字符数
  await window.keyboard.type(
    `stty -echo; python3 -c "import sys,itertools as i; print('READY', flush=True); print('GOT', sum(map(len, i.takewhile(lambda l: l != 'END\\n', sys.stdin))))"; stty echo`,
  );
  await window.keyboard.press('Enter');
  await expectTerminalLine(window, 'READY');

  await openWorkspaceFile(window, ['src', 'big.txt']);
  const content = window.locator('.cm-content').first();
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await window.keyboard.press('ControlOrMeta+KeyA');
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  await window.locator('[role=tab][data-panel-id^="terminal-"]').first().click();
  await expect.poll(async () => (await terminalText(window)).split('\n'), { timeout: 60_000 }).toContain('GOT 2100000');
  await expect(window.getByText(/(may have closed|可能已关闭|닫혔을 수 있습니다)/)).toHaveCount(0);
});

test('Markdown 编辑模式(Milkdown)的选区运行到终端', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'run.md'), 'intro\n\necho MD-$((40+2))\n');
  await newTerminal(window);
  await openWorkspaceFile(window, ['run.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  await pm.getByText('MD-').click();
  // DOM 选区选中整段(ProseMirror 经 selectionchange 读回)
  await window.evaluate(() => {
    const node = [...document.querySelectorAll('main .milkdown .ProseMirror p')].find((p) => p.textContent!.includes('MD-'))!.firstChild!;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, node.textContent!.length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  });
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('echo MD-$((40+2))');
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  await expectTerminalLine(window, 'MD-42');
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
