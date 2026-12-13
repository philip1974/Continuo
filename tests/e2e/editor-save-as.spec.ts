// 另存为 / 新建无标题文件 / 保存失败提示的「另存为… / 重试」(BDD: src/__tests__/editor-save-as/)。原生保存对话框换成桩
//(同 terminal-new-no-workspace 对打开文件夹对话框的做法):记录默认位置,返回测试给定的路径。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_DONT_SAVE,
  EDITOR_SAVE_CHANGES_TITLE,
  EDITOR_TABS,
  editorModeButton,
  editorTab,
  editorTabItem,
  openWorkspaceFile,
} from './helpers/editor';

const SAVE_AS_BUTTON = /^(Save As…|另存为…|다른 이름으로 저장…)$/;
const RETRY_BUTTON = /^(Retry|重试|다시 시도)$/;
const UNTITLED_1 = /^(Untitled-1|无标题-1|제목 없음-1)/;

/** 保存对话框桩:每次返回 picked(null = 取消),记下 defaultPath。 */
async function stubSaveDialog(app: ElectronApplication, picked: string | null): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    const g = globalThis as unknown as { __saveDialogDefaults: string[] };
    g.__saveDialogDefaults = [];
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const opts = args[args.length - 1] as { defaultPath?: string };
      g.__saveDialogDefaults.push(opts.defaultPath ?? '');
      return picked === null ? { canceled: true, filePath: '' } : { canceled: false, filePath: picked };
    }) as typeof dialog.showSaveDialog;
  }, picked);
}

const dialogDefaults = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { __saveDialogDefaults: string[] }).__saveDialogDefaults);

async function typeAtEnd(window: Page, text: string): Promise<void> {
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(text);
}

test('⇧⌘S 另存为:默认位置 = 原路径;写到选定路径,原 tab 换成新文件,原文件不变', async ({ electronApp, window, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const copy = path.join(workspaceRoot, 'copy.ts');
  await stubSaveDialog(electronApp, copy);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await typeAtEnd(window, '\n// saved-as');
  await window.keyboard.press('ControlOrMeta+Shift+S');

  await expect.poll(() => (existsSync(copy) ? readFile(copy, 'utf8') : ''), { timeout: 10_000 }).toContain('// saved-as');
  expect(await dialogDefaults(electronApp)).toEqual([a]);
  expect(await readFile(a, 'utf8')).toBe('export const a = 1;\n');
  await expect(editorTab(window, /^copy\.ts/)).toBeVisible();
  await expect(editorTab(window, /^a\.ts/)).toHaveCount(0);
});

// 第 262 轮:VSCode 只替换发起组(editorService.save targetGroups = [groupId]),原文件 revert(textFileService.doSaveAs)
test('多编辑器组:组 2 修改后另存为 → 只有组 2 换成新文件;组 1 仍是原文件,内容回到磁盘版本、干净', async ({ electronApp, window, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const c = path.join(workspaceRoot, 'c.ts');
  await stubSaveDialog(electronApp, c);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const groups = window.locator('[data-editor-panel-root]');
  const cm1 = groups.nth(0).locator('.cm-content');
  await expect(cm1).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const cm2 = groups.nth(1).locator('.cm-content');
  await cm2.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('\n// saved-as');
  await expect(cm1).toContainText('// saved-as');
  await window.keyboard.press('ControlOrMeta+Shift+S');

  await expect.poll(() => (existsSync(c) ? readFile(c, 'utf8') : ''), { timeout: 10_000 }).toContain('// saved-as');
  const tabs = (i: number) => groups.nth(i).getByRole('tablist', { name: EDITOR_TABS }).locator('div.wm-tab-nav-item');
  await expect(tabs(1)).toHaveCount(1);
  await expect(tabs(1).first()).toContainText(/^c\.ts/);
  await expect(tabs(0)).toHaveCount(1);
  await expect(tabs(0).first()).toContainText(/^a\.ts/);
  await expect(cm2).toContainText('// saved-as');
  await expect(cm1).not.toContainText('// saved-as');
  await expect(cm1).toContainText('export const a = 1;');
  await expect(tabs(0).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(0);
  await expect(tabs(1).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(0);
  expect(await readFile(a, 'utf8')).toBe('export const a = 1;\n');
});

// 第 265 轮:此前只换发起组时别的组里已开着的目标文件 tab 被关掉。VSCode textFileService.doSaveAsTextFile 目标模型已加载 → updateModel
// 改其内容;editorService.save 只在发起组 replaceEditors —— 别的组里目标文件的编辑器保留并显示新内容
test('多编辑器组:另存为到别的组开着的文件 → 那个组的 tab 留下,显示另存的内容、干净', async ({ electronApp, window, workspaceRoot }) => {
  const b = path.join(workspaceRoot, 'src/b.ts');
  await stubSaveDialog(electronApp, b);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const groups = window.locator('[data-editor-panel-root]');
  const cm1 = groups.nth(0).locator('.cm-content');
  await expect(cm1).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const cm2 = groups.nth(1).locator('.cm-content');
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(cm2).toContainText('export const b = 2;');
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('\n// saved-as');
  await window.keyboard.press('ControlOrMeta+Shift+S');

  await expect.poll(() => readFile(b, 'utf8'), { timeout: 10_000 }).toContain('// saved-as');
  const tabs = (i: number) => groups.nth(i).getByRole('tablist', { name: EDITOR_TABS }).locator('div.wm-tab-nav-item');
  await expect(tabs(0)).toHaveCount(1);
  await expect(tabs(0).first()).toContainText(/^b\.ts/);
  await expect(tabs(1)).toHaveCount(2);
  await expect(tabs(1).nth(0)).toContainText(/^a\.ts/);
  await expect(tabs(1).nth(1)).toContainText(/^b\.ts/);
  await expect(
    groups.nth(1).getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').filter({ hasText: /^b\.ts/ }).first(),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(cm2).toContainText('// saved-as');
  await expect(cm2).toContainText('export const a = 1;');
  await expect(tabs(1).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(0);
  await expect(tabs(0).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(0);
});

// 第 266 轮:此前别的组里留下的目标 tab 把覆盖当作别处的修改套进来,目标文件原有的撤销历史被映射到新内容上,⌘Z 得到从未存在过的
// 内容(`export const a = 1;\nsaved-as`);目标在后台 tab 时 ⌘Z 无操作。VSCode doSaveAsTextFile → modelService.updateModel 把整篇替换
// 作为独立一步推入目标的撤销栈:⌘Z 回到被覆盖前的内容,再 ⌘Z 撤更早的编辑
for (const background of [false, true]) {
  test(`多编辑器组:另存为覆盖别的组开着的文件${background ? '(在后台 tab)' : ''} → 那个组 ⌘Z 回到被覆盖前的内容(脏),再 ⌘Z 撤更早的输入`, async ({
    electronApp,
    window,
    workspaceRoot,
  }) => {
    const b = path.join(workspaceRoot, 'src/b.ts');
    await stubSaveDialog(electronApp, b);
    await openWorkspaceFile(window, ['src', 'a.ts']);
    const groups = window.locator('[data-editor-panel-root]');
    const cm1 = groups.nth(0).locator('.cm-content');
    await expect(cm1).toContainText('export const a = 1;', { timeout: 10_000 });
    await cm1.click();
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(groups).toHaveCount(2, { timeout: 10_000 });
    const cm2 = groups.nth(1).locator('.cm-content');
    await openWorkspaceFile(window, ['src', 'b.ts']);
    await expect(cm2).toContainText('export const b = 2;');
    await cm2.click();
    await window.keyboard.press('ControlOrMeta+End');
    await window.keyboard.type('\n// QQQ');
    await window.keyboard.press('ControlOrMeta+S');
    await expect.poll(() => readFile(b, 'utf8'), { timeout: 10_000 }).toContain('// QQQ');
    const tabs = (i: number) => groups.nth(i).getByRole('tablist', { name: EDITOR_TABS }).locator('div.wm-tab-nav-item');
    if (background) await tabs(1).nth(0).click();
    await cm1.click();
    await window.keyboard.press('ControlOrMeta+End');
    await window.keyboard.type('\n// saved-as');
    await window.keyboard.press('ControlOrMeta+Shift+S');
    await expect.poll(() => readFile(b, 'utf8'), { timeout: 10_000 }).toContain('// saved-as');

    if (background) await tabs(1).nth(1).click();
    await expect(cm2).toContainText('// saved-as');
    await expect(tabs(1).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(0);
    await cm2.click();
    await window.keyboard.press('ControlOrMeta+Z');
    await expect(cm2).toContainText('// QQQ');
    await expect(cm2).not.toContainText('saved-as');
    await expect(cm2).toContainText('export const b = 2;');
    await expect(tabs(1).nth(1).locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(1);
    await window.keyboard.press('ControlOrMeta+Z');
    await expect(cm2).not.toContainText('QQQ');
    await expect(cm2).toContainText('export const b = 2;');
    await expect(cm2).not.toContainText('export const a');
  });
}

// 第 263 轮:此前另存为把各组指向原文件的导航条目都改指新路径,组 1 后退开出新文件。VSCode historyService 文件条目只随移动 / 删除改写
test('多编辑器组:组 2 另存为后,后退回到原文件(组 2 重开 a.ts,组 1 回到 a.ts),组 1 不开新文件', async ({ electronApp, window, workspaceRoot }) => {
  const n = path.join(workspaceRoot, 'n.ts');
  await stubSaveDialog(electronApp, n);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const groups = window.locator('[data-editor-panel-root]');
  const cm1 = groups.nth(0).locator('.cm-content');
  await expect(cm1).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm1.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const cm2 = groups.nth(1).locator('.cm-content');
  await cm1.click();
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(cm1).toContainText('export const b = 2;');
  await cm2.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('\n// saved-as');
  await window.keyboard.press('ControlOrMeta+Shift+S');
  await expect.poll(() => (existsSync(n) ? readFile(n, 'utf8') : ''), { timeout: 10_000 }).toContain('// saved-as');
  const tab = (i: number, name: RegExp) =>
    groups.nth(i).getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').filter({ hasText: name }).first();
  await expect(tab(1, /^n\.ts/)).toHaveAttribute('aria-selected', 'true');
  await cm1.click();

  const back = process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft';
  // 栈:… g2:a → g2:n → g1:b。后退:g2:n → g2:a(原文件在组 2 重开)→ g1:b → g1:a
  await window.keyboard.press(back);
  await expect(tab(1, /^n\.ts/)).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press(back);
  await expect(tab(1, /^a\.ts/)).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await window.keyboard.press(back);
  await expect(tab(0, /^b\.ts/)).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press(back);
  await expect(tab(0, /^a\.ts/)).toHaveAttribute('aria-selected', 'true');
  await expect(cm1).toContainText('export const a = 1;');
  await expect(tab(0, /^n\.ts/)).toHaveCount(0);
});

test('⌘N 新建无标题文件 → 输入 → ⌘S 走另存为(默认 = 工作区根 + 首行名字)', async ({ electronApp, window, workspaceRoot }) => {
  const target = path.join(workspaceRoot, 'notes.txt');
  await stubSaveDialog(electronApp, target);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press('ControlOrMeta+n');
  await expect(editorTab(window, UNTITLED_1)).toBeVisible({ timeout: 10_000 });
  await typeAtEnd(window, 'hello world\nsecond line');
  await window.keyboard.press('ControlOrMeta+s');

  await expect.poll(() => (existsSync(target) ? readFile(target, 'utf8') : ''), { timeout: 10_000 }).toBe(
    'hello world\nsecond line',
  );
  expect(await dialogDefaults(electronApp)).toEqual([path.join(workspaceRoot, 'hello world.txt')]);
  await expect(editorTab(window, /^notes\.txt/)).toBeVisible();
  await expect(editorTab(window, UNTITLED_1)).toHaveCount(0);
});

test('无标题文件在对话框取消 → 仍是无标题 tab,什么都不写', async ({ electronApp, window }) => {
  await stubSaveDialog(electronApp, null);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press('ControlOrMeta+n');
  await typeAtEnd(window, 'draft');
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await dialogDefaults(electronApp)).length).toBe(1);
  await expect(editorTab(window, UNTITLED_1)).toBeVisible();
});

const runCommand = (window: Page, id: string): Promise<boolean> =>
  window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);

// 第 327 轮 B 组:此前按标识读盘 →「"untitled:Untitled-1" 还原失败:找不到文件」,仍脏、内容不变。VSCode UntitledTextEditorModel.revert
// 清空内容、标为不脏;SearchEditorInput.revert(无 backingUri)清空结果
test('还原文件:无标题文件 → 内容清空、不脏、tab 保留,不报错;再还原空的干净无标题文件也不报错', async ({ window }) => {
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press('ControlOrMeta+n');
  await typeAtEnd(window, 'hello untitled');
  const item = editorTabItem(window, UNTITLED_1);
  await expect(item).toHaveAttribute('data-dirty', 'true');
  expect(await runCommand(window, 'workbench.action.files.revert')).toBe(true);
  await expect(item).toHaveAttribute('data-dirty', 'false');
  await expect(window.locator('.cm-content').first()).not.toContainText('hello untitled');
  await expect(editorTab(window, UNTITLED_1)).toBeVisible();
  expect(await runCommand(window, 'workbench.action.files.revert')).toBe(true);
  await window.waitForTimeout(500);
  await expect(window.locator('.toast')).toHaveCount(0);
  await expect(editorTab(window, UNTITLED_1)).toBeVisible();
});

test('还原文件:未保存的搜索编辑器 → 结果清空、查询保留、不脏,不报错', async ({ window }) => {
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  expect(await runCommand(window, 'search.action.openNewEditor')).toBe(true);
  const se = window.locator('[data-search-editor]');
  const query = se.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await query.fill('export const');
  await query.press('Enter');
  const results = se.locator('.cm-content');
  await expect(results).toContainText('a.ts:', { timeout: 10_000 });
  expect(await runCommand(window, 'workbench.action.files.revert')).toBe(true);
  await expect(results).not.toContainText('a.ts:');
  await expect(query).toHaveValue('export const');
  // 标题:查询 ≥ 12 个字符截成 9 个 + `...`
  await expect(editorTabItem(window, /^(搜索：|Search: |검색: )export co\.\.\./)).toHaveAttribute('data-dirty', 'false');
  await window.waitForTimeout(500);
  await expect(window.locator('.toast')).toHaveCount(0);
});

// 第 327 轮 B 组:此前按 tab 顺序逐个保存,取消第一个无标题文件后第二个仍弹框,弹框前也不切到该文件。VSCode editorService.save:
// 有路径的先保存,无标题的逐个 openEditor 后弹框,取消即 break
test('全部保存:两个无标题文件 + 一个脏文件,取消第一个另存为 → 只弹一次框、停在第一个无标题文件,有路径的文件已落盘', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await stubSaveDialog(electronApp, null);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press('ControlOrMeta+n');
  await typeAtEnd(window, 'first draft');
  await window.keyboard.press('ControlOrMeta+n');
  await typeAtEnd(window, 'second draft');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('export const a = 1;', { timeout: 10_000 });
  await typeAtEnd(window, '\n// save-all');
  await expect(editorTabItem(window, /^a\.ts/)).toHaveAttribute('data-dirty', 'true');

  expect(await runCommand(window, 'workbench.action.files.saveAll')).toBe(true);
  expect(await readFile(path.join(workspaceRoot, 'src/a.ts'), 'utf8')).toContain('// save-all');
  expect(await dialogDefaults(electronApp)).toHaveLength(1);
  await expect(editorTab(window, UNTITLED_1)).toHaveAttribute('aria-selected', 'true');
  await expect(window.locator('.cm-content').first()).toContainText('first draft');
  await expect(editorTabItem(window, /^(Untitled-2|无标题-2|제목 없음-2)/)).toHaveAttribute('data-dirty', 'true');
});

// 第 328 轮 A1:覆盖确认框只是被弹出、没被等待,全部保存随即切到无标题 tab 并弹另存为(确认框所指的 a.ts 被切走)
test('全部保存:有路径文件遇磁盘已被外部修改 → 确认框开着时不弹另存为、活动 tab 仍是它;取消确认后才切到无标题文件弹另存为', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await stubSaveDialog(electronApp, null);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  await window.keyboard.press('ControlOrMeta+n');
  await typeAtEnd(window, 'draft');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('export const a = 1;', { timeout: 10_000 });
  await typeAtEnd(window, '\n// mine');
  await expect(editorTabItem(window, /^a\.ts/)).toHaveAttribute('data-dirty', 'true');
  await writeFile(path.join(workspaceRoot, 'src/a.ts'), 'export const theirs = 1;\n');

  void runCommand(window, 'workbench.action.files.saveAll');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await window.waitForTimeout(500);
  expect(await dialogDefaults(electronApp)).toHaveLength(0);
  await expect(editorTab(window, /^a\.ts/)).toHaveAttribute('aria-selected', 'true');

  await dialog.getByRole('button', { name: /^(取消|Cancel|취소)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await dialogDefaults(electronApp)).length, { timeout: 5_000 }).toBe(1);
  await expect(editorTab(window, UNTITLED_1)).toHaveAttribute('aria-selected', 'true');
  expect(await readFile(path.join(workspaceRoot, 'src/a.ts'), 'utf8')).toBe('export const theirs = 1;\n');
});

// 第 328 轮 A1:还原按上次搜完的头部写回,查询框被重置成旧查询,未触发的去抖再按旧查询把结果填回。VSCode 只清结果、配置不动
test('还原文件:未保存的搜索编辑器清空查询框后还原 → 查询框仍为空、结果清空;改了查询未搜就还原 → 查询框不变回旧查询', async ({
  window,
}) => {
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
  expect(await runCommand(window, 'search.action.openNewEditor')).toBe(true);
  const se = window.locator('[data-search-editor]');
  const query = se.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  const results = se.locator('.cm-content');
  await query.fill('export const');
  await query.press('Enter');
  await expect(results).toContainText('a.ts:', { timeout: 10_000 });

  // P3
  await query.fill('');
  expect(await runCommand(window, 'workbench.action.files.revert')).toBe(true);
  await expect(results).not.toContainText('a.ts:');
  await window.waitForTimeout(800);
  await expect(query).toHaveValue('');
  await expect(results).not.toContainText('a.ts:');

  // P4:先搜出结果,再改查询、去抖未到就还原
  await query.fill('export const');
  await query.press('Enter');
  await expect(results).toContainText('a.ts:', { timeout: 10_000 });
  await query.fill('export const b');
  expect(await runCommand(window, 'workbench.action.files.revert')).toBe(true);
  await expect(query).toHaveValue('export const b');
  // 去抖按当前输入搜(VSCode runSearchDelayer 不取消):结果是新查询的,不是旧查询填回
  await expect(results).toContainText('b.ts:', { timeout: 10_000 });
  await expect(results).not.toContainText('a.ts:');
  await expect(query).toHaveValue('export const b');
});

test.describe('保存失败提示的按钮', () => {
  /**
   * 打开 src/a.ts 改一行,再把 src 目录移走并在原处放一个同名普通文件 → ⌘S 失败(父路径不是目录),等出现带按钮的提示。
   * 只移走目录不够:保存时父目录缺失会照 VSCode 重建(第 226 轮),不再失败。
   */
  async function failSave(window: Page, workspaceRoot: string): Promise<void> {
    await openWorkspaceFile(window, ['src', 'a.ts']);
    await typeAtEnd(window, '\n// rescued');
    await rename(path.join(workspaceRoot, 'src'), path.join(workspaceRoot, 'src-moved'));
    await writeFile(path.join(workspaceRoot, 'src'), '');
    await window.locator('.cm-content').first().click();
    await window.keyboard.press('ControlOrMeta+s');
    await expect(window.locator('.toast').getByRole('button', { name: RETRY_BUTTON })).toBeVisible({ timeout: 10_000 });
  }
  /** 恢复目录:移掉占位文件,重建空的 src。 */
  async function restoreSrcDir(workspaceRoot: string): Promise<void> {
    await rm(path.join(workspaceRoot, 'src'));
    await mkdir(path.join(workspaceRoot, 'src'));
  }

  test('「重试」:恢复目录后重试 → 保存到原路径', async ({ window, workspaceRoot }) => {
    await failSave(window, workspaceRoot);
    await restoreSrcDir(workspaceRoot);
    await window.locator('.toast').getByRole('button', { name: RETRY_BUTTON }).click();
    const a = path.join(workspaceRoot, 'src/a.ts');
    await expect.poll(() => (existsSync(a) ? readFile(a, 'utf8') : ''), { timeout: 10_000 }).toContain('// rescued');
    await expect(window.locator('.toast').getByRole('button', { name: RETRY_BUTTON })).toHaveCount(0);
  });

  test('「另存为…」:选新位置 → 写到那里,tab 换成新文件', async ({ electronApp, window, workspaceRoot }) => {
    const rescued = path.join(workspaceRoot, 'rescued.ts');
    await stubSaveDialog(electronApp, rescued);
    await failSave(window, workspaceRoot);
    await window.locator('.toast').getByRole('button', { name: SAVE_AS_BUTTON }).click();
    await expect.poll(() => (existsSync(rescued) ? readFile(rescued, 'utf8') : ''), { timeout: 10_000 }).toContain(
      '// rescued',
    );
    expect(await dialogDefaults(electronApp)).toEqual([path.join(workspaceRoot, 'src/a.ts')]);
    await expect(editorTab(window, /^rescued\.ts/)).toBeVisible();
  });

  // 提示描述的情况不再成立 → 提示关闭(VSCode TextFileSaveErrorHandler onDidSave / onDidRevert),不留点了没反应的按钮
  test('恢复目录后再 ⌘S 保存成功 → 提示消失', async ({ window, workspaceRoot }) => {
    await failSave(window, workspaceRoot);
    await restoreSrcDir(workspaceRoot);
    await window.locator('.cm-content').first().click();
    await window.keyboard.press('ControlOrMeta+s');
    const a = path.join(workspaceRoot, 'src/a.ts');
    await expect.poll(() => (existsSync(a) ? readFile(a, 'utf8') : ''), { timeout: 10_000 }).toContain('// rescued');
    await expect(window.locator('.toast').getByRole('button', { name: RETRY_BUTTON })).toHaveCount(0);
  });

  test('关闭 tab 选「不保存」→ 提示消失', async ({ window, workspaceRoot }) => {
    await failSave(window, workspaceRoot);
    await window.locator('.cm-content').first().click();
    await window.keyboard.press('ControlOrMeta+w');
    const modal = window.locator('.wm-modal-content');
    await expect(modal.getByText(EDITOR_SAVE_CHANGES_TITLE)).toBeVisible({ timeout: 5_000 });
    await modal.getByRole('button', { name: EDITOR_DONT_SAVE }).click();
    await expect(editorTab(window, /^a\.ts/)).toHaveCount(0);
    await expect(window.locator('.toast').getByRole('button', { name: SAVE_AS_BUTTON })).toHaveCount(0);
  });
});

test('Markdown 另存为:内容原样写入,编辑器模式不变', async ({ electronApp, window, workspaceRoot }) => {
  const copy = path.join(workspaceRoot, 'docs-copy.md');
  await stubSaveDialog(electronApp, copy);
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('main').getByText('Test Workspace').first()).toBeVisible({ timeout: 10_000 });
  const checkedMode = async () =>
    window.locator('main').getByRole('radio', { checked: true }).first().textContent();
  const before = await checkedMode();
  await window.keyboard.press('ControlOrMeta+Shift+S');
  await expect.poll(() => (existsSync(copy) ? readFile(copy, 'utf8') : null), { timeout: 10_000 }).toBe('# Test Workspace\n');
  await expect(editorTab(window, /^docs-copy\.md/)).toBeVisible();
  expect(await checkedMode()).toBe(before);
  await expect(editorModeButton(window, before ?? '')).toBeChecked();
});

test.describe('非 UTF-8 编码', () => {
  // UTF-16 LE 带 BOM、CRLF 行尾的文件(打开自动识别,见 editor-text-encoding)
  const LE_BYTES = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('第一行\r\nsecond\r\n', 'utf16le')]);
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
    workspaceRoot: async ({}, use) => {
      const root = mkdtempSync(path.join(tmpdir(), 'ui124a-enc-ws-'));
      mkdirSync(path.join(root, 'src'));
      writeFileSync(path.join(root, 'le.txt'), LE_BYTES);
      await use(root);
      rmSync(root, { recursive: true, force: true });
    },
  });

  test('UTF-16 LE(BOM + CRLF)另存为:新文件与原文件字节完全一致,新 tab 仍是 UTF-16 LE', async ({
    electronApp,
    window,
    workspaceRoot,
  }) => {
    const copy = path.join(workspaceRoot, 'le-copy.txt');
    await stubSaveDialog(electronApp, copy);
    await openWorkspaceFile(window, ['le.txt']);
    // 编辑器面板就绪(内容已显示)后再按键
    await expect(window.locator('.cm-content').first()).toContainText('第一行', { timeout: 10_000 });
    await window.keyboard.press('ControlOrMeta+Shift+S');
    await expect.poll(() => (existsSync(copy) ? [...(readFileSync(copy) as Buffer)] : null), { timeout: 10_000 }).toEqual([
      ...LE_BYTES,
    ]);
    await expect(editorTab(window, /^le-copy\.txt/)).toBeVisible();
    await expect(window.locator('footer [data-statusbar-encoding]')).toHaveText(/UTF-16 LE/);
    await expect(window.locator('footer [data-statusbar-eol]')).toHaveText(/CRLF/);
  });
});
