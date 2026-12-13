// 删除有未保存修改的 .md(Explorer 删除 / 外部删除):tab 保留并显示「(已删除)」+ 删除线,自动保存延迟过后文件也不被写回;
// 手动保存(⌘S)按路径重建文件,所在目录也被删时先重建目录(VSCode 同款)。单元规范见 src/__tests__/editor-orphaned-tab/。
import { mkdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EXPLORER_TRASH, confirmExplorerTrash, expandTreeItem, openTreeItem } from './helpers/explorer';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, editorTab } from './helpers/editor';

const DELETED = /[(（](Deleted|已删除|삭제됨)[)）]/;
const UNSAVED_WARNING = /(unsaved changes|未保存的更改|저장되지 않은 변경 내용)/;
const DELETE_PERMANENTLY = /^(永久删除|Delete Permanently|영구적으로 삭제)$/;

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

async function openReadmeAndEdit(window: import('@playwright/test').Page): Promise<void> {
  await waitForTestHooks(window);
  // 自动保存用默认延迟(2s):编辑后立即删除,删除落在延迟窗口内 —— 修复前到点会把文件写回。
  await window.locator('[role=treeitem]').filter({ hasText: /^README\.md$/ }).first().click();
  await expect(window.locator('header').first()).toContainText('README.md', { timeout: 10_000 });
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setEditorContent(t.getEditorActiveTabId() as string, '# unsaved edit\n');
  });
}

test('Explorer 删除编辑过的 .md:确认框有未保存警告;tab 显示已删除,2 秒后文件不被写回;⌘S 重建', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'README.md');
  await openReadmeAndEdit(window);
  await window
    .locator('[role=treeitem]')
    .filter({ hasText: /^README\.md$/ })
    .first()
    .click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  await expect(window.getByRole('alertdialog')).toContainText(UNSAVED_WARNING);
  await confirmExplorerTrash(window);

  const tab = editorTab(window, /README\.md/);
  await expect(tab).toContainText(DELETED, { timeout: 5_000 });
  await expect(tab.locator('.line-through')).toHaveText('README.md');
  await expect(async () => expect(await exists(file)).toBe(false)).toPass({ timeout: 5_000 });
  await window.waitForTimeout(3_000); // > 自动保存延迟
  expect(await exists(file)).toBe(false);

  await window.keyboard.press('ControlOrMeta+s');
  await expect(async () => expect(await exists(file)).toBe(true)).toPass({ timeout: 5_000 });
  await expect(tab).not.toContainText(DELETED);
});

test('Explorer 删除编辑过的 .md:确认框停留超过自动保存延迟再确认 → tab 仍保留并显示已删除,文件不被写回', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'README.md');
  await openReadmeAndEdit(window);
  await window
    .locator('[role=treeitem]')
    .filter({ hasText: /^README\.md$/ })
    .first()
    .click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  await expect(window.getByRole('alertdialog')).toContainText(UNSAVED_WARNING);
  // 确认框开着时自动保存暂停:修复前到点把修改写盘,删除后 tab 已不脏被直接关掉。
  await window.waitForTimeout(3_000); // > 自动保存延迟(2s)
  await confirmExplorerTrash(window);

  const tab = editorTab(window, /README\.md/);
  await expect(tab).toContainText(DELETED, { timeout: 5_000 });
  await expect(tab.locator('.line-through')).toHaveText('README.md');
  await expect(async () => expect(await exists(file)).toBe(false)).toPass({ timeout: 5_000 });
  await window.waitForTimeout(3_000);
  expect(await exists(file)).toBe(false);
  await expect(tab).toContainText(DELETED);
});

// 第 143 轮:移到废纸篓失败转「改为永久删除」时,此前在途暂停先释放、永久删除框开着不暂停 → 自动保存把修改写盘、● 消失,
// 确认后文件连同已不脏的 tab 一起没了。E2E 模式的废纸篓是 <userData>/e2e-trash,建成普通文件即让移到废纸篓失败。
test('Explorer 删除编辑过的 .md 但移到废纸篓失败:永久删除框有未保存警告、停留期间不写盘;确认后 tab 保留并显示已删除', async ({
  window,
  workspaceRoot,
  userDataDir,
}) => {
  const file = path.join(workspaceRoot, 'README.md');
  const before = await readFile(file, 'utf8');
  await writeFile(path.join(userDataDir, 'e2e-trash'), 'not a directory');
  await openReadmeAndEdit(window);
  await window
    .locator('[role=treeitem]')
    .filter({ hasText: /^README\.md$/ })
    .first()
    .click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  const first = window.getByRole('alertdialog');
  await expect(first).toContainText(UNSAVED_WARNING);
  await first.getByRole('button', { name: EXPLORER_TRASH }).click();

  const permanent = window.getByRole('alertdialog').filter({ has: window.getByRole('button', { name: DELETE_PERMANENTLY }) });
  await expect(permanent).toBeVisible({ timeout: 5_000 });
  await expect(permanent).toContainText(UNSAVED_WARNING);
  await window.waitForTimeout(3_000); // > 自动保存延迟(2s)
  expect(await readFile(file, 'utf8')).toBe(before);
  await permanent.getByRole('button', { name: DELETE_PERMANENTLY }).click();

  const tab = editorTab(window, /README\.md/);
  await expect(async () => expect(await exists(file)).toBe(false)).toPass({ timeout: 5_000 });
  await expect(tab).toContainText(DELETED, { timeout: 5_000 });
  await window.waitForTimeout(3_000);
  expect(await exists(file)).toBe(false);
  await expect(tab).toContainText(DELETED);
});

test('外部删除编辑过的 .md:tab 显示已删除,2 秒后文件不被写回', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'README.md');
  await openReadmeAndEdit(window);
  await unlink(file);
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setEditorContent(t.getEditorActiveTabId() as string, '# still editing\n');
  });
  const tab = editorTab(window, /README\.md/);
  await expect(tab).toContainText(DELETED, { timeout: 10_000 });
  await window.waitForTimeout(3_000); // > 自动保存延迟
  expect(await exists(file)).toBe(false);
});

// 第 226 轮:所在目录被外部删除后 ⌘S 此前报「找不到文件」;VSCode fileService.writeFile 先 mkdirp(dirname) 再写。
test('外部 rm -rf 已打开文件所在目录:⌘S 重建目录与文件,tab 不再脏、不再显示已删除', async ({ window, workspaceRoot }) => {
  const dir = path.join(workspaceRoot, 'gone');
  const file = path.join(dir, 'g.ts');
  await waitForTestHooks(window);
  await mkdir(dir);
  await writeFile(file, 'export const g = 1;\n');
  await expandTreeItem(window, /^gone$/);
  await openTreeItem(window, /^g\.ts$/);
  const tab = editorTab(window, /g\.ts/);
  await expect(tab).toBeVisible({ timeout: 10_000 });
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setEditorContent(t.getEditorActiveTabId() as string, 'export const g = 2;\n');
  });
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });
  await rm(dir, { recursive: true });
  await expect(tab).toContainText(DELETED, { timeout: 10_000 });

  await window.keyboard.press('ControlOrMeta+s');
  await expect(async () => expect(await readFile(file, 'utf8')).toBe('export const g = 2;\n')).toPass({ timeout: 5_000 });
  await expect(tab).not.toContainText(DELETED);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);
});

test('外部删除紧贴自动保存到点前:自动保存不把文件写回,tab 显示已删除', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'README.md');
  await waitForTestHooks(window);
  // 最短自动保存延迟(500ms):删除后自动保存先于外部同步的删除确认(防抖 + stat + 500ms 复查)到点 ——
  // 修复前自动保存读盘不存在当作可重建,把文件悄悄写回。
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('autoSave.delayMs', 500));
  await openReadmeAndEdit(window);
  await window.waitForTimeout(250);
  await unlink(file);
  const tab = editorTab(window, /README\.md/);
  await expect(tab).toContainText(DELETED, { timeout: 10_000 });
  await window.waitForTimeout(2_000); // > 自动保存延迟 + 删除确认
  expect(await exists(file)).toBe(false);
  await expect(tab).toContainText(DELETED);
});
