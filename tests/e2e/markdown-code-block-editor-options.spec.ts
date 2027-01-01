// Markdown 编辑模式代码块(Crepe 自建 CodeMirror)跟随 editor.tabSize / insertSpaces / cursorWidth,鼠标多光标修饰键同代码编辑器
//(VSCode multiCursorModifier = alt)(第 266 轮 B 组 5 / 6):insertSpaces=false、tabSize=8、cursorWidth=5 时代码块里 Enter 再 Tab 插入
// 制表符(此前 2 + 2 空格)、tab 宽 8(此前 4)、光标 5px(此前 1px);设置变化即时作用于已挂载的代码块;⌥ 单击添加光标,⌘ / Ctrl 单击不加。
// BDD: src/__tests__/editor-cursor-options/、src/__tests__/editor-indentation/、src/__tests__/editor-mouse-multicursor/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, EDITOR_MODE_SOURCE, editorModeButton } from './helpers/editor';
import { cmRanges } from './helpers/codemirror';
import { countWindowBlurs, markFocusUnverified } from './helpers/os-focus';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui863-ws-'));
    writeFileSync(path.join(root, 'c.md'), '# T\n\n```js\nif (a) {\n```\n');
    writeFileSync(path.join(root, 'u.md'), '# T\n\npara one\n\n```js\nabc\n```\n\ntail\n');
    writeFileSync(path.join(root, 'r.md'), '# T\n\n```js\nabc\nabc\n```\n\ntail\n');
    writeFileSync(path.join(root, 'b.md'), '# T\n\n```js\na\n```\n\ntail\n');
    writeFileSync(path.join(root, 'p.md'), '# T\n\npara\n');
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

// 第 335 轮 B 组:代码块撤销只走 ProseMirror 历史 —— 撤销到头后 ⌘Z 无操作(此前插回已撤销的旧文本并清掉重做栈)、⇧⌘Z 照常重做;
// 撤销后光标回到被撤销的修改处。BDD: src/__tests__/editor-undo-stops/
test('代码块撤销到头后 ⌘Z 无操作、⇧⌘Z 可重做;撤销后光标回到修改处', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  await openTreeItem(window, /^u\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator(CODE);
  await expect(content).toHaveText('abc', { timeout: 10_000 });
  const lines = () => content.locator('.cm-line').allTextContents();

  await content.locator('.cm-line').first().click();
  await window.keyboard.press('End');
  await window.keyboard.type('def');
  await window.waitForTimeout(800);
  await window.keyboard.type('ghi');
  await window.waitForTimeout(800);
  await window.keyboard.press('Enter');
  await window.keyboard.type('xyz');
  await expect.poll(lines).toEqual(['abcdefghi', 'xyz']);
  await window.waitForTimeout(800);

  const seen: string[] = [];
  for (let i = 0; i < 6; i++) {
    await window.keyboard.press('ControlOrMeta+z');
    await window.waitForTimeout(150);
    seen.push((await lines()).join('\n'));
  }
  expect(seen).toEqual(['abcdefghi', 'abcdef', 'abc', 'abc', 'abc', 'abc']);
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(lines).toEqual(['abcdef']);
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(lines).toEqual(['abcdefghi', 'xyz']);
  // 自动保存写盘的是同一内容
  await expect.poll(() => readFileSync(path.join(workspaceRoot, 'u.md'), 'utf8'), { timeout: 10_000 }).toContain('```js\nabcdefghi\nxyz\n```');

  // 撤销后光标回到被撤销的修改处:行首打 ZZ、停、End、⌘Z → 光标回行首(此前停在行尾)
  await content.locator('.cm-line').first().click();
  await window.keyboard.press('Home');
  await window.keyboard.type('ZZ');
  await window.waitForTimeout(800);
  await window.keyboard.press('End');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:11']);
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(lines).toEqual(['abcdefghi', 'xyz']);
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:0']);
});

// 第 336 轮 A1:焦点在查找框时代码块里「全部替换」只改了 CodeMirror 显示(Crepe 只在 CodeMirror 获焦时转发修改),源码 / 磁盘仍是
// 旧文本、⌘Z 撤不回。BDD: src/__tests__/editor-undo-stops/
test('代码块里查找框「全部替换」写进文档,回到代码块 ⌘Z 撤回', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  await openTreeItem(window, /^r\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator(CODE);
  const lines = () => content.locator('.cm-line').allTextContents();
  await expect.poll(lines, { timeout: 10_000 }).toEqual(['abc', 'abc']);
  await content.locator('.cm-line').first().click();
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+f' : 'Control+h');
  const search = window.locator('.milkdown-code-block .cm-search');
  await search.locator('input[name="search"]').fill('b');
  await search.locator('input[name="replace"]').fill('Z');
  await search.locator('button[name="replaceAll"]').click();
  await expect.poll(lines).toEqual(['aZc', 'aZc']);
  const file = () => readFileSync(path.join(workspaceRoot, 'r.md'), 'utf8');
  await expect.poll(file, { timeout: 10_000 }).toContain('```js\naZc\naZc\n```');
  await content.locator('.cm-line').first().click();
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(lines).toEqual(['abc', 'abc']);
  await expect.poll(file, { timeout: 10_000 }).toContain('```js\nabc\nabc\n```');
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(lines).toEqual(['aZc', 'aZc']);
  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  await expect(window.locator('main .cm-content').first()).toContainText('aZcaZc');
});

// 第 336 轮 A1:撤销 / 重做把焦点所在的代码块整个删掉时焦点掉到 body,之后打字丢失。BDD: src/__tests__/editor-undo-stops/
test('撤销 / 重做删掉焦点所在的代码块:焦点回到正文,打字生效', async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  const prose = window.locator('main .milkdown .ProseMirror');
  const focusInProse = () =>
    window.evaluate(() => {
      const active = document.activeElement;
      return !!active && active !== document.body && !!active.closest('.ProseMirror');
    });

  // A:退格删 a、行首退格(代码块变段落)、⌘Z 恢复代码块、⇧⌘Z 再删掉
  await openTreeItem(window, /^b\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator(CODE);
  await expect(content).toHaveText('a', { timeout: 10_000 });
  await content.locator('.cm-line').first().click();
  await window.keyboard.press('End');
  await window.keyboard.press('Backspace');
  await window.waitForTimeout(800);
  await window.keyboard.press('Backspace');
  await expect(prose.locator('.milkdown-code-block')).toHaveCount(0);
  await window.waitForTimeout(800);
  await window.keyboard.press('ControlOrMeta+z');
  await expect(prose.locator('.milkdown-code-block')).toHaveCount(1);
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect(prose.locator('.milkdown-code-block')).toHaveCount(0);
  await expect.poll(focusInProse).toBe(true);
  await window.keyboard.type('Q');
  await expect(prose).toContainText('Q');

  // B:段落里 ```js 回车生成代码块、打 x、连按 ⌘Z 直到代码块消失
  await openTreeItem(window, /^p\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const para = prose.locator('p', { hasText: 'para' });
  await expect(para).toBeVisible({ timeout: 10_000 });
  await para.click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('```js');
  await window.keyboard.press('Enter');
  await expect(prose.locator('.milkdown-code-block')).toHaveCount(1);
  await window.waitForTimeout(800);
  await window.keyboard.type('x');
  await expect(content).toHaveText('x');
  await window.waitForTimeout(800);
  for (let i = 0; i < 6 && (await prose.locator('.milkdown-code-block').count()) > 0; i++) {
    await window.keyboard.press('ControlOrMeta+z');
    await window.waitForTimeout(150);
  }
  await expect(prose.locator('.milkdown-code-block')).toHaveCount(0);
  await expect.poll(focusInProse).toBe(true);
  await window.keyboard.type('W');
  await expect(prose).toContainText('W');
});

// 第 336 轮 A1:代码块里慢速组字(每步超过 500ms 合并时间)后 ⌘Z 逐步露出拼音中间状态;VSCode 一次组字一个撤销步骤。
// BDD: src/__tests__/editor-undo-stops/
test('代码块里一次组字只占一个撤销步骤', async ({ electronApp, window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitForTestHooks(window);
  await openTreeItem(window, /^b\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator(CODE);
  await expect(content).toHaveText('a', { timeout: 10_000 });
  await content.locator('.cm-line').first().click();
  await window.keyboard.press('End');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:1']);
  const blurs = await countWindowBlurs(electronApp, window);
  for (const text of ['n', 'ni', 'nih', 'niha', 'nihao']) {
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await window.waitForTimeout(700);
  }
  await cdp.send('Input.insertText', { text: '你好' });
  // 组字历时约 3.5s:期间别的应用抢了前台,Chromium 提交已组的拼音(得 'ani你好'),与被测的撤销分组无关 → 记为未验证
  if ((await blurs()) > 0) {
    try {
      await expect(content).toHaveText('a你好', { timeout: 2_000 });
    } catch {
      markFocusUnverified('组字期间窗口失去系统焦点,输入法组字被提前提交,未验证组字的撤销步骤');
      return;
    }
  }
  await expect(content).toHaveText('a你好');
  await window.waitForTimeout(800);
  await window.keyboard.press('ControlOrMeta+z');
  await expect(content).toHaveText('a');
});
