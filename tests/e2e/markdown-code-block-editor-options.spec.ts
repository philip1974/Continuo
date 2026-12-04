// Markdown 编辑模式代码块(Crepe 自建 CodeMirror)跟随 editor.tabSize / insertSpaces / cursorWidth,鼠标多光标修饰键同代码编辑器
//(VSCode multiCursorModifier = alt)(第 266 轮 B 组 5 / 6):insertSpaces=false、tabSize=8、cursorWidth=5 时代码块里 Enter 再 Tab 插入
// 制表符(此前 2 + 2 空格)、tab 宽 8(此前 4)、光标 5px(此前 1px);设置变化即时作用于已挂载的代码块;⌥ 单击添加光标,⌘ / Ctrl 单击不加。
// BDD: src/__tests__/editor-cursor-options/、src/__tests__/editor-indentation/、src/__tests__/editor-mouse-multicursor/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, editorModeButton } from './helpers/editor';
import { cmRanges } from './helpers/codemirror';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui863-ws-'));
    writeFileSync(path.join(root, 'c.md'), '# T\n\n```js\nif (a) {\n```\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const CODE = 'main .milkdown .milkdown-code-block .cm-content';

test('代码块缩进与光标跟随设置,改设置即时生效;⌥ 单击加光标、⌘ / Ctrl 单击不加', async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setSettingValue('editor.insertSpaces', false);
    t.setSettingValue('editor.tabSize', 8);
    t.setSettingValue('editor.cursorWidth', 5);
  });
  await openTreeItem(window, /^c\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator(CODE);
  await expect(content).toContainText('if (a) {', { timeout: 10_000 });
  const tabSize = () => content.evaluate((el) => getComputedStyle(el).tabSize);
  await expect.poll(tabSize).toBe('8');

  // Enter(js 按语法自动缩进一级)再 Tab(再缩一级):两级都是制表符
  await content.locator('.cm-line').first().click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.press('Tab');
  await expect.poll(() => content.locator('.cm-line').allTextContents()).toEqual(['if (a) {', '\t\t']);

  const cursor = window.locator('main .milkdown .milkdown-code-block .cm-cursor-primary').first();
  const leftWidth = () => cursor.evaluate((el) => getComputedStyle(el).borderLeftWidth);
  await expect.poll(leftWidth).toBe('5px');

  // 设置变化即时作用于已挂载的代码块(文档不变)
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setSettingValue('editor.cursorWidth', 3);
    t.setSettingValue('editor.tabSize', 2);
  });
  await expect.poll(leftWidth).toBe('3px');
  await expect.poll(tabSize).toBe('2');
  await expect.poll(() => content.locator('.cm-line').allTextContents()).toEqual(['if (a) {', '\t\t']);

  // 鼠标多光标:⌥ 单击添加光标;⌘ / Ctrl 单击只是移动光标
  const first = content.locator('.cm-line').first();
  await first.click();
  await expect.poll(() => cmRanges(content).then((r) => r.ranges.length)).toBe(1);
  await content.locator('.cm-line').nth(1).click({ modifiers: ['Alt'] });
  await expect.poll(() => cmRanges(content).then((r) => r.ranges.length)).toBe(2);
  await first.click();
  await expect.poll(() => cmRanges(content).then((r) => r.ranges.length)).toBe(1);
  await content.locator('.cm-line').nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => cmRanges(content).then((r) => r.ranges.length)).toBe(1);
});
