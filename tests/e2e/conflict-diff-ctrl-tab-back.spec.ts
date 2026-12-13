// 冲突比较差异 tab 挡在编辑器组前面时 ⌃Tab / 后退(⌃-)第一步露出冲突文件(VSCode 差异编辑器是组内编辑器、进导航栈;第 267 轮
// B 组:此前跳过冲突文件落到更早的 b.ts,组里只有 a.ts 时无反应)。单元规范见 src/__tests__/editor-recent-cycle/、
// src/__tests__/editor-navigation-history/。
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, TERMINAL_PANEL_TAB, editorTab, openWorkspaceFile } from './helpers/editor';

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

// 第 268 轮:焦点在同 dock 组的终端里(终端挡在差异 tab 前)同样先露出冲突文件;此前落到 b.ts,组里只有 a.ts 时无反应
for (const withB of [true, false]) {
  test(`差异 tab 后新建终端(获焦)再按 ⌃Tab:露出冲突文件 a.ts${withB ? '(组里还有 b.ts)' : '(组里只有它)'}`, async ({
    window,
    workspaceRoot,
  }) => {
    await compareATs(window, workspaceRoot, withB);
    await window.keyboard.press('Control+Backquote');
    await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
    await expect(window.locator('.xterm-helper-textarea')).toBeFocused({ timeout: 15_000 });
    await expect(diffPanel(window)).toBeHidden(); // 终端与差异 tab 在同一 dock 组
    await window.keyboard.press('Control+Tab');
    await expectEditorShown(window, 'a.ts');
  });
}

// 第 268 轮:点差异 tab 激活其来源组(VSCode 点差异编辑器激活它所在的组);此前 ⌃Tab / 后退作用于另一个可见组
for (const [label, key] of [
  ['⌃Tab', 'Control+Tab'],
  ['后退', BACK],
] as const) {
  test(`两个编辑器组,差异 tab 挡住组 2:点组 1 再点差异 tab,按${label} 露出组 2 的 a.ts,组 1 不变`, async ({ window, workspaceRoot }) => {
    const groupTabs = (n: number) =>
      window.getByRole('tablist', { name: new RegExp(`(编辑器组 ${n}|Editor Group ${n}|편집기 그룹 ${n})$`) });
    const groupRoot = (n: number) => window.locator('[data-editor-panel-root]').filter({ has: groupTabs(n) });
    await openWorkspaceFile(window, ['src', 'b.ts']);
    await openWorkspaceFile(window, ['a.ts']);
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(groupTabs(2)).toBeVisible({ timeout: 5_000 });
    await groupRoot(2).locator('.cm-content').click();
    await window.keyboard.press('ControlOrMeta+End');
    await window.keyboard.type('// mine\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible({ timeout: 5_000 });
    await writeFile(path.join(workspaceRoot, 'src/a.ts'), 'export const theirs = 1;\n');
    await window.keyboard.press('ControlOrMeta+s');
    const dialog = window.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole('button', { name: COMPARE }).click();
    await expect(diffPanel(window)).toBeVisible({ timeout: 10_000 });
    await expect(groupTabs(2)).toBeHidden();
    await groupRoot(1).locator('.cm-content').click();
    // 组 1 里 b.ts → a.ts 走一遍:导航栈顶是组 1 的 b.ts → a.ts(不按组 2 后退会落到组 1 的 b.ts)
    for (const name of [/b\.ts/, /a\.ts/]) {
      await groupTabs(1).getByRole('tab', { name }).click();
      await expect(groupTabs(1).getByRole('tab', { selected: true })).toHaveAttribute('title', name);
    }
    await diffDockTab(window).click();
    await mineSide(window).click();
    await window.keyboard.press(key);
    await expect(diffPanel(window)).toBeHidden();
    await expect(groupTabs(2).getByRole('tab', { selected: true })).toHaveAttribute('title', /a\.ts/);
    await expect(groupRoot(2).locator('.cm-content')).toBeFocused();
    await expect(groupTabs(1).getByRole('tab', { selected: true })).toHaveAttribute('title', /a\.ts/);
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
