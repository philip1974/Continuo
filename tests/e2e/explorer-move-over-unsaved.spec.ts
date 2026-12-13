// 改名 / 移动到「已删除但未保存」tab 的路径:先确认,不出现两个同名 tab,取消则什么都不动(第一百零四轮审计 B 组)。
// BDD: src/__tests__/explorer-move-over-unsaved/
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_CLOSE_B_TS, EDITOR_UNSAVED_CHANGES_SELECTOR } from './helpers/editor';
import { EXPLORER_TRASH, confirmExplorerTrash, explorerTreeItem, expandTreeItem } from './helpers/explorer';

const DISCARD = /^(放弃更改并继续|Discard Changes and Continue|변경 내용 삭제 후 계속)$/;
const CANCEL = /^(取消|Cancel|취소)$/;
const DELETED = /(已删除|Deleted|삭제됨)/;
const UNDO = 'ControlOrMeta+z';

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

const rowOf = (w: Page, p: string) => w.locator(`[role=treeitem][title="${p}"]`);
const tabs = (w: Page) => w.locator('[role=tablist] [role=tab]');
const tabsNamed = (w: Page, name: RegExp) => tabs(w).filter({ hasText: name });

/** src/b.ts(或给定行)打开、输入不保存、移到废纸篓 → tab 保留、已删除、未保存。 */
async function makeDeletedDirtyTab(w: Page, file: string): Promise<void> {
  const row = rowOf(w, file);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.dblclick();
  await w.locator('.cm-content').first().click();
  await w.keyboard.press('ControlOrMeta+End');
  await w.keyboard.type(' // B-EDIT');
  await expect(w.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  await row.click({ button: 'right' });
  await w.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  await confirmExplorerTrash(w);
  await expect(tabsNamed(w, /^b\.ts/).first()).toContainText(DELETED, { timeout: 5_000 });
}

async function f2Rename(w: Page, file: string, to: string): Promise<void> {
  const row = rowOf(w, file);
  await row.click();
  await row.press('F2');
  const input = w.locator('[role=treeitem] input');
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.fill(to);
  await input.press('Enter');
}

/** 确认框:标题点名被丢弃修改的文件;按 choice 作答后关闭。 */
async function answerMoveUnsaved(w: Page, choice: 'discard' | 'cancel'): Promise<void> {
  const dialog = w.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('b.ts');
  await dialog.getByRole('button', { name: choice === 'discard' ? DISCARD : CANCEL }).click();
  await expect(dialog).toBeHidden();
}

test('审计 A:F2 把 a.ts 改名为已删除未保存的 b.ts → 先确认;确认后只剩一个 b.ts tab(内容是 a),保存写入 a 的内容', async ({
  window: w,
  workspaceRoot,
}) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  await expandTreeItem(w, /^src$/);
  await makeDeletedDirtyTab(w, b);
  await rowOf(w, a).click(); // 预览打开 a.ts
  await expect(tabsNamed(w, /^a\.ts/)).toHaveCount(1);

  await f2Rename(w, a, 'b.ts');
  await answerMoveUnsaved(w, 'discard');
  await expect.poll(() => exists(b)).toBe(true);
  expect(await exists(a)).toBe(false);

  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await expect(tabsNamed(w, /a\.ts/)).toHaveCount(0);
  await expect(tabsNamed(w, /b\.ts/)).not.toContainText(DELETED);
  await expect(w.locator('.cm-content').first()).toContainText('export const a = 1;');
  await w.locator('.cm-content').first().click();
  await w.keyboard.press('ControlOrMeta+s');
  await w.waitForTimeout(500);
  expect(await readFile(b, 'utf8')).toBe('export const a = 1;\n');
});

test('审计 A2:确认框里取消 → 不改名;b.ts 的未保存修改与 a.ts 都原样保留,关 b.ts 仍要确认', async ({
  window: w,
  workspaceRoot,
}) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  await expandTreeItem(w, /^src$/);
  await makeDeletedDirtyTab(w, b);
  await rowOf(w, a).click();

  await f2Rename(w, a, 'b.ts');
  await answerMoveUnsaved(w, 'cancel');
  await w.waitForTimeout(500);
  expect(await exists(a)).toBe(true);
  expect(await exists(b)).toBe(false);
  await expect(explorerTreeItem(w, /^a\.ts$/)).toBeVisible();
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await expect(tabsNamed(w, /a\.ts/)).toHaveCount(1);

  await tabsNamed(w, /b\.ts/).click();
  await expect(w.locator('.cm-content').first()).toContainText('B-EDIT');
  // 关闭未保存的 b.ts:仍弹「是否保存」确认
  await w.getByRole('button', { name: EDITOR_CLOSE_B_TS }).click();
  await expect(w.getByRole('dialog', { name: /b\.ts/ })).toBeVisible({ timeout: 5_000 });
});

test('审计 B:剪切粘贴到已删除未保存 tab 的位置 → 先确认;取消不移动,确认后移过去且只有一个 tab', async ({
  window: w,
  workspaceRoot,
}) => {
  const rootB = path.join(workspaceRoot, 'b.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  await writeFile(rootB, 'export const root = 0;\n');
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, rootB)).toBeVisible({ timeout: 10_000 });
  await makeDeletedDirtyTab(w, b);

  const src = rowOf(w, path.join(workspaceRoot, 'src'));
  await rowOf(w, rootB).click(); // 预览打开根下的 b.ts
  await rowOf(w, rootB).press('ControlOrMeta+x');
  await src.click();
  await src.press('ControlOrMeta+v');
  await answerMoveUnsaved(w, 'cancel');
  await w.waitForTimeout(500);
  expect(await exists(rootB)).toBe(true);
  expect(await exists(b)).toBe(false);
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(2); // 根下的 b.ts 与已删除的 src/b.ts,各一个

  await src.click();
  await src.press('ControlOrMeta+v');
  await answerMoveUnsaved(w, 'discard');
  await expect.poll(() => exists(b)).toBe(true);
  expect(await exists(rootB)).toBe(false);
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await expect(tabsNamed(w, /b\.ts/)).not.toContainText(DELETED);
  expect(await readFile(b, 'utf8')).toBe('export const root = 0;\n');
});

test('审计 B:资源管理器撤销移动到已删除未保存 tab 的位置 → 先确认;取消留在撤销栈,再撤销确认后只有一个 tab', async ({
  window: w,
  workspaceRoot,
}) => {
  const b = path.join(workspaceRoot, 'src/b.ts');
  const d = path.join(workspaceRoot, 'src/d.ts');
  await expandTreeItem(w, /^src$/);
  await rowOf(w, b).click(); // 预览打开原 b.ts
  await f2Rename(w, b, 'd.ts');
  await expect.poll(() => exists(d)).toBe(true);
  await rowOf(w, d).dblclick(); // 常驻:后面打开新的 b.ts 不会原位替换它
  await expect(tabsNamed(w, /d\.ts/)).toHaveCount(1);

  // 新的 b.ts:打开、改,再在外部删掉 → 已删除未保存(外部删除不进资源管理器撤销栈,栈顶仍是改名)
  await writeFile(b, 'export const newB = 3;\n');
  await expect(rowOf(w, b)).toBeVisible({ timeout: 10_000 });
  await rowOf(w, b).dblclick();
  await w.locator('.cm-content').first().click();
  await w.keyboard.press('ControlOrMeta+End');
  await w.keyboard.type(' // B-EDIT');
  await expect(w.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  await rm(b);
  await expect(tabsNamed(w, /^b\.ts/).first()).toContainText(DELETED, { timeout: 10_000 });

  const dRow = rowOf(w, d);
  await dRow.click();
  await dRow.press(UNDO);
  await answerMoveUnsaved(w, 'cancel');
  await w.waitForTimeout(500);
  expect(await exists(d)).toBe(true);
  expect(await exists(b)).toBe(false);
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);

  await dRow.click();
  await dRow.press(UNDO);
  await answerMoveUnsaved(w, 'discard');
  await expect.poll(() => exists(b)).toBe(true);
  expect(await exists(d)).toBe(false);
  expect(await readFile(b, 'utf8')).toBe('export const b = 2;\n');
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await expect(tabsNamed(w, /d\.ts/)).toHaveCount(0);
  await expect(tabsNamed(w, /b\.ts/)).not.toContainText(DELETED);
});

test('第一百零五轮 A:常驻的 a.ts 改名到已删除的预览 tab b.ts → 移入者仍常驻,再单击别的文件预览打开不把它替换掉', async ({
  window: w,
  workspaceRoot,
}) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  const readme = path.join(workspaceRoot, 'README.md');
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, a)).toBeVisible({ timeout: 10_000 });
  await rowOf(w, a).dblclick(); // 常驻
  await rowOf(w, b).click(); // 预览
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await rm(b); // 终端删除:tab 留着、标已删除、内容干净
  await expect(tabsNamed(w, /^b\.ts/).first()).toContainText(DELETED, { timeout: 10_000 });

  await f2Rename(w, a, 'b.ts'); // 被顶掉的 tab 干净 → 不确认
  await expect.poll(() => exists(b)).toBe(true);
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
  await expect(tabsNamed(w, /b\.ts/)).not.toContainText(DELETED);

  await rowOf(w, readme).click(); // 预览打开别的文件
  await expect(tabsNamed(w, /README\.md/)).toHaveCount(1);
  await expect(tabsNamed(w, /b\.ts/)).toHaveCount(1);
});

test('第一百零五轮 A:大小写不敏感的文件系统上,把 a.ts 改名为 z.ts、已删除未保存的 Z.ts 在 → 先确认,之后只有一个 tab', async ({
  window: w,
  workspaceRoot,
}) => {
  test.skip(process.platform === 'linux', 'Linux 文件系统大小写敏感:Z.ts 与 z.ts 是两个文件');
  const a = path.join(workspaceRoot, 'src/a.ts');
  const upper = path.join(workspaceRoot, 'src/Z.ts');
  await writeFile(upper, 'export const z = 26;\n');
  await expandTreeItem(w, /^src$/);
  const row = rowOf(w, upper);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.dblclick();
  await w.locator('.cm-content').first().click();
  await w.keyboard.press('ControlOrMeta+End');
  await w.keyboard.type(' // Z-EDIT');
  await expect(w.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  await rm(upper);
  await expect(tabsNamed(w, /^Z\.ts/).first()).toContainText(DELETED, { timeout: 10_000 });

  await f2Rename(w, a, 'z.ts');
  const dialog = w.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('Z.ts');
  await dialog.getByRole('button', { name: DISCARD }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => exists(path.join(workspaceRoot, 'src/z.ts'))).toBe(true);
  await expect(tabsNamed(w, /^z\.ts/i)).toHaveCount(1);
  await expect(tabsNamed(w, /^z\.ts/i)).not.toContainText(DELETED);
  await expect(w.locator('.cm-content').first()).toContainText('export const a = 1;');
});
