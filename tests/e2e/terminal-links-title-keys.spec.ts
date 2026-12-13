// 终端:文件链接 ⌘ + 单击打开并定位(src/__tests__/terminal-file-links;含 Python traceback / bash 报错行号)、mac 行内编辑键(terminal-vscode-parity 10)、
// 进程名标题 / 重命名(src/__tests__/terminal-title)。走真实 PTY 与 shell。
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import { cmSelection } from './helpers/codemirror';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const terminalText = (window: Page) =>
  window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

async function newTerminal(window: Page): Promise<Locator> {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const byName = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(byName).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  await expect.poll(() => terminalText(window), { timeout: 15_000 }).not.toBe('');
  // 标题会随前台程序变,之后按面板 id 找 tab。
  return window.locator(`[role=tab][data-panel-id="${await byName.getAttribute('data-panel-id')}"]`);
}

async function run(window: Page, command: string) {
  await window.keyboard.type(command);
  await window.keyboard.press('Enter');
}

/** 缓冲区里内容恰为 text 的最后一行的行号(用例输出少,无回滚:行号 = 视口行)。 */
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

/** 视口单元格 (col, row)(0 起)中心的页面坐标:`stty size` 取行列数,按 xterm 屏幕元素尺寸均分。 */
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

test('文件链接:悬停显示提示,修饰键 + 单击在编辑器打开并定位行列', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'multi.ts'), 'line1\n    hello world\nline3\n');
  await newTerminal(window);
  await run(window, 'echo src/multi.ts:2:5 && echo nope/missing.ts:1');
  const row = await rowOf(window, 'src/multi.ts:2:5');
  const missingRow = await rowOf(window, 'nope/missing.ts:1');
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]');

  // 不存在的文件不是链接(不出提示)
  const miss = await cellCenter(window, 3, missingRow);
  await window.mouse.move(miss.x, miss.y);
  await window.waitForTimeout(500);
  await expect(host).not.toHaveAttribute('title', /.+/);

  const at = await cellCenter(window, 3, row);
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(host).toHaveAttribute('title', /(click to open file|单击打开文件|클릭하여 파일 열기)/, { timeout: 5_000 });

  // 不带修饰键单击不打开
  await window.mouse.click(at.x, at.y);
  await window.waitForTimeout(300);
  expect(await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).toBeNull();

  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/multi\.ts$/);
  // 光标落在第 2 行第 5 列(0 起偏移 4)
  await expect
    .poll(
      () =>
        window.evaluate(() => {
          const sel = document.getSelection();
          const line = sel?.anchorNode?.parentElement?.closest('.cm-line') ?? (sel?.anchorNode as Element | null)?.closest?.('.cm-line');
          if (!sel?.anchorNode || !line) return null;
          const r = document.createRange();
          r.setStart(line, 0);
          r.setEnd(sel.anchorNode, sel.anchorOffset);
          return `${line.textContent}|${r.toString().length}`;
        }),
      { timeout: 10_000 },
    )
    .toBe('    hello world|4');
});

test('文件链接:(line,col) 形态,相对路径按终端 cwd(工作区根)解析', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'file-2.ts'), 'first line\n');
  await newTerminal(window);
  await run(window, 'echo "./file-2.ts(1,3)"');
  const row = await rowOf(window, './file-2.ts(1,3)');
  const at = await cellCenter(window, 2, row);
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(window.locator('[data-testid=terminal-panel-view-xterm-host]')).toHaveAttribute(
    'title',
    /(click to open file|单击打开文件|클릭하여 파일 열기)/,
    { timeout: 5_000 },
  );
  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/file-2\.ts$/);
});

/** 修饰键 + 单击缓冲区里内容恰为 lineText 的行的第 col 列,等编辑器打开 fileRe 并返回光标所在行号。 */
async function openLinkAt(window: Page, lineText: string, col: number, fileRe: RegExp): Promise<number> {
  const row = await rowOf(window, lineText);
  const at = await cellCenter(window, col, row);
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(window.locator('[data-testid=terminal-panel-view-xterm-host]')).toHaveAttribute(
    'title',
    /(click to open file|单击打开文件|클릭하여 파일 열기)/,
    { timeout: 5_000 },
  );
  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(fileRe);
  const content = window.locator('.cm-content').first();
  let line = 0;
  await expect
    .poll(async () => {
      line = (await cmSelection(content)).headLine;
      return line;
    }, { timeout: 10_000 })
    .toBeGreaterThan(1);
  return line;
}

test('文件链接:Python traceback 的 File "…", line N 跳到该行', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'boom.py'), 'x = 1\n\nraise ValueError("boom")\n');
  await newTerminal(window);
  await run(window, 'python3 src/boom.py');
  // traceback 行:`  File "<路径>", line 3, in <module>`(Python 3.9+ 打印脚本绝对路径,更早版本按命令行原样);第 9 列落在路径里
  const shown = await expect
    .poll(async () => (await terminalText(window)).split('\n').find((l) => l.startsWith('  File "') && l.includes('boom.py')), { timeout: 10_000 })
    .toBeTruthy()
    .then(async () => (await terminalText(window)).split('\n').find((l) => l.startsWith('  File "') && l.includes('boom.py'))!);
  expect(shown).toMatch(/^ {2}File ".*src\/boom\.py", line 3, in <module>$/);
  expect(await openLinkAt(window, shown, 9, /boom\.py$/)).toBe(3);
});

test('文件链接:bash 的 ./run.sh: line N: 跳到该行', async ({ window, workspaceRoot }) => {
  const script = path.join(workspaceRoot, 'src', 'run.sh');
  writeFileSync(script, '#!/bin/bash\necho start\nnosuchcmd_ui261\n');
  chmodSync(script, 0o755);
  await newTerminal(window);
  await run(window, './src/run.sh');
  expect(await openLinkAt(window, './src/run.sh: line 3: nosuchcmd_ui261: command not found', 3, /run\.sh$/)).toBe(3);
});

test('文件链接:Node ESM 栈帧 `at file:///…/my%20dir/esm.mjs:L:C` 跳到该行列', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'my dir'));
  writeFileSync(path.join(workspaceRoot, 'my dir', 'esm.mjs'), "// esm\n\n  throw new Error('boom-esm');\n");
  await newTerminal(window);
  await run(window, "node 'my dir/esm.mjs'");
  // 栈帧(file URL,空格编码成 %20);行较长时可能软换行,按首行找
  let frame = '';
  await expect
    .poll(async () => {
      frame = (await terminalText(window)).split('\n').find((l) => /^ {4}at file:\/\/\/.*my%20dir\/esm\.mjs:3:\d+/.test(l)) ?? '';
      return frame;
    }, { timeout: 15_000 })
    .not.toBe('');
  const column = Number(/esm\.mjs:3:(\d+)/.exec(frame)![1]);
  const row = (await terminalText(window)).split('\n').lastIndexOf(frame);
  const at = await cellCenter(window, 12, row);
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(window.locator('[data-testid=terminal-panel-view-xterm-host]')).toHaveAttribute(
    'title',
    /(click to open file|单击打开文件|클릭하여 파일 열기)/,
    { timeout: 5_000 },
  );
  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/my dir\/esm\.mjs$/);
  const content = window.locator('.cm-content').first();
  await expect
    .poll(async () => {
      const sel = await cmSelection(content);
      return `${sel.headLine}:${sel.head - (await content.evaluate((el, head) => {
        const view = (el as unknown as { cmTile: { root: { view: { state: { doc: { lineAt(p: number): { from: number } } } } } } }).cmTile.root.view;
        return view.state.doc.lineAt(head).from;
      }, sel.head)) + 1}`;
    }, { timeout: 10_000 })
    .toBe(`3:${column}`);
});

/** 悬停视口单元格 (col, row) 出现链接提示,修饰键 + 单击后编辑器打开 fileRe。 */
async function modClickOpens(window: Page, at: { x: number; y: number }, fileRe: RegExp) {
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(window.locator('[data-testid=terminal-panel-view-xterm-host]')).toHaveAttribute(
    'title',
    /(click to open file|单击打开文件|클릭하여 파일 열기)/,
    { timeout: 5_000 },
  );
  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(fileRe);
}

test('文件链接:宽字符恰在行尾提前折行,两行都是同一条链接(不被行末空格截断)', async ({ window, workspaceRoot }) => {
  await newTerminal(window);
  // 先取列数,让「中」(2 格)正好从最后一列起 → xterm 留空末格折到下一行
  await cellCenter(window, 0, 0);
  const cols = Number([...(await terminalText(window)).matchAll(/^(\d+) (\d+)$/gm)].pop()![2]);
  const dir = 'd'.repeat(cols - 6);
  mkdirSync(path.join(workspaceRoot, 'src', dir));
  writeFileSync(path.join(workspaceRoot, 'src', dir, '中.ts'), 'wide\n');
  await run(window, `printf 'src/${dir}/\\344\\270\\255.ts\\n'`);
  const row = await rowOf(window, `src/${dir}/`);
  expect((await terminalText(window)).split('\n')[row + 1]).toBe('中.ts');
  // 第二行「中」上悬停 / 单击
  await modClickOpens(window, await cellCenter(window, 0, row + 1), /中\.ts$/);
});

test('文件链接:路径后紧跟 ? 也是链接(`?` 不算进路径)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'multi.ts'), 'x\n');
  await newTerminal(window);
  await run(window, "printf 'Did you mean src/multi.ts?\\n'");
  const row = await rowOf(window, 'Did you mean src/multi.ts?');
  await modClickOpens(window, await cellCenter(window, 15, row), /src\/multi\.ts$/);
});

test('文件链接:JSON 行里紧贴 URL 之后的路径也是链接(URL 在 " 处结束)', async ({ window, workspaceRoot, electronApp }) => {
  // 只点路径;外链打开仍换成只记录的替身,绝不真的打开浏览器
  await electronApp.evaluate(({ shell }) => {
    shell.openExternal = (async () => {}) as typeof shell.openExternal;
  });
  writeFileSync(path.join(workspaceRoot, 'src', 'multi.ts'), 'x\n');
  await newTerminal(window);
  const line = '{"url":"https://x.com","file":"src/multi.ts"}';
  await run(window, `printf '%s\\n' '${line}'`);
  const row = await rowOf(window, line);
  await modClickOpens(window, await cellCenter(window, line.indexOf('src/') + 3, row), /src\/multi\.ts$/);
});

test('文件链接:file:// 路径含 & 不截断,打开完整路径的文件', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'R&D'));
  writeFileSync(path.join(workspaceRoot, 'R&D', 'amp.ts'), 'amp\n');
  // 截断后的 `…/R` 若是存在的文件会被错开 → 一并建出,确认打开的是 R&D/amp.ts
  writeFileSync(path.join(workspaceRoot, 'R'), 'wrong\n');
  await newTerminal(window);
  const uri = `file://${workspaceRoot.split(path.sep).map(encodeURIComponent).join('/')}/R&D/amp.ts`;
  await run(window, `printf '%s\\n' 'see ${uri}'`);
  // 路径较长时可能软换行:按首行找,在首行的 `file://` 上悬停 / 单击(链接范围含前缀)
  let row = -1;
  await expect
    .poll(async () => {
      const lines = (await terminalText(window)).split('\n');
      row = lines.map((l) => l.startsWith('see file://')).lastIndexOf(true);
      return row;
    }, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(0);
  await modClickOpens(window, await cellCenter(window, 6, row), /R&D\/amp\.ts$/);
});

test('文件链接:git diff 文件头 `+++ b/…` 去掉 b/ 前缀', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'multi.ts'), 'x\n');
  await newTerminal(window);
  await run(window, "printf '%s\\n' '+++ b/src/multi.ts'");
  const row = await rowOf(window, '+++ b/src/multi.ts');
  await modClickOpens(window, await cellCenter(window, 8, row), /src\/multi\.ts$/);
});

test('文件链接:diff --git a/… b/… 两个路径都去掉前缀', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'multi.ts'), 'x\n');
  await newTerminal(window);
  await run(window, "printf '%s\\n' 'diff --git a/src/multi.ts b/src/multi.ts'");
  const row = await rowOf(window, 'diff --git a/src/multi.ts b/src/multi.ts');
  // 第二个路径 `src/multi.ts` 从第 28 列(0 起)开始
  await modClickOpens(window, await cellCenter(window, 30, row), /src\/multi\.ts$/);
});

test('mac:⌘← / ⌘→ / ⌘⌫ / ⌥← 行内编辑', async ({ window }) => {
  test.skip(process.platform !== 'darwin', '仅 mac 默认绑定');
  await newTerminal(window);
  await window.keyboard.type('echo abc def');
  await window.keyboard.press('Meta+ArrowLeft');
  await window.keyboard.type(': ; ');
  await window.keyboard.press('Meta+ArrowRight');
  await window.keyboard.type(' xyz');
  await window.keyboard.press('Alt+ArrowLeft');
  await window.keyboard.type('W');
  await window.keyboard.press('Enter');
  await rowOf(window, 'abc def Wxyz');

  await window.keyboard.type('echo should-not-run');
  await window.keyboard.press('Meta+Backspace');
  await run(window, 'echo after-kill');
  await rowOf(window, 'after-kill');
  expect(await terminalText(window)).not.toMatch(/^should-not-run$/m);
});

test('标题显示前台进程名(空闲时为 shell 名)而非 OSC 标题;重命名固定', async ({ window }) => {
  const tab = await newTerminal(window);
  // 空闲:shell 名(VSCode `${process}`),不是默认名「终端 N」
  await expect(tab).toHaveAccessibleName(TERMINAL_PANEL_TAB);
  await expect(tab).not.toHaveAccessibleName(/^(Terminal|终端|터미널) \d/);
  const shellName = (await tab.getAttribute('aria-labelledby').then((id) => window.locator(`[id="${id}"]`).textContent()))!;

  // 程序经 OSC 0 设的标题不显示
  await run(window, "printf '\\033]0;MYTITLE\\007'");
  await window.waitForTimeout(800);
  await expect(tab).toHaveAccessibleName(shellName);

  // 运行程序时显示程序名,结束后回到 shell 名
  await run(window, 'sleep 2');
  await expect(tab).toHaveAccessibleName(/^sleep/, { timeout: 5_000 });
  await expect(tab).toHaveAccessibleName(shellName, { timeout: 10_000 });

  // 右键「重命名…」→ 输入 → 回车:固定标题,之后进程名变化不再覆盖
  await tab.click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(Rename…|重命名…|이름 바꾸기…)$/ }).click();
  const dialog = window.getByRole('dialog');
  const input = dialog.getByRole('textbox');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(shellName);
  await input.fill('my-build');
  await input.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(tab).toHaveAccessibleName(/^my-build/);
  // 关闭后焦点回终端:直接键入命令
  await run(window, 'sleep 1');
  await window.waitForTimeout(500);
  await expect(tab).toHaveAccessibleName(/^my-build/);

  // 重命名为空 → 回到自动标题(进程名)
  await tab.click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(Rename…|重命名…|이름 바꾸기…)$/ }).click();
  await window.getByRole('dialog').getByRole('textbox').fill('');
  await window.getByRole('dialog').getByRole('textbox').press('Enter');
  await expect(tab).toHaveAccessibleName(shellName, { timeout: 5_000 });
});
