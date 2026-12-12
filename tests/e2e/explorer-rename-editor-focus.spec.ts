// 第 341 轮 B 组:在资源管理器改名正在编辑的文件,不按回车直接 ⌘1 / 点编辑器正文 / ⌘B → 焦点留在编辑器(VSCode handleMovedFile
// preserveFocus),键入进编辑器;此前编辑器随 tab 换 id 重挂载、焦点被拉回树里的新行(⌘B 时落 body)。回车提交仍聚焦树里的新行。
// BDD: src/__tests__/explorer-rename-editor-focus/、src/__tests__/explorer-tree/(行内重命名)
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);

/** 打开 src/a.ts(afterOpen:改名前在编辑器里做的事),在树里 F2 改名并键入 zz(不提交)。 */
async function startRenamingOpenFile(window: Page, workspaceRoot: string, afterOpen?: () => Promise<void>): Promise<void> {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click();
  const a = rowOf(window, path.join(workspaceRoot, 'src/a.ts'));
  await expect(a).toBeVisible();
  await a.dblclick();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await afterOpen?.();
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

// 第 342 轮 A1:改名时点进编辑器的查找框 → 焦点留在查找框(VSCode 控件复用),此前被交还到编辑器正文,查找框里打的字写进了文件。
test('查找框开着,改名框里输入后点查找框 → 焦点留在查找框,键入进查找框不进文件', async ({ window, workspaceRoot }) => {
  const cm = window.locator('.cm-content');
  const find = window.locator('.cm-search [name="search"]');
  await startRenamingOpenFile(window, workspaceRoot, async () => {
    await cm.click();
    await window.keyboard.press('ControlOrMeta+f');
    await expect(find).toBeActiveElement({ timeout: 5_000 });
  });
  await find.click();
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  await expect(rowOf(window, path.join(workspaceRoot, 'src/zz.ts'))).toBeVisible({ timeout: 5_000 });
  await window.waitForTimeout(800);
  await expect(find).toBeActiveElement();
  await window.keyboard.type('Q');
  await expect(find).toHaveValue(/Q$/);
  await expect(cm).not.toContainText('Q');
});

// 第 342 轮 A1:改名时点树里另一行 → 改名完成后树的焦点项仍是被点的行(与 DOM 焦点一致),↑ 从它往上走;此前焦点项被设成改名后的
// 新项,↑ 从新项往上走到了 b.ts。
test('改名框里输入后点树里另一行 → ↑ 从被点的行往上走', async ({ window, workspaceRoot }) => {
  await startRenamingOpenFile(window, workspaceRoot);
  const readme = rowOf(window, path.join(workspaceRoot, 'README.md'));
  await readme.click();
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  const zz = rowOf(window, path.join(workspaceRoot, 'src/zz.ts'));
  await expect(zz).toBeVisible({ timeout: 5_000 });
  await window.waitForTimeout(800);
  await expect(readme).toBeActiveElement();
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('ArrowUp');
  await expect(zz).toBeActiveElement({ timeout: 5_000 });
});

// 第 342 轮 A1:同一文件在 popout 子窗也开着(子窗失焦后其焦点元素仍停在编辑器上)→ 在主窗改名后点主窗编辑器正文,焦点仍在主窗
// 编辑器;此前子窗组的交还请求盖掉主窗组的,主窗焦点落 body。
test('popout 子窗也开着该文件,主窗改名后点编辑器正文 → 主窗焦点留在编辑器', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  let child: Page | undefined;
  await startRenamingOpenFile(window, workspaceRoot, async () => {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.splitEditor'))).toBe(true);
    await expect(window.locator('.wm-tab-nav')).toHaveCount(2, { timeout: 10_000 });
    const before = electronApp.windows().length;
    await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
    await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(before + 1);
    child = electronApp.windows().find((w) => w !== window)!;
    const childCm = child.locator('.cm-content');
    await expect(childCm).toContainText('export const a', { timeout: 10_000 });
    await childCm.click();
    await expect(childCm).toBeActiveElement();
  });
  const cm = window.locator('.cm-content');
  await cm.click();
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/zz.ts'));
  }).toPass({ timeout: 5_000 });
  await expect(child!.locator('.wm-tab-nav [role="tab"][aria-selected="true"]')).toContainText('zz.ts', { timeout: 5_000 });
  await expect(cm).toBeActiveElement({ timeout: 5_000 });
  await window.waitForTimeout(800);
  await expect(cm).toBeActiveElement();
  await window.keyboard.type('Q');
  await expect(cm).toContainText('Q');
});
