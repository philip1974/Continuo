// 第 341 轮 B 组:在资源管理器改名正在编辑的文件,不按回车直接 ⌘1 / 点编辑器正文 / ⌘B → 焦点留在编辑器(VSCode handleMovedFile
// preserveFocus),键入进编辑器;此前编辑器随 tab 换 id 重挂载、焦点被拉回树里的新行(⌘B 时落 body)。回车提交仍聚焦树里的新行。
// BDD: src/__tests__/explorer-rename-editor-focus/、src/__tests__/explorer-tree/(行内重命名)
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);

/** 打开 src/a.ts,在树里 F2 改名并键入 zz(不提交)。 */
async function startRenamingOpenFile(window: Page, workspaceRoot: string): Promise<void> {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click();
  const a = rowOf(window, path.join(workspaceRoot, 'src/a.ts'));
  await expect(a).toBeVisible();
  await a.dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await a.click();
  await expect(a).toBeActiveElement();
  await a.press('F2');
  const input = window.locator('[role=treeitem] input');
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await window.keyboard.type('zz');
  await expect(input).toHaveValue('zz.ts');
}

async function expectRenamedAndTypingGoesToEditor(window: Page, workspaceRoot: string): Promise<void> {
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  const zz = rowOf(window, path.join(workspaceRoot, 'src/zz.ts'));
  await expect(zz).toHaveAttribute('aria-selected', 'true', { timeout: 5_000 });
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 5_000 });
  // 重挂载后的定时器 / 树的焦点轮询(500ms)过后仍在编辑器
  await window.waitForTimeout(800);
  await expect(cm).toBeActiveElement();
  await expect(zz).not.toBeActiveElement();
  await window.keyboard.type('Q');
  await expect(cm).toContainText('Q');
}

test('改名框里输入后按 ⌘1 → 焦点留在编辑器,键入进编辑器', async ({ window, workspaceRoot }) => {
  await startRenamingOpenFile(window, workspaceRoot);
  await window.keyboard.press('ControlOrMeta+1');
  await expectRenamedAndTypingGoesToEditor(window, workspaceRoot);
});

test('改名框里输入后点编辑器正文 → 焦点留在编辑器,键入进编辑器', async ({ window, workspaceRoot }) => {
  await startRenamingOpenFile(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await expectRenamedAndTypingGoesToEditor(window, workspaceRoot);
});

test('改名框里输入后按 ⌘B 隐藏侧栏 → 焦点进编辑器(不落 body),键入进编辑器', async ({ window, workspaceRoot }) => {
  await startRenamingOpenFile(window, workspaceRoot);
  await window.keyboard.press('ControlOrMeta+b');
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeHidden();
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 5_000 });
  await window.waitForTimeout(800);
  await expect(cm).toBeActiveElement();
  await window.keyboard.type('Q');
  await expect(cm).toContainText('Q');
});

test('改名框里按回车提交(文件开着)→ 焦点在树里改名后的新行', async ({ window, workspaceRoot }) => {
  await startRenamingOpenFile(window, workspaceRoot);
  await window.keyboard.press('Enter');
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  const zz = rowOf(window, path.join(workspaceRoot, 'src/zz.ts'));
  await expect(zz).toBeActiveElement({ timeout: 5_000 });
  await window.waitForTimeout(800);
  await expect(zz).toBeActiveElement();
  await expect(window.locator('.cm-content')).not.toBeActiveElement();
});
