// 代码编辑器(CodeMirror)右键 → main 弹出原生菜单:VSCode 编辑器右键菜单(转到定义(TS / JS)/ 更改所有匹配项 / 格式化文档 / 剪切 / 复制 / 粘贴 / 命令面板)。
// Playwright 看不到原生菜单:在 main 里把 Menu.prototype.popup 换成记录器(不真正弹出),再验证记录的菜单项。
// BDD 见 src/__tests__/edit-context-menu/。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { cmSelection } from './helpers/codemirror';
import { EDITOR_MODE_EDIT, editorModeButton } from './helpers/editor';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';

/** 把 Menu.prototype.popup 换成记录器(不真正弹出):记下菜单项(id ?? role ?? type)与菜单本身(供点击)。 */
async function recordMenus(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    const g = globalThis as { __ctxMenuRoles?: string[][]; __ctxMenus?: Electron.Menu[] };
    g.__ctxMenuRoles = [];
    g.__ctxMenus = [];
    Menu.prototype.popup = function (this: Electron.Menu) {
      g.__ctxMenus!.push(this);
      g.__ctxMenuRoles!.push(this.items.map((i) => (i.id && !/^\d+$/.test(i.id) ? i.id : (i.role ?? i.type))));
    };
  });
}

const recorded = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { __ctxMenuRoles?: string[][] }).__ctxMenuRoles);

test('代码编辑器右键(TS 文件):转到定义 / ─ / 更改所有匹配项 / ─ / 剪切 / 复制 / 粘贴 / ─ / 命令面板(VSCode 编辑器右键菜单,无全选)', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click({ button: 'right' });

  await expect.poll(() => recorded(electronApp)).toEqual([
    [
      'editor.action.revealDefinition',
      'separator',
      'editor.action.changeAll',
      'separator',
      'cut',
      'copy',
      'paste',
      'separator',
      'workbench.action.showCommands',
    ],
  ]);
});

// 第 243 轮 B 组:mac Chromium 右键会选中指针下的单词;VSCode(contextmenu.ts _onContextMenu)右键处不在选区内只移动光标,在选区内保留选区。
test('代码编辑器右键单词:不选词,光标移到右键处;右键在已有选区内保留选区', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await expect.poll(async () => (await cmSelection(cm)).head).toBe(20);
  await cm.getByText('export', { exact: true }).click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toHaveLength(1);
  const sel = await cmSelection(cm);
  expect(sel.text).toBe('');
  expect(sel.head).toBeGreaterThan(0);
  expect(sel.head).toBeLessThan(6);
  // 选区读进 CodeMirror 是异步的(selectionchange):稍等后仍是光标
  await window.waitForTimeout(300);
  expect((await cmSelection(cm)).text).toBe('');
  expect(await cm.evaluate((el) => el.ownerDocument.getSelection()?.isCollapsed)).toBe(true);

  await window.keyboard.press('Escape');
  await window.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await cmSelection(cm)).text).toBe('export const a = 1;\n');
  await cm.getByText('const', { exact: true }).click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toHaveLength(2);
  await window.waitForTimeout(300);
  expect((await cmSelection(cm)).text).toBe('export const a = 1;\n');
});

/** 改脏 a.ts → 外部改盘 → ⌘S 冲突框 →「比较」→ 差异 tab(左磁盘只读 / 右你的版本)。 */
async function openConflictCompare(window: Page, workspaceRoot: string): Promise<Locator> {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// mine\n');
  writeFileSync(path.join(workspaceRoot, 'src/a.ts'), 'export const theirs = 1;\n');
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(比较|Compare|비교)$/ }).click();
  const panel = window.locator('[data-conflict-diff-panel]');
  await expect(panel.locator('.cm-merge-a .cm-content')).toContainText('theirs', { timeout: 10_000 });
  return panel;
}

// 第 243 轮 B 组:冲突比较两侧也是代码编辑器菜单(VSCode 差异编辑器);只读的磁盘侧没有更改所有匹配项 / 剪切 / 粘贴(VSCode when: writable)
test('冲突比较两侧右键:你的版本 = 代码编辑器菜单;磁盘侧(只读)= 复制 / ─ / 命令面板', async ({ window, electronApp, workspaceRoot }) => {
  const panel = await openConflictCompare(window, workspaceRoot);
  await recordMenus(electronApp);
  await panel.locator('.cm-merge-b .cm-content').getByText('mine').click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([
    ['editor.action.changeAll', 'separator', 'cut', 'copy', 'paste', 'separator', 'workbench.action.showCommands'],
  ]);
  await panel.locator('.cm-merge-a .cm-content').getByText('theirs').click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toHaveLength(2);
  expect((await recorded(electronApp))![1]).toEqual(['copy', 'separator', 'workbench.action.showCommands']);
  // 磁盘侧右键同样不选词
  expect((await cmSelection(panel.locator('.cm-merge-a .cm-content'))).text).toBe('');
});

test('搜索编辑器结果(只读)右键:复制 / ─ / 命令面板', async ({ window, electronApp }) => {
  await window.locator('text=src').first().click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.locator('[data-testid=search-panel]').getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('export');
  await expect(window.locator('[data-testid=search-panel] [data-search-status]')).toHaveText(/2/, { timeout: 10_000 });
  await input.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Alt+Enter');
  const results = window.locator('[data-search-editor] .cm-content');
  await expect(results).toContainText('a.ts', { timeout: 10_000 });
  await recordMenus(electronApp);
  await results.getByText('a.ts').first().click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([['copy', 'separator', 'workbench.action.showCommands']]);
});

test('JSON 文件右键多出「格式化文档」;点「更改所有匹配项」选中光标处单词的所有匹配', async ({ window, electronApp, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'data.json'), '{"foo": 1, "bar": "foo", "foo2": 3}');
  await recordMenus(electronApp);
  await window.locator('text=data.json').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('"bar"', { timeout: 10_000 });
  // 右键落在第一个 foo 上(右键按下把光标移到该处)
  const foo = cm.getByText('"foo"', { exact: true }).first();
  await foo.click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([
    [
      'editor.action.changeAll',
      'editor.action.formatDocument',
      'separator',
      'cut',
      'copy',
      'paste',
      'separator',
      'workbench.action.showCommands',
    ],
  ]);
  // 点菜单项(走 main 的菜单命令 → renderer 执行)
  await electronApp.evaluate(() => {
    const g = globalThis as { __ctxMenus?: Electron.Menu[] };
    g.__ctxMenus!.at(-1)!.items.find((i) => i.id === 'editor.action.changeAll')!.click();
  });
  await expect.poll(async () => (await cmSelection(cm)).ranges).toBeGreaterThanOrEqual(2);
  expect((await cmSelection(cm)).text).toBe('foo');
});

// mac 上 role 项由系统原生执行(undo: 选择器),记录器里的菜单项 click() 不生效 → 只验菜单项与可用性(Chromium editFlags)
test('输入框(命令面板)右键:撤销 / 重做 / ─ / 剪切 / 复制 / 粘贴 / ─ / 全选(VSCode 输入框右键菜单),输入后撤销可用、重做置灰', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  await window.keyboard.type('abc');
  await expect(input).toHaveValue('abc');
  await input.click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([
    ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectall'],
  ]);
  const enabled = await electronApp.evaluate(() => {
    const g = globalThis as { __ctxMenus?: Electron.Menu[] };
    return g.__ctxMenus!.at(-1)!.items.filter((i) => i.role === 'undo' || i.role === 'redo').map((i) => i.enabled);
  });
  expect(enabled).toEqual([true, false]);
});

// Milkdown 正文(contenteditable)与其中的代码块(CodeMirror)各有自己的撤销栈,Chromium 原生撤销与之不一致 → 不给撤销 / 重做
//(VSCode 只对 HTMLInputElement / HTMLTextAreaElement 加);剪切 / 复制 / 粘贴 / 全选照旧。
test('Markdown 编辑模式正文与代码块右键:没有撤销 / 重做', async ({ window, electronApp, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'notes.md'), '# Title\n\nbody text\n\n```js\nconst x = 1;\n```\n');
  await recordMenus(electronApp);
  await window.locator('text=notes.md').first().click();
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror[contenteditable="true"]');
  await expect(pm).toContainText('body text', { timeout: 10_000 });
  await pm.getByText('body text').click();
  await window.keyboard.type('xyz');
  await pm.getByText('body text').click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([['cut', 'copy', 'paste', 'separator', 'selectall']]);
  await pm.locator('.cm-content').getByText('const').click({ button: 'right' });
  await expect.poll(() => recorded(electronApp)).toEqual([
    ['cut', 'copy', 'paste', 'separator', 'selectall'],
    ['cut', 'copy', 'paste', 'separator', 'selectall'],
  ]);
});

// 渲染层自定义菜单(Explorer 行 Radix ContextMenu)对 contextmenu 调 preventDefault → webContents 不再发 'context-menu',
// main 不弹原生菜单,不出双菜单。直接数 'context-menu' 事件(而非弹出次数:非可编辑无选区时本就不弹,数弹出区分不了)。
test('Explorer 行右键只出自定义菜单,main 收不到 context-menu 事件', async ({ window, electronApp }) => {
  await electronApp.evaluate(({ BrowserWindow }) => {
    const g = globalThis as { __ctxEvents?: number };
    g.__ctxEvents = 0;
    BrowserWindow.getAllWindows()[0]!.webContents.on('context-menu', () => {
      g.__ctxEvents! += 1;
    });
  });
  const ctxEvents = () =>
    electronApp.evaluate(() => (globalThis as { __ctxEvents?: number }).__ctxEvents);

  await window.locator('text=src').first().click({ button: 'right' });
  await expect(window.getByRole('menu')).toBeVisible({ timeout: 5_000 });
  await window.waitForTimeout(300);
  expect(await ctxEvents()).toBe(0);

  // 对照:不接管右键的区域(面板空白处)事件照常到达 main。
  await window.keyboard.press('Escape');
  await window.locator('main').first().click({ button: 'right', position: { x: 5, y: 5 } });
  await expect.poll(ctxEvents).toBe(1);
});
