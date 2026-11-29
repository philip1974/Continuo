// 第八十七轮审计 B(急躁用户):
//  - 60ms 间隔连按 4 次 ⌘W 关 4 个空闲终端(BDD:src/__tests__/workbench-editor-commands 第 9 条):此前关闭动画 / 关闭守卫期间
//    被关的终端仍是活动面板,后续按键被吞,只关掉 1 个。
//  - 慢盘上 ⌘S 后马上 ⌘W(BDD:src/__tests__/editor-close-while-saving):此前按保存前的脏标记弹出过时的「是否保存」。
//    主进程写盘处理用测试钩子延迟,模拟慢盘(只在本测试进程内生效,不改产品代码)。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { editorTab, openWorkspaceFile, TERMINAL_PANEL_TAB } from './helpers/editor';

const terminalTabs = (window: Page) => window.getByRole('tab', { name: TERMINAL_PANEL_TAB });

test('60ms 间隔连按 4 次 ⌘W → 关掉 4 个空闲终端(每按一次关一个)', async ({ window }) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  for (let i = 0; i < 5; i += 1) {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    await expect(terminalTabs(window)).toHaveCount(i + 1, { timeout: 15_000 });
  }
  // 等 shell 就绪(提示符出现),各终端都只有 shell、没有运行中的程序
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');
  await window.waitForTimeout(1500);
  for (let i = 0; i < 4; i += 1) {
    await window.keyboard.press('ControlOrMeta+w');
    await window.waitForTimeout(60);
  }
  await expect(terminalTabs(window)).toHaveCount(1, { timeout: 5_000 });
  await window.waitForTimeout(1000);
  await expect(terminalTabs(window)).toHaveCount(1);
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
});

test('慢盘上 ⌘S 后马上 ⌘W → 不弹「是否保存」,写完后 tab 关闭、内容已落盘', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  const wrapped = await electronApp.evaluate(({ ipcMain }) => {
    const table = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const orig = table?.get('fs:write-file');
    if (table === undefined || orig === undefined) return false;
    table.set('fs:write-file', async (...args: unknown[]) => {
      await new Promise((r) => setTimeout(r, 800));
      return orig(...args);
    });
    return true;
  });
  expect(wrapped).toBe(true);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// slow');
  await window.keyboard.press('ControlOrMeta+s');
  await window.waitForTimeout(100);
  await window.keyboard.press('ControlOrMeta+w');
  const dialog = window.locator('[role=dialog], [role=alertdialog]');
  for (let i = 0; i < 15; i += 1) {
    await expect(dialog).toHaveCount(0);
    await window.waitForTimeout(100);
  }
  await expect(editorTab(window, 'a.ts')).toHaveCount(0, { timeout: 5_000 });
  await expect(dialog).toHaveCount(0);
  expect(await readFile(path.join(workspaceRoot, 'src/a.ts'), 'utf8')).toContain('// slow');
});
