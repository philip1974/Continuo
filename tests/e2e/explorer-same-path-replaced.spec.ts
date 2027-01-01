// 资源管理器自身的操作让同一路径换成另一项(第 145 轮):照 VSCode MOVE(换成移入的节点),不残留原项的子项、不读已不是目录的路径。
// BDD: src/__tests__/explorer-batch-transfer/README.md「同一路径换成另一项」
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EXPLORER_RENAME } from './helpers/explorer';

const CUT = /^(剪切|Cut|잘라내기)$/;
const PASTE = /^(粘贴|Paste|붙여넣기)$/;
const REPLACE = /^(替换|Replace|바꾸기)$/;
const rowOf = (w: Page, p: string) => w.locator(`[role=treeitem][title="${p}"]`);

test('用文件替换已展开的同名文件夹 → 不读该路径、不报「不是目录」', async ({ window, workspaceRoot }) => {
  const d = path.join(workspaceRoot, 'd');
  await mkdir(path.join(d, 'x'), { recursive: true });
  await writeFile(path.join(d, 'x', 'inner.txt'), 'i\n');
  await writeFile(path.join(workspaceRoot, 'x'), 'file\n');
  const errors: string[] = [];
  window.on('console', (m) => {
    if (/FS_NOT_DIRECTORY|listDir failed/.test(m.text())) errors.push(m.text());
  });

  await rowOf(window, d).click();
  await rowOf(window, path.join(d, 'x')).click();
  await expect(rowOf(window, path.join(d, 'x', 'inner.txt'))).toBeVisible({ timeout: 10_000 });

  await rowOf(window, path.join(workspaceRoot, 'x')).click({ button: 'right' });
  await window.getByRole('menuitem', { name: CUT }).click();
  await rowOf(window, d).click({ button: 'right' });
  await window.getByRole('menuitem', { name: PASTE }).click();
  const dialog = window.getByRole('alertdialog');
  await dialog.getByRole('button', { name: REPLACE }).click();

  // 替换是先把目标移到废纸篓再移动:两步之间该路径短暂不存在 → 视为「还没好」继续轮询,不当失败
  await expect
    .poll(async () => stat(path.join(d, 'x')).then((st) => st.isFile(), () => false), { timeout: 10_000 })
    .toBe(true);
  await expect(rowOf(window, path.join(d, 'x', 'inner.txt'))).toHaveCount(0, { timeout: 10_000 });
  await expect(rowOf(window, path.join(d, 'x'))).not.toHaveAttribute('aria-expanded', /.*/);
  await window.waitForTimeout(500);
  await expect(window.locator('[role=tree] [role=alert]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('展开 A、C;把 A 改名 B,再把 C 改名 A → A 下是原 C 的内容', async ({ window, workspaceRoot }) => {
  const A = path.join(workspaceRoot, 'A');
  const C = path.join(workspaceRoot, 'C');
  await mkdir(A);
  await writeFile(path.join(A, 'a1.txt'), 'a\n');
  await mkdir(C);
  await writeFile(path.join(C, 'c1.txt'), 'c\n');
  await rowOf(window, A).click();
  await rowOf(window, C).click();
  await expect(rowOf(window, path.join(A, 'a1.txt'))).toBeVisible({ timeout: 10_000 });
  await expect(rowOf(window, path.join(C, 'c1.txt'))).toBeVisible();

  const rename = async (from: string, name: string) => {
    // 右键菜单改名(单击文件夹行会把它收起,F2 改名走的是同一个 onRename)
    await rowOf(window, from).click({ button: 'right' });
    await window.getByRole('menuitem', { name: EXPLORER_RENAME }).click();
    const input = window.locator('[role=treeitem] input');
    await expect(input).toBeFocused({ timeout: 5_000 });
    await input.fill(name);
    await input.press('Enter');
    await expect.poll(() => stat(path.join(workspaceRoot, name)).then(() => true, () => false), { timeout: 5_000 }).toBe(true);
  };
  await rename(A, 'B');
  await expect(rowOf(window, path.join(workspaceRoot, 'B', 'a1.txt'))).toBeVisible({ timeout: 10_000 });
  await rename(C, 'A');

  await expect(rowOf(window, path.join(A, 'c1.txt'))).toBeVisible({ timeout: 10_000 });
  await expect(rowOf(window, path.join(A, 'a1.txt'))).toHaveCount(0);
  // watcher 迟到也不会把旧子项带回来
  await window.waitForTimeout(500);
  await expect(rowOf(window, path.join(A, 'a1.txt'))).toHaveCount(0);
});
