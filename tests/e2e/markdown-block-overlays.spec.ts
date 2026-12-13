// Markdown 编辑模式(Milkdown / Crepe)块级浮层的插入落点、键盘与可访问性(第一百八十五轮审计 B 组):
// 斜杠菜单「公式」插入后光标在公式块里;表格单元格里不弹斜杠菜单;代码块语言选择器 Esc 关闭、键盘 / 鼠标选中后焦点进代码块;
// 选区工具条 role=toolbar、aria-pressed、键盘 / 读屏激活;斜杠菜单 listbox / option 与编辑区 aria-activedescendant;
// 块手柄「+」与拖动手柄的角色、名称与读屏激活。见 src/__tests__/milkdown-crepe-overlays/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

const PM = 'main .milkdown .ProseMirror';
const MATH = /^(Math|公式|수식)$/;
const BOLD = /^(Bold|粗体|굵게)$/;
const TOOLBAR = /^(Text formatting|文本格式|텍스트 서식)$/;
const SLASH_MENU = /^(Insert block|插入块|블록 삽입)$/;
const ADD_BLOCK = /^(Add block|添加块|블록 추가)$/;
const DRAG_BLOCK = /^(Drag to move|拖动以移动|끌어서 이동)$/;

async function openInEditMode(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await waitForAppReady(window);
  await waitForTestHooks(window);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

/** 点在元素文字末尾(右缘内侧)再按 End。 */
async function caretAtEnd(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await page.keyboard.press('End');
}

async function save(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
}

test('斜杠菜单「公式」:插入后接着输入落在公式块里,不进下一段', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const file = await openInEditMode(window, workspaceRoot, 'math-slash.md', 'alpha\n\nbeta\n');
  await caretAtEnd(window, window.locator(`${PM} p`, { hasText: 'alpha' }));
  await window.keyboard.press('Enter');
  await window.keyboard.type('/');
  const menu = window.locator('.milkdown-slash-menu[data-show="true"]');
  await expect(menu).toBeVisible();
  const index = Number(
    await menu.locator('li[data-index]', { has: window.locator('span', { hasText: MATH }) }).getAttribute('data-index'),
  );
  for (let i = 0; i < index; i += 1) await window.keyboard.press('ArrowDown');
  await expect(menu.locator('li.hover > span:not(.milkdown-icon)')).toHaveText(MATH);
  await window.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await window.keyboard.type('Z');
  await expect(window.locator(`${PM} .milkdown-code-block .cm-content`)).toHaveText('Z');
  await expect(window.locator(`${PM} > p`, { hasText: 'beta' })).toHaveText('beta');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('alpha\n\n$$\nZ\n$$\n\nbeta\n');
});

test('表格单元格里敲 `/`:不弹斜杠菜单,`/` 作为普通字符', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const file = await openInEditMode(window, workspaceRoot, 'table-slash.md', '| a | b |\n| - | - |\n| c | d |\n');
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^c$/ }));
  await window.keyboard.press('Backspace');
  await window.keyboard.type('/');
  await window.waitForTimeout(300); // 超过斜杠菜单的 20ms 防抖
  await expect(window.locator('.milkdown-slash-menu[data-show="true"]')).toHaveCount(0);
  await window.keyboard.type('x');
  await expect(window.locator(`${PM} td`).first()).toHaveText('/x');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('| a  | b |\n| -- | - |\n| /x | d |\n');
});

test('代码块语言选择器:Esc 关闭、焦点回到语言按钮;键盘 Enter / 鼠标选中后关闭、接着输入进代码块', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const file = await openInEditMode(window, workspaceRoot, 'code-picker.md', 'intro\n\n```js\nlet a = 1;\n```\n');
  const button = window.locator(`${PM} .milkdown-code-block .language-button`);
  const list = window.locator(`${PM} .milkdown-code-block .language-picker .list-wrapper`);
  await expect(button).toHaveAttribute('aria-haspopup', 'listbox');
  await expect(button).toHaveAttribute('aria-expanded', 'false');

  // Esc:关闭,焦点回到语言按钮
  await button.click();
  await expect(list).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(list.locator('input.search-input')).toBeFocused();
  await expect(list.locator('.language-list-item').first()).toHaveAttribute('role', 'option');
  await window.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();

  // 键盘:Enter 打开 → 过滤 → Tab 到 Python → Enter:关闭,接着输入进代码块
  await window.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await expect(list.locator('input.search-input')).toBeFocused();
  await window.keyboard.type('python');
  await expect(list.locator('.language-list-item[data-language="Python"]')).toBeVisible();
  const seen: string[] = [];
  for (let i = 0; i < 6 && seen.at(-1) !== 'Python'; i += 1) {
    await window.keyboard.press('Tab');
    seen.push(await window.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.language ?? document.activeElement?.className ?? ''));
  }
  expect(seen.at(-1), seen.join(' → ')).toBe('Python');
  await window.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(button).toContainText('Python');
  await expect(window.locator(`${PM} .milkdown-code-block .cm-content`)).toBeFocused();
  await window.keyboard.type('Q');
  await expect(window.locator(`${PM} .milkdown-code-block .cm-content`)).toContainText('Q');
  await expect(window.locator(`${PM} > p`, { hasText: 'intro' })).toHaveText('intro');

  // 鼠标点语言项:同样关闭、焦点进代码块
  await button.click();
  await expect(list).toBeVisible();
  await window.keyboard.type('rust');
  await list.locator('.language-list-item[data-language="Rust"]').click();
  await expect(list).toHaveCount(0);
  await expect(window.locator(`${PM} .milkdown-code-block .cm-content`)).toBeFocused();
  await window.keyboard.type('W');
  await expect(window.locator(`${PM} .milkdown-code-block .cm-content`)).toContainText('W');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/^intro\n\n```rust\nQWlet a = 1;\n```\n$/i);
});

test('代码块语言选择器:搜索框组字中按 Esc 交给输入法,过滤词保留、选择器不关(第 287 轮 B 组)', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await openInEditMode(window, workspaceRoot, 'code-picker-ime.md', 'intro\n\n```js\nlet a = 1;\n```\n');
  const button = window.locator(`${PM} .milkdown-code-block .language-button`);
  const list = window.locator(`${PM} .milkdown-code-block .language-picker .list-wrapper`);
  const search = list.locator('input.search-input');
  await button.click();
  await expect(search).toBeFocused();
  await window.keyboard.type('py');
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await expect(search).toHaveValue('pyㅎ');
  // 组字中的 Esc:Chromium 组字期间 keydown 的 keyCode 为 229
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  await expect(list).toBeVisible();
  await expect(search).toHaveValue(/^py/);
  await cdp.send('Input.insertText', { text: 'ㅎ' });
  await cdp.detach();
  await expect(search).toHaveValue('pyㅎ');
  await expect(list).toBeVisible();

  // 组字结束后 Esc 照常关闭
  await window.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('代码块仅预览时换语言:换成无预览的语言 → 接着输入进代码块;换成仍有预览的语言 → 焦点在语言按钮(不掉到 body)', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await openInEditMode(window, workspaceRoot, 'code-picker-preview.md', 'intro\n\n```mermaid\ngraph TD\n  A-->B\n```\n');
  const block = window.locator(`${PM} .milkdown-code-block`);
  const button = block.locator('.language-button');
  const list = block.locator('.language-picker .list-wrapper');
  const host = block.locator('.codemirror-host');
  const content = block.locator('.cm-content');
  await expect(block.locator('.preview svg')).toBeVisible({ timeout: 15_000 });
  await block.hover();
  await block.locator('.preview-toggle-button').click();
  await expect(host).toHaveClass(/\bhidden\b/);

  await button.click();
  await expect(list).toBeVisible();
  await window.keyboard.type('javascript');
  await list.locator('.language-list-item[data-language="JavaScript"]').click();
  await expect(list).toHaveCount(0);
  await expect(host).not.toHaveClass(/\bhidden\b/);
  await expect(content).toBeFocused();
  await window.keyboard.type('Z');
  await expect(content).toContainText('Zgraph TD');

  // 仅预览状态仍在:换成 LaTeX(有预览)后代码区继续隐藏,焦点退回语言按钮
  await button.click();
  await expect(list).toBeVisible();
  await window.keyboard.type('latex');
  await list.locator('.language-list-item[data-language="LaTeX"]').click();
  await expect(list).toHaveCount(0);
  await expect(host).toHaveClass(/\bhidden\b/);
  await expect(button).toBeFocused();
});

test('选区工具条:role=toolbar + 名称,按钮 aria-pressed;读屏 / 键盘 click(detail 0)执行', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const file = await openInEditMode(window, workspaceRoot, 'toolbar.md', 'hello world\n');
  await window.locator(`${PM} p`, { hasText: 'hello' }).dblclick({ position: { x: 8, y: 8 } });
  const bar = window.locator('.milkdown-toolbar[data-show="true"]');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('role', 'toolbar');
  await expect(bar).toHaveAttribute('aria-label', TOOLBAR);
  const bold = bar.getByRole('button', { name: BOLD });
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await bold.dispatchEvent('click'); // 读屏 / 键盘激活:click 的 detail 为 0
  await expect(window.locator(`${PM} strong`)).toHaveText('hello');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('**hello** world\n');
});

test('斜杠菜单 ARIA:listbox / option,编辑区 aria-activedescendant 跟随高亮,关闭后移除', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await openInEditMode(window, workspaceRoot, 'slash-aria.md', 'para\n');
  const editor = window.locator(PM);
  await caretAtEnd(window, window.locator(`${PM} p`, { hasText: 'para' }));
  await window.keyboard.press('Enter');
  await window.keyboard.type('/');
  const listbox = window.getByRole('listbox', { name: SLASH_MENU });
  await expect(listbox).toBeVisible();
  const listId = await listbox.getAttribute('id');
  await expect(editor).toHaveAttribute('aria-controls', listId!);
  const options = listbox.getByRole('option');
  expect(await options.count()).toBeGreaterThan(3);
  await expect(editor).toHaveAttribute('aria-activedescendant', (await options.nth(0).getAttribute('id'))!);
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('ArrowDown');
  await expect(editor).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id'))!);
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false');
  await window.keyboard.press('Escape');
  await expect(listbox).toHaveCount(0);
  await expect(editor).not.toHaveAttribute('aria-activedescendant', /.*/);
  await expect(editor).not.toHaveAttribute('aria-controls', /.*/);
});

test('块手柄:「+」与拖动手柄有角色与名称,「+」读屏激活(click detail 0)打开斜杠菜单', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await openInEditMode(window, workspaceRoot, 'handle.md', 'para\n\nnext\n');
  await window.locator(`${PM} p`, { hasText: 'para' }).hover();
  const handle = window.locator('.milkdown-block-handle[data-show="true"]');
  await expect(handle).toBeVisible();
  const add = handle.getByRole('button', { name: ADD_BLOCK });
  await expect(add).toHaveCount(1);
  await expect(handle.getByRole('button', { name: DRAG_BLOCK })).toHaveCount(1);
  await add.dispatchEvent('click');
  await expect(window.locator('.milkdown-slash-menu[data-show="true"]')).toBeVisible();
  await expect(window.locator(`${PM} > p`)).toHaveCount(3);
  await window.keyboard.press('Escape');
});
