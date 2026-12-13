// 终端交互对齐 VSCode(BDD:src/__tests__/terminal-vscode-parity):进程退出、关闭确认、⌘K 清屏。
// 走真实 PTY:terminal.new 命令建会话,键盘输入 shell 命令;终端文字经测试钩子读缓冲区(WebGL 渲染时 DOM 里没有文字)。
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';

async function newTerminal(window: Page) {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const byName = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(byName).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  // 之后按面板 id 找:运行前台程序时 tab 标题会变成程序名(terminal-title)。
  const tab = window.locator(`[role=tab][data-panel-id="${await byName.getAttribute('data-panel-id')}"]`);
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  // 等提示符出现(shell 就绪)再键入
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');
  return tab;
}

const terminalText = (window: Page) =>
  window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

async function run(window: Page, command: string) {
  await window.keyboard.type(command);
  await window.keyboard.press('Enter');
}

/** 缓冲区里内容恰为 text 的最后一行的行号(用例输出少,无回滚:行号 = 视口行)。同 terminal-links-title-keys。 */
async function rowOf(window: Page, text: string): Promise<number> {
  let row = -1;
  await expect
    .poll(async () => {
      row = (await terminalText(window)).split('\n').lastIndexOf(text);
      return row;
    }, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(0);
  return row;
}

/** 视口单元格 (col, row)(0 起)中心的页面坐标:`stty size` 取行列数,按 xterm 屏幕元素尺寸均分。同 terminal-links-title-keys。 */
async function cellCenter(window: Page, col: number, row: number) {
  await run(window, 'stty size');
  let size: [number, number] = [0, 0];
  await expect
    .poll(async () => {
      const m = [...(await terminalText(window)).matchAll(/^(\d+) (\d+)$/gm)].pop();
      size = m ? [Number(m[1]), Number(m[2])] : [0, 0];
      return size[0];
    }, { timeout: 10_000 })
    .toBeGreaterThan(0);
  const box = (await window.locator('[data-testid=terminal-panel-view-xterm-host] .xterm-screen').boundingBox())!;
  const [rows, cols] = size;
  return { x: box.x + (col + 0.5) * (box.width / cols), y: box.y + (row + 0.5) * (box.height / rows) };
}

test('exit 1:终端内显示退出说明,之后按键不再报错,任意键关闭', async ({ window }) => {
  const tab = await newTerminal(window);
  await run(window, 'exit 1');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toMatch(/exit code: 1|退出代码：1|종료 코드: 1/);
  await expect(tab).toHaveText(/\((exited|已退出|종료됨)\)/);
  // 非「任意键」的方向键:此前会发 IPC → NOT_FOUND 错误 toast;现在不再发
  await window.keyboard.press('ArrowUp');
  await window.waitForTimeout(500);
  await expect(window.locator('.toast[data-level="error"]')).toHaveCount(0);
  await window.keyboard.press('a');
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0, { timeout: 5_000 });
});

// 第九十八轮审计 A 组 2:shell 被信号终止时 node-pty 给 exitCode 0,此前记成 0(面板当正常退出静默关闭);退出码记 128 + 信号号
// (SIGKILL:shell 无法捕获 / 忽略,确定被信号终止;SIGHUP 时 zsh 自己处理后以 129 正常退出、或继承了忽略)
test('shell 被信号终止(kill -9 $$):退出说明显示退出码 137(128 + 信号号),不当正常退出关闭', async ({ window }) => {
  test.skip(process.platform === 'win32', 'Windows 无 POSIX 信号');
  await newTerminal(window);
  await run(window, 'kill -9 $$');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toMatch(/exit code: 137|退出代码：137|종료 코드: 137/);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1);
});

test('exit 0:终端面板自动关闭', async ({ window }) => {
  await newTerminal(window);
  await run(window, 'exit 0');
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0, { timeout: 15_000 });
  await expect(window.locator('.toast[data-level="error"]')).toHaveCount(0);
});

test('运行 sleep 30 时关闭 tab → 弹终止确认;取消保留,终止后关闭', async ({ window }) => {
  const tab = await newTerminal(window);
  await run(window, 'sleep 30');
  // 等 sleep 成为前台进程(tab 标题随之变成进程名)
  await expect(tab).toContainText('sleep', { timeout: 5_000 });
  const close = tab.getByRole('button');
  await close.last().click();
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  // 标题就是进程名 → 只写进程名,不写「「sleep」中的「sleep」」
  await expect(dialog).toContainText(/(“sleep” is still running\.|「sleep」仍在运行|"sleep"이\(가\) 아직 실행 중)/);
  await expect(dialog).not.toContainText(/( in “sleep”|「sleep」中的|"sleep"에서)/);
  await dialog.getByRole('button', { name: /^(Cancel|取消|취소)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect(tab).toBeVisible();

  await close.last().click();
  await window.getByRole('alertdialog').getByRole('button', { name: /^(Terminate|终止|종료)$/ }).click();
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0, { timeout: 5_000 });
});

// 第 177 轮:前台是 shell、只有后台作业时同样确认(VSCode ChildProcessMonitor 按 shell 子进程判断)。
test('后台作业(sleep 317 &)时关闭 tab → 弹终止确认;取消后终端与后台进程都还在', async ({ window }) => {
  test.skip(process.platform === 'win32', 'Windows 不查进程树');
  const tab = await newTerminal(window);
  await run(window, 'sleep 317 & echo BGPID=$!');
  let pid = 0;
  await expect
    .poll(async () => {
      pid = Number(/BGPID=(\d+)/.exec(await terminalText(window))?.[1] ?? 0);
      return pid;
    }, { timeout: 10_000 })
    .toBeGreaterThan(0);
  try {
    await tab.getByRole('button').last().click();
    const dialog = window.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await expect(dialog).toContainText('sleep');
    await dialog.getByRole('button', { name: /^(Cancel|取消|취소)$/ }).click();
    await expect(dialog).toBeHidden();
    await expect(tab).toBeVisible();
    expect(() => process.kill(pid, 0)).not.toThrow();
  } finally {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // 已结束
    }
  }
});

// 第 177 轮:有选区时 Esc 只清除选区,不把 ESC 发给 shell(VSCode clearSelection);双击选词按 VSCode wordSeparators(`|` 分隔)。
test('有选区时 Esc 清除选区、不发 ESC(cat -v 回显无 ^[)', async ({ window }) => {
  test.skip(process.platform === 'win32', '用 cat -v / stty');
  await newTerminal(window);
  await run(window, "echo 'foo|bar'");
  const row = await rowOf(window, 'foo|bar');
  const at = await cellCenter(window, 1, row);
  await run(window, 'cat -v');
  await window.waitForTimeout(300);
  const host = window.locator('[data-co-terminal]').first();
  await window.mouse.dblclick(at.x, at.y);
  await expect(host).toHaveAttribute('data-co-terminal-selection', /.*/, { timeout: 5_000 });
  await window.keyboard.press('Escape');
  await expect(host).not.toHaveAttribute('data-co-terminal-selection', /.*/);
  await run(window, 'xq');
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/^xq\nxq$/m);
  expect(await terminalText(window)).not.toContain('^[');
  await window.keyboard.press('Control+KeyC');
});

// 第 211 轮:宽度表 Unicode 11(VSCode unicodeVersion 默认 '11')。DSR 报告的光标列:😀 / ⌚ 占 2 格。
test('Unicode 11 宽度:DSR 列号 😀 / ⌚ 后为 3', async ({ window }) => {
  test.skip(process.platform === 'win32', '用 printf / read -s');
  await newTerminal(window);
  // 等上一条读完 DSR 回应再键入下一条(否则键入内容被 read 吞掉)
  await run(window, "printf '\\r😀\\033[6n'; read -s -d R p; echo \" EMOJI=${p##*;}\"");
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/EMOJI=\d+/);
  await run(window, "printf '\\r⌚\\033[6n'; read -s -d R p; echo \" WATCH=${p##*;}\"");
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/WATCH=\d+/);
  const text = await terminalText(window);
  expect(/EMOJI=(\d+)/.exec(text)?.[1]).toBe('3');
  expect(/WATCH=(\d+)/.exec(text)?.[1]).toBe('3');
});

test('Unicode 11 宽度:命令行含 emoji 时左移后插入字符,显示与 shell 一致', async ({ window }) => {
  test.skip(process.platform === 'win32', 'shell 行编辑');
  await newTerminal(window);
  await window.keyboard.type('echo 1');
  await window.keyboard.insertText('😀');
  await window.keyboard.type('ab');
  for (let i = 0; i < 3; i += 1) await window.keyboard.press('ArrowLeft');
  await window.keyboard.type('X');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).toContain('echo 1X😀ab');
  await window.keyboard.press('Enter');
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/^1X😀ab$/m);
});

// 第 211 轮:scrollOnEraseInDisplay(VSCode 固定 true):ED2 清屏前的输出推入回滚,不被擦掉。
test('ED2 清屏(ESC[2J)后清屏前的输出仍在回滚里', async ({ window }) => {
  test.skip(process.platform === 'win32', '用 printf');
  await newTerminal(window);
  await run(window, 'echo MARK-$((40+2))');
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/^MARK-42$/m);
  await run(window, "printf '\\033[2J'; echo DONE-$((40+3))");
  await expect.poll(() => terminalText(window), { timeout: 10_000 }).toMatch(/^DONE-43$/m);
  expect(await terminalText(window)).toMatch(/^MARK-42$/m);
});

test('只有 shell 时关闭 tab 不确认', async ({ window }) => {
  const tab = await newTerminal(window);
  await tab.getByRole('button').last().click();
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0, { timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
});

// terminal.clear 默认键同 VSCode 只 mac 有(⌘K);Win/Linux 无默认键,Ctrl+K 进 shell(见 skip-shell-hotkeys 规范)。
test('mac:⌘K 清空屏幕与滚动缓冲', async ({ window }) => {
  test.skip(process.platform !== 'darwin', 'terminal.clear 仅 mac 有默认键');
  await newTerminal(window);
  await run(window, 'for i in $(seq 1 200); do echo line-$i; done');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('line-200');
  await window.keyboard.press('Meta+KeyK');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).not.toContain('line-200');
  expect(await terminalText(window)).not.toContain('line-1');
});

// 清除同时清空 main 端回放缓冲(BDD: src/__tests__/terminal-clear-buffer/;VSCode TerminalInstance.clearBuffer):重新加载窗口后
// 回放不再带回清除前的输出,清除后的输出照常回放。
test('mac:⌘K 清除后重新加载窗口,清除前的输出不再回放', async ({ window, electronApp }) => {
  test.skip(process.platform !== 'darwin', 'terminal.clear 仅 mac 有默认键');
  const tab = await newTerminal(window);
  await run(window, 'echo SECRET$((6*7))MARK');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('SECRET42MARK');
  await window.keyboard.press('Meta+KeyK');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).not.toContain('SECRET42MARK');
  await run(window, 'echo AFTER$((6*7))CLEAR');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('AFTER42CLEAR');

  await reloadAndReturnTo(window, electronApp, tab);
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('AFTER42CLEAR');
  expect(await terminalText(window)).not.toContain('SECRET42MARK');
});

async function reloadAndReturnTo(window: Page, electronApp: ElectronApplication, tab: Locator) {
  await window.evaluate(() => {
    (globalThis as unknown as { __beforeReload?: boolean }).__beforeReload = true;
  });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.reload());
  await window.waitForFunction(() => !(globalThis as unknown as { __beforeReload?: boolean }).__beforeReload, undefined, {
    timeout: 15_000,
  });
  await waitForTestHooks(window);
  // 重载后恢复的活动 tab 取决于布局写盘时机:点回这个终端(按面板 id,会话跨重载保留)。
  await tab.click();
  await window.getByRole('textbox', { name: TERMINAL_INPUT }).focus();
}

// 回放在清除点处 clear(),与实时等价(terminal-clear-buffer 第 2 条):全屏程序(备用屏幕)里清除只清备用屏幕;
// 回放保留清除前的 ?1049h,重载后按 q 退出 less 回到主缓冲,清除前的 shell 输出仍在。
test('mac:less 里 ⌘K 后重新加载窗口,退出 less 后主缓冲仍有之前的输出', async ({ window, electronApp }) => {
  test.skip(process.platform !== 'darwin', 'terminal.clear 仅 mac 有默认键');
  const tab = await newTerminal(window);
  await run(window, 'echo PRE$((6*7))MARK');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('PRE42MARK');
  // LESS 置空:不受用户环境里 -F(一屏退出)/ -X(不进备用屏幕)影响。
  await run(window, "printf 'PAGE%s\\n' 1 2 3 | LESS= less");
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('(END)');
  expect(await terminalText(window)).not.toContain('PRE42MARK'); // 已在备用屏幕
  await window.keyboard.press('Meta+KeyK');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).not.toContain('PAGE2');

  await reloadAndReturnTo(window, electronApp, tab);
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('(END)');
  await window.keyboard.press('q');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('PRE42MARK');
  expect(await terminalText(window)).not.toContain('PAGE2');
});

// 清除只保留光标所在的一个显示行:无结尾换行的输出(zsh PROMPT_SP 以空格折行到新的显示行)被清除后不随回放复活。
test('mac:无结尾换行的输出 ⌘K 后重新加载窗口不再回放', async ({ window, electronApp }) => {
  test.skip(process.platform !== 'darwin', 'terminal.clear 仅 mac 有默认键');
  const tab = await newTerminal(window);
  await run(window, "printf 'NOEOL%sZ' 42");
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('NOEOL42Z');
  await window.keyboard.press('Meta+KeyK');
  await expect.poll(() => terminalText(window), { timeout: 5_000 }).not.toContain('NOEOL42Z');
  await run(window, 'echo AFTER$((6*7))NOEOL');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('AFTER42NOEOL');

  await reloadAndReturnTo(window, electronApp, tab);
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('AFTER42NOEOL');
  expect(await terminalText(window)).not.toContain('NOEOL42Z');
});

// 前台程序切换不伴随输出时 tab 标题也跟随(BDD: terminal-title 第 3 条;程序在跑时 main 低频轮询前台进程名)。
test('sleep 结束后无输出地启动 cat → tab 标题变为 cat', async ({ window }) => {
  test.skip(process.platform === 'win32', 'node-pty 在 Windows 上前台进程名恒为 shell');
  const tab = await newTerminal(window);
  await run(window, 'sleep 2; cat');
  await expect(tab).toContainText('sleep', { timeout: 5_000 });
  await expect(tab).toContainText('cat', { timeout: 4_000 });
  await window.keyboard.press('Control+KeyD'); // 结束 cat
});

// 新建终端后焦点直接进 xterm(VSCode):焦点在编辑器时 ⌘T / Ctrl+T 后无需点击即可键入(BDD:dock-terminal-vscode-focus 第 2 条)。
test('焦点在编辑器时 mod+T 新建终端 → 直接键入进终端', async ({ window }) => {
  await waitForTestHooks(window);
  const readme = window.locator('text=README.md').first();
  await expect(readme).toBeVisible({ timeout: 10_000 });
  await readme.click();
  const editable = window.locator('[contenteditable="true"]').first();
  await expect(editable).toBeVisible({ timeout: 10_000 });
  await editable.click();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[contenteditable="true"]') !== null)).toBe(true);

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyT' : 'Control+KeyT');
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  // 不手动 focus:焦点应已在 xterm 输入框
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT })).toBeFocused({ timeout: 15_000 });
  await expect
    .poll(() => terminalText(window), { timeout: 15_000 })
    .not.toBe('');
  await run(window, 'echo focus-$((40+2))');
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).toContain('focus-42');
});
