// 资源管理器拖动移动 / 剪切粘贴遇同名:不再悄悄改名成「a copy.ts」,先问是否替换(第一百零六轮 B 组)。
// 替换 → 原目标进废纸篓(E2E 下是 <userData>/e2e-trash)、按原名移入;取消 → 什么都不动。
// BDD: src/__tests__/explorer-batch-transfer/(规则 1a)、src/__tests__/explorer-confirm-drag-and-drop/(规则 10)
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { expandTreeItem } from './helpers/explorer';

const MOVE = /^(移动|Move|이동)$/;
const REPLACE = /^(替换|Replace|바꾸기)$/;
const CANCEL = /^(取消|Cancel|취소)$/;
const SKIP = /^(跳过同名文件|Skip Existing|기존 파일 건너뛰기)$/;
const FILE_OP_PROGRESS = ['正在执行文件操作…', 'File operation in progress…', '파일 작업 진행 중…']
  .map((name) => `[role="progressbar"][aria-label="${name}"]`)
  .join(', ');
const ROOT_CONTENT = 'export const rootA = 0;\n';
const SRC_CONTENT = 'export const a = 1;\n';

const rowOf = (w: Page, p: string) => w.locator(`[role=treeitem][title="${p}"]`);
const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

/** 拖动移动确认框(非破坏性 dialog):写的是「将 a.ts 移到 src」,点「移动」。 */
async function confirmMove(w: Page): Promise<void> {
  const dialog = w.getByRole('dialog');
  await expect(dialog).toContainText(/[“「]a\.ts[”」].*[“「]src[”」]/, { timeout: 5_000 });
  await dialog.getByRole('button', { name: MOVE }).click();
  await expect(dialog).toHaveCount(0);
}

/** 替换确认框:点名 a.ts、无「跳过」;按 choice 作答后关闭。 */
async function answerOverwrite(w: Page, choice: 'replace' | 'cancel'): Promise<void> {
  const dialog = w.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('a.ts');
  await expect(dialog.getByRole('button', { name: SKIP })).toHaveCount(0);
  await dialog.getByRole('button', { name: choice === 'replace' ? REPLACE : CANCEL }).click();
  await expect(dialog).toBeHidden();
}

async function setup(w: Page, workspaceRoot: string) {
  const rootA = path.join(workspaceRoot, 'a.ts');
  const srcDir = path.join(workspaceRoot, 'src');
  const srcA = path.join(srcDir, 'a.ts');
  await writeFile(rootA, ROOT_CONTENT);
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, rootA)).toBeVisible({ timeout: 10_000 });
  await expect(rowOf(w, srcA)).toBeVisible();
  return { rootA, srcDir, srcA, copyA: path.join(srcDir, 'a copy.ts') };
}

async function expectReplaced(userDataDir: string, f: Awaited<ReturnType<typeof setup>>): Promise<void> {
  await expect.poll(() => exists(f.rootA), { timeout: 10_000 }).toBe(false);
  expect(await readFile(f.srcA, 'utf8')).toBe(ROOT_CONTENT);
  expect(await exists(f.copyA)).toBe(false);
  // 被替换的原 src/a.ts 进了废纸篓,没有被永久删除
  const trashDir = path.join(userDataDir, 'e2e-trash');
  const trashed = (await readdir(trashDir)).filter((n) => n.endsWith('-a.ts'));
  expect(trashed).toHaveLength(1);
  expect(await readFile(path.join(trashDir, trashed[0]!), 'utf8')).toBe(SRC_CONTENT);
}

test('拖动根下 a.ts 到有同名 a.ts 的 src → 「移动」后问是否替换;取消不动,替换后按原名移入、原文件进废纸篓,撤销移回', async ({
  window: w,
  workspaceRoot,
  userDataDir,
}) => {
  const f = await setup(w, workspaceRoot);
  const srcRow = rowOf(w, f.srcDir);

  await rowOf(w, f.rootA).dragTo(srcRow);
  await confirmMove(w);
  await answerOverwrite(w, 'cancel');
  await w.waitForTimeout(500);
  expect(await readFile(f.rootA, 'utf8')).toBe(ROOT_CONTENT);
  expect(await readFile(f.srcA, 'utf8')).toBe(SRC_CONTENT);
  expect(await exists(f.copyA)).toBe(false);

  await rowOf(w, f.rootA).dragTo(srcRow);
  await confirmMove(w);
  await answerOverwrite(w, 'replace');
  await expectReplaced(userDataDir, f);
  await expect(rowOf(w, f.srcA)).toBeVisible();
  await expect(rowOf(w, f.copyA)).toHaveCount(0);

  // 撤销:移入项移回原处(被替换的原项留在废纸篓,同 VSCode 撤销只做反向移动)
  await rowOf(w, f.srcA).click();
  await rowOf(w, f.srcA).press('ControlOrMeta+z');
  await expect.poll(() => exists(f.rootA), { timeout: 10_000 }).toBe(true);
  expect(await readFile(f.rootA, 'utf8')).toBe(ROOT_CONTENT);
  expect(await exists(f.srcA)).toBe(false);
});

test('剪切根下 a.ts 粘贴到有同名 a.ts 的 src → 问是否替换;取消不动(仍可再粘贴),替换后按原名移入、原文件进废纸篓', async ({
  window: w,
  workspaceRoot,
  userDataDir,
}) => {
  const f = await setup(w, workspaceRoot);
  const srcRow = rowOf(w, f.srcDir);
  // 被替换的 src/a.ts 开着(干净):替换后同一个 tab 显示移入的内容,不标「已删除」
  await rowOf(w, f.srcA).dblclick();
  await expect(w.locator('.cm-content').first()).toContainText('export const a = 1;');

  await rowOf(w, f.rootA).click();
  await rowOf(w, f.rootA).press('ControlOrMeta+x');
  await srcRow.click();
  await srcRow.press('ControlOrMeta+v');
  await answerOverwrite(w, 'cancel');
  await w.waitForTimeout(500);
  expect(await readFile(f.rootA, 'utf8')).toBe(ROOT_CONTENT);
  expect(await readFile(f.srcA, 'utf8')).toBe(SRC_CONTENT);
  expect(await exists(f.copyA)).toBe(false);

  await srcRow.click();
  await srcRow.press('ControlOrMeta+v');
  // 第 192 轮:确认框打开期间不算文件操作进行中(VSCode 确认后才 withProgress),等过 500ms 的进度延迟也不出现进度条
  await expect(w.getByRole('alertdialog')).toBeVisible({ timeout: 5_000 });
  await w.waitForTimeout(1_500);
  // 按 CSS 找(模态打开时框外内容被 aria-hidden,按 role 查不到,不能据此断言没有)
  await expect(w.locator(FILE_OP_PROGRESS)).toHaveCount(0);
  await answerOverwrite(w, 'replace');
  await expectReplaced(userDataDir, f);
  await expect(rowOf(w, f.srcA)).toBeVisible();
  const aTabs = w.locator('[role=tablist] [role=tab]').filter({ hasText: /^a\.ts/ });
  await expect(aTabs).toHaveCount(1);
  await aTabs.click();
  await expect(w.locator('.cm-content').first()).toContainText('export const rootA = 0;', { timeout: 10_000 });
  await expect(aTabs).not.toContainText(/(已删除|Deleted|삭제됨)/);
});

test('剪切文件夹 lib 粘贴到已有展开的同名 src/lib → 替换后 src/lib 下是移入的内容(树不残留原子项),原文件夹进废纸篓', async ({
  window: w,
  workspaceRoot,
  userDataDir,
}) => {
  const lib = path.join(workspaceRoot, 'lib');
  const srcDir = path.join(workspaceRoot, 'src');
  const srcLib = path.join(srcDir, 'lib');
  await mkdir(lib);
  await writeFile(path.join(lib, 'new.ts'), 'new\n');
  await mkdir(srcLib);
  await writeFile(path.join(srcLib, 'old.ts'), 'old\n');
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, srcLib)).toBeVisible({ timeout: 10_000 });
  await rowOf(w, srcLib).click(); // 展开 src/lib
  await expect(rowOf(w, path.join(srcLib, 'old.ts'))).toBeVisible();

  await rowOf(w, lib).click();
  await rowOf(w, lib).press('ControlOrMeta+x');
  const srcRow = rowOf(w, srcDir);
  await srcRow.click();
  await srcRow.press('ControlOrMeta+v');
  const dialog = w.getByRole('alertdialog');
  await expect(dialog).toContainText('lib', { timeout: 5_000 });
  await dialog.getByRole('button', { name: REPLACE }).click();

  await expect.poll(() => exists(lib), { timeout: 10_000 }).toBe(false);
  expect(await readFile(path.join(srcLib, 'new.ts'), 'utf8')).toBe('new\n');
  expect(await exists(path.join(srcLib, 'old.ts'))).toBe(false);
  expect(await exists(path.join(srcDir, 'lib copy'))).toBe(false);
  const trashed = (await readdir(path.join(userDataDir, 'e2e-trash'))).filter((n) => n.endsWith('-lib'));
  expect(trashed).toHaveLength(1);
  // 单击文件夹行会切换展开:粘贴前点 src 把它收起了,先展开回来
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, srcLib)).toBeVisible({ timeout: 10_000 });
  if ((await rowOf(w, srcLib).getAttribute('aria-expanded')) !== 'true') await rowOf(w, srcLib).click();
  await expect(rowOf(w, path.join(srcLib, 'new.ts'))).toBeVisible({ timeout: 10_000 });
  await expect(rowOf(w, path.join(srcLib, 'old.ts'))).toHaveCount(0);
});
