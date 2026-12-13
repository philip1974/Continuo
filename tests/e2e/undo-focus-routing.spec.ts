// ⌘Z / ⇧⌘Z 按焦点分派(BDD: src/__tests__/app-menu-bar/ 第 6 条「按键」、src/__tests__/explorer-file-undo/ 规则 9 / 10)。
// VSCode EditorOrNativeTextInputCommand:编辑器有焦点 → 只撤销编辑器(栈空无操作);焦点在输入框 → 原生撤销;其它 → 活动编辑器。
// 不能落到 Chromium 原生撤销(整页共用一个栈):它会清掉没有焦点的侧栏搜索框并把焦点拽过去。
// Playwright 在 macOS 上按 ⌘Z 会附带 Chromium 编辑命令 undo(与 macOS 菜单 accelerator 走到 webContents.undo() 等效):页面没有
// preventDefault 时同样执行整页原生撤销,故按键可直接复现。
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, editorModeButton, editorTab, openWorkspaceFile } from './helpers/editor';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';
import { SETTINGS_NAV } from './helpers/settings';

const QUERY = /^(搜索|Search|검색)$/;
const STATUS = '[data-testid=search-panel] [data-search-status]';
const resultsTree = (window: Page) => window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });
const CM = 'main [data-editor-panel-root] .cm-content';

/** ⇧⌘F 打开搜索并逐键输入 query(逐键输入进入 Chromium 原生撤销栈,同真实输入)。 */
async function typeInSearch(window: Page, query: string): Promise<Locator> {
  await waitForTestHooks(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await window.keyboard.type(query);
  await expect(input).toHaveValue(query);
  return input;
}

/** 打开 src/a.ts 并在行尾逐键输入 zzz。 */
async function typeInCodeEditor(window: Page): Promise<Locator> {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator(CM).first();
  await expect(cm).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('zzz');
  await expect(cm).toContainText('zzz');
  return cm;
}

const activeInside = (window: Page, selector: string) =>
  window.evaluate((sel) => document.activeElement?.closest(sel) !== null, selector);

/**
 * 按键并模拟 macOS 应用菜单的 accelerator 兜底(E2E 模式应用菜单为 null):页面没有 preventDefault 的撤销 / 重做键,真实应用里会触发
 * 菜单项 → main 对获焦 webContents 原生 undo() / redo()(menu-command.ts runEditUndoRedo viaKey)。Playwright 附带的编辑命令
 * 与它并不总等效(焦点进了 ProseMirror 后会被其 beforeinput 拦下),故这里按真实应用补上菜单那一步。
 */
async function pressWithMenuFallback(app: ElectronApplication, window: Page, key: string, op: 'undo' | 'redo'): Promise<void> {
  // window 级冒泡监听:排在文档上的分派(trackUndoRedoKey)之后,看到的就是菜单 accelerator 会看到的结果
  await window.evaluate(() => {
    const g = globalThis as unknown as { __keyPrevented?: boolean } & Window;
    delete g.__keyPrevented;
    // 只记 Z 键本身(先按下的 Meta / Shift 也是 keydown)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'z') return;
      g.__keyPrevented = e.defaultPrevented;
      g.removeEventListener('keydown', onKey);
    };
    g.addEventListener('keydown', onKey);
  });
  await window.keyboard.press(key);
  const prevented = await window.evaluate(() => (globalThis as unknown as { __keyPrevented?: boolean }).__keyPrevented);
  expect(prevented).toBeDefined();
  if (prevented) return;
  await app.evaluate(({ webContents }, op) => {
    const wc = webContents.getFocusedWebContents();
    if (op === 'undo') wc?.undo();
    else wc?.redo();
  }, op);
}

test('Markdown 编辑模式无可撤销内容、点回编辑区后 ⌘Z / ⇧⌘Z:侧栏搜索框不变,焦点交给正文(撤销无操作)', async ({ window, electronApp }) => {
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const heading = window.locator('main .milkdown .ProseMirror h1');
  await expect(heading).toHaveText('Test Workspace', { timeout: 10_000 });
  const search = await typeInSearch(window, 'needle');
  // 点回编辑区的空白处:焦点落在编辑器面板根上(不在 ProseMirror 里;ProseMirror 自己总会截住 ⌘Z,焦点在正文时不受影响)
  const root = window.locator('main [data-editor-panel-root]').first();
  const box = (await root.boundingBox())!;
  await window.mouse.click(box.x + box.width / 2, box.y + box.height - 20);
  await expect.poll(() => activeInside(window, '[data-editor-panel-root]')).toBe(true);
  expect(await activeInside(window, '.ProseMirror')).toBe(false);
  await pressWithMenuFallback(electronApp, window, 'ControlOrMeta+KeyZ', 'undo');
  await window.waitForTimeout(300);
  await expect(search).toHaveValue('needle');
  expect(await activeInside(window, '.ProseMirror')).toBe(true);
  await pressWithMenuFallback(electronApp, window, 'ControlOrMeta+Shift+KeyZ', 'redo');
  await window.waitForTimeout(300);
  await expect(search).toHaveValue('needle');
  expect(await activeInside(window, '.ProseMirror')).toBe(true);
  await expect(heading).toHaveText('Test Workspace');
});

test('搜索结果树获焦时 ⌘Z 撤销活动编辑器(先聚焦它),搜索框不变;⇧⌘Z 重做', async ({ window }) => {
  const cm = await typeInCodeEditor(window);
  const search = await typeInSearch(window, 'export');
  await expect(window.locator(STATUS)).toContainText(/2/, { timeout: 10_000 });
  const tree = resultsTree(window);
  await tree.getByRole('treeitem').first().click();
  await expect(tree).toBeFocused();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('export');
  expect(await activeInside(window, '.cm-content')).toBe(true);
  await tree.focus();
  await window.keyboard.press('ControlOrMeta+Shift+KeyZ');
  await expect(cm).toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('export');
});

test('编辑器 tab 获焦时 ⌘Z 撤销活动编辑器,搜索框不变;搜索框里 ⌘Z 仍撤销搜索框自己的输入', async ({ window }) => {
  const cm = await typeInCodeEditor(window);
  const search = await typeInSearch(window, 'needle');
  await editorTab(window, 'a.ts').focus();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('needle');
  // 输入框获焦:原生撤销照旧(撤销的是搜索框里的输入,编辑器不动)
  await search.focus();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(search).not.toHaveValue('needle', { timeout: 5_000 });
  await expect(cm.locator('.cm-line').first()).toHaveText('export const a = 1;');
});

test('移动确认框的「不再询问」勾选框获焦时 ⌘Z 无操作:搜索框不变、编辑器不变、焦点留在对话框;对话框里的文本输入框仍原生撤销', async ({
  window,
  workspaceRoot,
}) => {
  const cm = await typeInCodeEditor(window);
  const search = await typeInSearch(window, 'needle');
  await window.keyboard.press('ControlOrMeta+Shift+KeyE');
  const rowOf = (p: string) => window.locator(`[role=treeitem][title="${p}"]`);
  await rowOf(path.join(workspaceRoot, 'README.md')).dragTo(rowOf(path.join(workspaceRoot, 'src')));
  const dialog = window.getByRole('dialog');
  const dontAsk = dialog.getByRole('checkbox', { name: /(Do not ask me again|不再询问|다시 묻지 않음)/ });
  // 等对话框的初始焦点(主按钮)落定,再把焦点移到勾选框
  await expect(dialog.getByRole('button', { name: /^(Move|移动|이동)$/ })).toBeFocused({ timeout: 5_000 });
  await window.waitForTimeout(500);
  await dontAsk.focus();
  await expect(dontAsk).toBeFocused();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await window.waitForTimeout(300);
  await expect(dontAsk).toBeFocused();
  await expect(search).toHaveValue('needle');
  await expect(cm).toContainText('zzz');
  await dialog.getByRole('button', { name: /^(Cancel|取消|취소)$/ }).click();
  await expect(dialog).toHaveCount(0);

  // Modal(命令面板)里的文本输入框:原生撤销照旧(撤销的是它自己的输入)
  await openCommandPalette(window);
  const palette = commandPaletteInput(window);
  await expect(palette).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('qq');
  await expect(palette).toHaveValue(/qq$/);
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(palette).not.toHaveValue(/qq$/, { timeout: 5_000 });
  await expect(search).toHaveValue('needle');
  await expect(cm).toContainText('zzz');
});

test('⌘Z 改绑给别的命令(settings.toggle)后,编辑器 tab 获焦按 ⌘Z 只执行该命令,不撤销编辑器', async ({ window }) => {
  const cm = await typeInCodeEditor(window);
  await window.evaluate(() => globalThis.__continuoTest!.setHotkey('settings.toggle', 'mod+z'));
  await window.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await editorTab(window, 'a.ts').focus();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
  // 再按一次 ⌘Z 收回设置(settings.toggle),编辑器里的输入始终没被撤销
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toHaveCount(0, { timeout: 10_000 });
  await expect(cm).toContainText('zzz');
});

// popout 子窗的热键分发只执行子窗命令:⌘Z 胜出命令(settings.toggle)不是子窗命令 → 子窗没人执行它,撤销兜底照常撤销子窗的活动
// 编辑器(修复前放行 → 落到原生菜单撤销,子窗编辑器不撤销)
test('⌘Z 改绑给非子窗命令(settings.toggle)后,popout 子窗编辑器 tab 获焦按 ⌘Z 撤销子窗编辑器,不打开设置', async ({
  electronApp,
  window,
}) => {
  test.setTimeout(90_000);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator(CM).first()).toContainText('export const a = 1;', { timeout: 10_000 });
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => electronApp.windows().length, { timeout: 15_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await child.bringToFront();
  const cm = child.locator('.cm-content').first();
  await expect(cm).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm.click();
  await child.keyboard.press('ControlOrMeta+End');
  await child.keyboard.type('zzz');
  await expect(cm).toContainText('zzz');
  // 子窗查找框里再输入(原生撤销栈最近一项):原生撤销会撤掉它而不是编辑器
  await child.keyboard.press('ControlOrMeta+KeyF');
  const find = child.locator('.cm-search [name="search"]');
  await expect(find).toBeFocused({ timeout: 5_000 });
  await child.keyboard.type('needle');
  await expect(find).toHaveValue('needle');
  await window.evaluate(() => globalThis.__continuoTest!.setHotkey('settings.toggle', 'mod+z'));
  await window.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await editorTab(child, 'a.ts').focus();
  await pressWithMenuFallback(electronApp, child, 'ControlOrMeta+KeyZ', 'undo');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await expect(find).toHaveValue('needle');
  await window.waitForTimeout(300);
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toHaveCount(0);
  await expect(child.getByRole('navigation', { name: SETTINGS_NAV })).toHaveCount(0);
});

test('文件树获焦:没有文件操作时 ⌘Z 撤销活动编辑器;改名后 ⌘Z 撤销改名(编辑器不动)', async ({ window, workspaceRoot }) => {
  const cm = await typeInCodeEditor(window);
  const search = await typeInSearch(window, 'needle');
  await window.keyboard.press('ControlOrMeta+Shift+KeyE');
  // 只给树焦点(单击会预览打开 b.ts,活动编辑器就换了)
  const row = window.getByRole('treeitem', { name: /^b\.ts$/ });
  await row.focus();
  await expect.poll(() => activeInside(window, '[data-explorer-file-tree]')).toBe(true);
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('needle');
  expect(await activeInside(window, '.cm-content')).toBe(true);
  await row.focus();
  await window.keyboard.press('ControlOrMeta+Shift+KeyZ');
  await expect(cm).toContainText('zzz', { timeout: 5_000 });

  // 有文件操作:树里 ⌘Z 撤销改名,不碰编辑器(a.ts 仍是脏的、内容不变)
  await row.click();
  await row.press('F2');
  const input = window.locator('[role=treeitem] input');
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.fill('c.ts');
  await input.press('Enter');
  const renamed = path.join(workspaceRoot, 'src', 'c.ts');
  await expect.poll(() => existsSync(renamed)).toBe(true);
  await window.getByRole('treeitem', { name: /^c\.ts$/ }).click();
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect.poll(() => existsSync(path.join(workspaceRoot, 'src', 'b.ts'))).toBe(true);
  expect(existsSync(renamed)).toBe(false);
  await editorTab(window, 'a.ts').click();
  await expect(window.locator(CM).first()).toContainText('zzz', { timeout: 5_000 });
});
