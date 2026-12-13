// 查找面板(mac 键位):不触发按键的输入(菜单粘贴、webContents.insertText)即提交查询,替换写入框里的当前值;组字中不提交、
// 不跳转;非正则查找 / 替换按字面量(`\n` / `\t` / `C:\temp`),⌘F 带入的反斜杠不加倍;输入查找词时选中起点之后的第一个匹配;
// 面板关着时 ⌘G 重新显示面板并跳(焦点留在编辑区,查找词为空时带入光标处单词);按原文匹配(`e` 不匹配 `é`,修前全部替换把整个
// `é` 换掉)。修前:粘贴 / insertText 不生效、替换写入旧文本、
// `\n` 匹配换行、输入不跳、⌘G 不显示面板或焦点进查找框且选区不动。
// BDD: src/__tests__/editor-find-widget/(find-input-commit.spec.tsx)
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { cmSelection } from './helpers/codemirror';

test.skip(process.platform !== 'darwin', '键位按 mac 写');

const content = (win: Page) => win.locator('main .cm-content');
const search = (win: Page) => win.locator('.cm-search [name="search"]');
const replace = (win: Page) => win.locator('.cm-search input[name="replace"]');
const count = (win: Page) => win.locator('.cm-search .cm-search-count');
const lines = (win: Page) => win.locator('main .cm-content .cm-line').allTextContents();

/** 应用菜单「编辑 → 粘贴」(role paste)的同一调用:webContents.paste(),不产生按键。 */
async function menuPaste(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.paste());
}

async function insertText(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, t) => BrowserWindow.getAllWindows()[0]!.webContents.insertText(t), text);
}

async function openAtStart(win: Page, file: string): Promise<void> {
  await openWorkspaceFile(win, [file]);
  await expect(content(win)).toBeVisible({ timeout: 10_000 });
  await content(win).click();
  await win.keyboard.press('Meta+ArrowUp');
}

test('菜单粘贴 / insertText 即提交并跳到匹配;替换写入框里的当前值', async ({ electronApp, window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'paste.ts'), '\ntop a\nneedlezz b\ntop c\nalpha\n');
  await openAtStart(window, 'paste.ts');
  await window.keyboard.press('Meta+KeyF');
  await expect(search(window)).toBeFocused();
  await window.keyboard.type('top');
  // 输入即选中起点之后的第一个匹配
  await expect(count(window)).toHaveText('1 / 2');
  expect((await cmSelection(content(window))).headLine).toBe(2);
  await window.keyboard.press('Enter');
  await expect(count(window)).toHaveText('2 / 2');

  await window.keyboard.press('Meta+KeyA');
  await menuPaste(electronApp, 'needlezz');
  await expect(search(window)).toHaveValue('needlezz');
  await expect(count(window)).toHaveText('1 / 1');
  expect((await cmSelection(content(window))).text).toBe('needlezz');
  await window.keyboard.press('Enter');
  expect((await cmSelection(content(window))).text).toBe('needlezz');

  await window.keyboard.press('Meta+KeyA');
  await insertText(electronApp, 'alpha');
  await expect(count(window)).toHaveText('1 / 1');
  expect((await cmSelection(content(window))).text).toBe('alpha');
  await expect(window.locator('main .cm-searchMatch')).not.toHaveCount(0);

  await replace(window).click();
  await window.keyboard.type('OLD');
  await window.keyboard.press('Meta+KeyA');
  await menuPaste(electronApp, 'NEW');
  await expect(replace(window)).toHaveValue('NEW');
  await window.keyboard.press('Meta+Alt+Enter');
  await expect.poll(() => lines(window)).toEqual(['', 'top a', 'needlezz b', 'top c', 'NEW', '']);
});

test('输入法组字中不提交、不跳;确认后提交并跳到匹配', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'ime.ts'), '\nni\n你\n');
  await openAtStart(window, 'ime.ts');
  await window.keyboard.press('Meta+KeyF');
  await expect(search(window)).toBeFocused();
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await expect(search(window)).toHaveValue('ni');
  await expect(count(window)).toHaveText('');
  expect((await cmSelection(content(window))).head).toBe(0);
  await cdp.send('Input.insertText', { text: '你' });
  await expect(count(window)).toHaveText('1 / 1');
  expect((await cmSelection(content(window))).text).toBe('你');
  await cdp.detach();
});

test('非正则查找 / 替换按字面量:\\n、C:\\temp 原样匹配,带入不加倍,替换 \\t 原样插入', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'lit.ts'), 'a\\nb\nC:\\temp\nx\ny\n');
  await openAtStart(window, 'lit.ts');
  for (let i = 0; i < 4; i++) await window.keyboard.press('Shift+ArrowRight');
  await window.keyboard.press('Meta+KeyF');
  await expect(search(window)).toHaveValue('a\\nb');
  await expect(count(window)).toHaveText('1 / 1');
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('\\n');
  await expect(count(window)).toHaveText('1 / 1');
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('C:\\temp');
  await expect(count(window)).toHaveText('1 / 1');

  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('x');
  await replace(window).click();
  await window.keyboard.type('\\t');
  await window.keyboard.press('Meta+Alt+Enter');
  await expect.poll(() => lines(window)).toEqual(['a\\nb', 'C:\\temp', '\\t', 'y', '']);
});

test('按原文匹配(不做 Unicode 规范化):查 e 不匹配 é、查 か 不匹配 が,全部替换不动这些字', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'accent.ts'), '\ncafé e\nかが か\n');
  await openAtStart(window, 'accent.ts');
  await window.keyboard.press('Meta+KeyF');
  await window.keyboard.type('e');
  await expect(count(window)).toHaveText('1 / 1');
  await replace(window).click();
  await window.keyboard.type('X');
  await window.keyboard.press('Meta+Alt+Enter');
  await expect.poll(() => lines(window)).toEqual(['', 'café X', 'かが か', '']);

  await search(window).click();
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('か');
  await expect(count(window)).toHaveText(/^\d \/ 2$/);
  await window.keyboard.press('Meta+Alt+Enter');
  await expect.poll(() => lines(window)).toEqual(['', 'café X', 'Xが X', '']);
});

test('不区分大小写按 Unicode 大小写折叠(VSCode /…/giu):大写希腊词能查到自身、σ 匹配词尾 ς;⌥Enter / ⌘D 同', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'greek.ts'), '\nΟΔΟΣ οδος ΚΟΣΜΟΣ\nſ s\n');
  await openAtStart(window, 'greek.ts');
  await window.keyboard.press('Meta+KeyF');
  await window.keyboard.type('ΟΔΟΣ');
  await expect(count(window)).toHaveText('1 / 2');
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('κοσ');
  await expect(count(window)).toHaveText('1 / 1');
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('σ');
  // ΟΔΟΣ 的 Σ、οδος 的 ς、ΚΟΣΜΟΣ 的两个 Σ
  await expect(count(window)).toHaveText(/^\d \/ 4$/);
  await window.keyboard.press('Alt+Enter');
  await expect.poll(async () => (await cmSelection(content(window))).ranges).toBe(4);

  // 编辑区:选中 ΟΔΟΣ(第 2 行开头 4 个字)⌘D → 加出 οδος
  await window.keyboard.press('Escape');
  await content(window).click();
  await window.keyboard.press('Meta+ArrowUp');
  await window.keyboard.press('ArrowDown');
  for (let i = 0; i < 4; i++) await window.keyboard.press('Shift+ArrowRight');
  await window.keyboard.press('Meta+KeyD');
  await expect.poll(async () => (await cmSelection(content(window))).ranges).toBe(2);
});

// 第 134 轮:查找词 ≥ 32K 字时 V8 正则匹配即抛 `Regular expression too large`,查找补强与 searchHighlighter 插件崩溃停用到关 tab;
// ⌘D / ⇧⌘L 同样抛错。修后:区分大小写 / 没有大小写之分走 indexOf 照常找到;只能走正则且过大 → 查询无效(无结果),插件不崩。
test('查找词 ≥ 32K 字:不区分大小写显示无结果、区分大小写照常找到;⌘D / ⇧⌘L 不抛错;之后查找照常', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'huge.ts'), `\nx ${'a'.repeat(40000)}\nfoo\n`);
  // 正则过大的错误信息以整段正则开头:先判断再截短
  const crashes: string[] = [];
  const note = (text: string) => {
    if (/too large|plugin crashed/i.test(text)) crashes.push(text.slice(-200));
  };
  window.on('console', (m) => m.type() === 'error' && note(m.text()));
  window.on('pageerror', (e) => note(`${e.message}`));
  const crashed = () => crashes;
  await openAtStart(window, 'huge.ts');
  // 选中第 2 行的 40000 个 a
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('Meta+Shift+ArrowRight');
  await expect.poll(async () => (await cmSelection(content(window))).text.length).toBe(40000);
  await window.keyboard.press('Meta+KeyD');
  await window.keyboard.press('Meta+Shift+KeyL');
  await window.waitForTimeout(300);
  expect((await cmSelection(content(window))).ranges).toBe(1);
  // ⌘F 带入选中的 40000 字:不区分大小写 → 无结果;区分大小写 → 1 / 1
  await window.keyboard.press('Meta+KeyF');
  await expect(search(window)).toHaveValue('a'.repeat(40000));
  await expect(count(window)).toHaveAttribute('data-no-results', '');
  await window.keyboard.press('Meta+Alt+KeyC');
  await expect(count(window)).toHaveText('1 / 1');
  await window.keyboard.press('Meta+Alt+KeyC');
  await expect(count(window)).toHaveAttribute('data-no-results', '');
  // 插件没崩:换个查找词照常计数、高亮
  await window.keyboard.press('Meta+KeyA');
  await window.keyboard.type('foo');
  await expect(count(window)).toHaveText('1 / 1');
  await expect(window.locator('main .cm-searchMatch')).not.toHaveCount(0);
  expect(crashed()).toEqual([]);
});

// 第 134 轮:非正则查找词含 `\n` / `\s` 等字样时 @codemirror/search 当成跨行正则,在选区中查找 / 全字匹配被过滤掉一个匹配后漏掉其余
test('查找词 `\\n`(字面量):在选区中查找只数选区内的,不漏', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'nl.c'), '\nprintf("\\n");\nprintf("\\n");\nprintf("\\n");\n');
  await openAtStart(window, 'nl.c');
  await window.keyboard.press('Meta+KeyF');
  await window.keyboard.type('\\n');
  await expect(count(window)).toHaveText('1 / 3');
  // 编辑区选中第 3–4 行,⌥⌘L 在选区中查找
  await content(window).click();
  await window.keyboard.press('Meta+ArrowUp');
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('Shift+ArrowDown');
  await window.keyboard.press('Meta+Shift+ArrowRight');
  await window.keyboard.press('Meta+Alt+KeyL');
  await expect(window.locator('.cm-search input[name="inSelection"]')).toBeChecked();
  await expect(count(window)).toHaveText(/^(\d+ \/ )?2\b/);
});

test('面板关着时 ⌘G:重新显示面板并跳到下一个,焦点留在编辑区;查找词为空时带入光标处单词', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'next.ts'), '\ntop 1\ntop 2\ntop 3\n');
  writeFileSync(path.join(workspaceRoot, 'word.ts'), 'word x\nfoo word\n');
  await openAtStart(window, 'next.ts');
  await window.keyboard.press('Meta+KeyF');
  await window.keyboard.type('top');
  expect((await cmSelection(content(window))).headLine).toBe(2);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-search')).toHaveCount(0);
  await window.keyboard.press('Meta+KeyG');
  await expect(window.locator('.cm-search')).toBeVisible();
  await expect(count(window)).toHaveText('2 / 3');
  expect((await cmSelection(content(window))).headLine).toBe(3);
  await expect(content(window)).toBeFocused();

  await openAtStart(window, 'word.ts');
  // 同组换文件:面板照样显示、带着 top(VSCode findController.onDidChangeModel);清空查找词再关掉 = 查找词为空
  await expect(search(window)).toHaveValue('top');
  await search(window).fill('');
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-search')).toHaveCount(0);
  await expect(content(window)).toBeFocused();
  await window.keyboard.press('Meta+ArrowUp');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('Meta+KeyG');
  await expect(window.locator('.cm-search')).toBeVisible();
  await expect(search(window)).toHaveValue('word');
  const sel = await cmSelection(content(window));
  expect([sel.text, sel.headLine]).toEqual(['word', 2]);
  await expect(content(window)).toBeFocused();
});
