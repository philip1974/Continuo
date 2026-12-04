// 冲突比较差异 tab 挡在编辑器组前面时 ⌃Tab / 后退(⌃-)第一步露出冲突文件(VSCode 差异编辑器是组内编辑器、进导航栈;第 267 轮
// B 组:此前跳过冲突文件落到更早的 b.ts,组里只有 a.ts 时无反应)。单元规范见 src/__tests__/editor-recent-cycle/、
// src/__tests__/editor-navigation-history/。
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, editorTab, openWorkspaceFile } from './helpers/editor';

const isMac = process.platform === 'darwin';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const COMPARE = /^(比较|Compare|비교)$/;
const diffPanel = (window: Page) => window.locator('[data-conflict-diff-panel]');
const mineSide = (window: Page) => diffPanel(window).locator('.cm-merge-b .cm-content');
const diffDockTab = (window: Page) => window.locator('.dv-tab', { hasText: '↔' }).first();
const editorContent = (window: Page) => window.locator('[data-editor-panel-root] .cm-content').first();

/** (可选先开 b.ts)开 a.ts 改脏 → 外部改盘 → ⌘S →「比较」→ 焦点在差异右侧。 */
async function compareATs(window: Page, workspaceRoot: string, withB: boolean): Promise<void> {
  if (withB) await openWorkspaceFile(window, ['src', 'b.ts']);
  await openWorkspaceFile(window, withB ? ['a.ts'] : ['src', 'a.ts']);
  const cm = editorContent(window);
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// mine\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });
  await writeFile(path.join(workspaceRoot, 'src/a.ts'), 'export const theirs = 1;\n');
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: COMPARE }).click();
  await expect(diffPanel(window)).toBeVisible({ timeout: 10_000 });
  await mineSide(window).click();
}

/** 编辑器组露出、活动 tab = name、焦点在编辑区。 */
async function expectEditorShown(window: Page, name: string): Promise<void> {
  await expect(diffPanel(window)).toBeHidden();
  await expect(editorTab(window, name)).toHaveAttribute('aria-selected', 'true');
  await expect(editorContent(window)).toBeFocused();
}

for (const [label, keys] of [
  ['⌃Tab', ['Control+Tab', 'Control+Tab']],
  ['后退', [BACK, BACK]],
] as const) {
  test(`差异 tab 上按${label}:先回到冲突文件 a.ts,再按到更早的 b.ts`, async ({ window, workspaceRoot }) => {
    await compareATs(window, workspaceRoot, true);
    await window.keyboard.press(keys[0]);
    await expectEditorShown(window, 'a.ts');
    await window.keyboard.press(keys[1]);
    await expect(editorTab(window, 'b.ts')).toHaveAttribute('aria-selected', 'true');
  });
}

test('组里只有冲突文件 a.ts:差异 tab 上 ⌃Tab、后退都露出 a.ts', async ({ window, workspaceRoot }) => {
  await compareATs(window, workspaceRoot, false);
  await window.keyboard.press('Control+Tab');
  await expectEditorShown(window, 'a.ts');
  await diffDockTab(window).click();
  await mineSide(window).click();
  await window.keyboard.press(BACK);
  await expectEditorShown(window, 'a.ts');
});
