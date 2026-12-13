// 终端:在活动终端中运行所选文本 / 活动文件(src/__tests__/terminal-run-in-terminal)。走真实 PTY、shell 与 python3。
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, TERMINAL_INPUT, TERMINAL_PANEL_TAB, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { SETTINGS_NAV } from './helpers/settings';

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

// 原始模式下读 stdin 到整段结束(bracketed:ESC[201~;否则 END 行),再收 1.5s 尾巴;结果写 JSON:整段内部有几个 Q、一共几个
const PASTE_PROBE = `import sys, os, tty, termios, select, json
mode, out = sys.argv[1], sys.argv[2]
old = termios.tcgetattr(0)
tty.setraw(0)
if mode == 'bp':
    os.write(1, b'\\x1b[?2004h')
os.write(1, b'READY\\r\\n')
end = b'\\x1b[201~' if mode == 'bp' else b'END\\r'
buf = bytearray()
while end not in buf:
    buf += os.read(0, 1 << 20)
while select.select([0], [], [], 1.5)[0]:
    buf += os.read(0, 1 << 20)
termios.tcsetattr(0, termios.TCSADRAIN, old)
if mode == 'bp':
    os.write(1, b'\\x1b[?2004l')
start = buf.index(b'\\x1b[200~') + 6 if mode == 'bp' else buf.index(b'x')
inner = bytes(buf[start:buf.index(end)])
json.dump({'innerQ': inner.count(b'Q'), 'totalQ': buf.count(b'Q'), 'innerLen': len(inner), 'starts': buf.count(b'\\x1b[200~')}, open(out, 'w'))
print('PROBE-DONE')
`;

// 第八十五轮审计 A 组:此前多块逐块 await 写入,块之间的空档里用户按键插进粘贴内容(bracketed)/ 行首(非 bracketed)
const TYPED = 200;
for (const mode of ['bp', 'raw'] as const) {
  test(`超大选区(6.3 MB)运行期间在终端里连续打字:输入只出现在整段之后(${mode === 'bp' ? 'bracketed paste' : '非 bracketed'})`, async ({ window, workspaceRoot }) => {
    test.setTimeout(180_000);
    writeFileSync(path.join(workspaceRoot, 'probe.py'), PASTE_PROBE);
    writeFileSync(path.join(workspaceRoot, 'src', 'big.txt'), `${`${'x'.repeat(99)}\n`.repeat(63_000)}END\n`);
    const out = path.join(workspaceRoot, `probe-${mode}.json`);
    await newTerminal(window);
    await openWorkspaceFile(window, ['src', 'big.txt']);
    const content = window.locator('.cm-content').first();
    await expect(content).toBeVisible({ timeout: 10_000 });
    // 终端 tab 拖到所在组(与编辑器同组)右缘:终端与编辑器并排(运行时编辑器保持活动、终端可见可打字)
    const termTab = window.locator('[role=tab][data-panel-id^="terminal-"]').first();
    const area = window.locator('.dv-groupview').filter({ has: termTab }).locator('.dv-content-container').first();
    const box = (await area.boundingBox())!;
    await termTab.dragTo(area, { targetPosition: { x: box.width - 8, y: box.height / 2 } });
    await expect(window.locator('.dv-groupview')).toHaveCount(2, { timeout: 10_000 });
    const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
    await input.focus();
    await window.keyboard.type(`python3 probe.py ${mode} ${out}`);
    await window.keyboard.press('Enter');
    await expectTerminalLine(window, 'READY');

    await content.click();
    await window.keyboard.press('ControlOrMeta+KeyA');
    // 焦点先进终端(编辑器组的活动编辑器与选区不变),运行命令的同时在终端里连续打字
    await input.focus();
    await Promise.all([
      window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), RUN_SELECTION),
      window.keyboard.type('Q'.repeat(TYPED), { delay: 3 }),
    ]);
    await expect.poll(() => (existsSync(out) ? readFileSync(out, 'utf8') : ''), { timeout: 90_000 }).not.toBe('');
    // 整段(粘贴标记之间 / 首个 x 到 END 行)里没有 Q;打的字一个不少(在整段之前或之后)
    const r = JSON.parse(readFileSync(out, 'utf8')) as { innerQ: number; totalQ: number; innerLen: number; starts: number };
    expect(r).toEqual({
      innerQ: 0,
      totalQ: TYPED,
      innerLen: 63_000 * 100 + (mode === 'bp' ? 'END\r'.length : 0),
      starts: mode === 'bp' ? 1 : 0,
    });
    await window.screenshot({ path: test.info().outputPath(`typing-during-run-${mode}.png`) });
  });
}

test('Markdown 编辑模式(Milkdown):含行内公式的选区发出 `$…$`', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'math.md'), "intro\n\necho 'M=$x^2+1$'\n");
  await newTerminal(window);
  await openWorkspaceFile(window, ['math.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  // 行内公式渲染成原子节点(KaTeX)
  await expect(pm.locator('[data-type="math_inline"]')).toHaveCount(1);
  await pm.getByText('M=').click();
  await window.evaluate(() => {
    const p = [...document.querySelectorAll('main .milkdown .ProseMirror p')].find((el) => el.textContent!.includes('M='))!;
    const range = document.createRange();
    range.setStart(p, 0);
    range.setEnd(p, p.childNodes.length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  });
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString() ?? '')).toContain('M=');
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  await expectTerminalLine(window, 'M=$x^2+1$');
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

// 第 268 轮:编辑器组被同 dock 组的面板挡住。设置页 = 编辑器(VSCode 活动编辑器是它)→ 不执行(此前在看不见的文件里取内容
// 新建终端执行);终端 = 视图 → 照常作用于后面的组(此前 dockview 摘下编辑器 DOM 后什么都不发生)
test('设置页挡住编辑器组(Markdown 编辑模式):运行所选文本 / 活动文件都不执行(不新建终端)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'set.md'), '# Title\n\necho r268set\n');
  await waitForTestHooks(window);
  await openWorkspaceFile(window, ['set.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  await pm.getByText('r268set').click();
  expect(await execute(window, 'workbench.action.openSettings')).toBe(true);
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
  await expect(pm).toHaveCount(0); // 编辑器 DOM 被摘下(挡住)
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  expect(await execute(window, RUN_FILE)).toBe(true);
  await window.waitForTimeout(1_000);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0);
});

test('终端挡住编辑器组:运行所选文本照常作用于后面的文件', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'probe.sh'), 'echo r268b$((40+2))probe\n');
  await newTerminal(window);
  await openWorkspaceFile(window, ['src', 'probe.sh']);
  await expect(window.locator('.cm-content').first()).toBeVisible({ timeout: 10_000 });
  await window.locator('[role=tab][data-panel-id^="terminal-"]').first().click();
  await expect(window.locator('.cm-content')).toHaveCount(0); // 终端与编辑器同 dock 组,编辑器被挡住
  expect(await execute(window, RUN_SELECTION)).toBe(true);
  await expectTerminalLine(window, 'r268b42probe');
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
