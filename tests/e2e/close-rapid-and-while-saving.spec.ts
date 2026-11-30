// 第八十七轮审计 B(急躁用户):
//  - 60ms 间隔连按 4 次 ⌘W 关 4 个空闲终端(BDD:src/__tests__/workbench-editor-commands 第 9 条):此前关闭动画 / 关闭守卫期间
//    被关的终端仍是活动面板,后续按键被吞,只关掉 1 个。
//  - 慢盘上 ⌘S 后马上 ⌘W(BDD:src/__tests__/editor-close-while-saving):此前按保存前的脏标记弹出过时的「是否保存」。
//    主进程写盘处理用测试钩子延迟,模拟慢盘(只在本测试进程内生效,不改产品代码)。
// 第八十八轮审计 A:
//  - 慢盘上 ⌘S 后 120ms 间隔连按 3 次 ⌘W(BDD:src/__tests__/editor-close-while-saving 第 1 条):此前保存中的 tab 仍是活动 tab,
//    后两次按键重复排队关同一个,只关掉 1 个。
//  - 只读文件 + 慢盘:⌘S 后 ⌘W,保存失败的覆盖确认框与「是否保存」叠放弹出,Esc 关上层后焦点回到编辑器、键入改了文档
//   (BDD:editor-close-while-saving 第 1 条、focus-after-close 第 1 条)。
// 第八十九轮审计 A:同上换成「全部关闭」/「关闭编辑器组」(BDD:editor-close-while-saving 第 2 条)。
import { chmod, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_DONT_SAVE, EDITOR_SAVE_CHANGES_TITLE, editorTab, openWorkspaceFile, TERMINAL_PANEL_TAB } from './helpers/editor';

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

/** 主进程写盘处理延迟 800ms(慢盘)。 */
async function slowDisk(electronApp: ElectronApplication): Promise<void> {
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
}

test('慢盘上 ⌘S 后马上 ⌘W → 不弹「是否保存」,写完后 tab 关闭、内容已落盘', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  await slowDisk(electronApp);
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

/** 打开 README.md、b.ts、a.ts(a.ts 活动),在 a.ts 末尾键入 text。 */
async function openThreeAndEditA(window: Page, text: string): Promise<void> {
  await openWorkspaceFile(window, ['README.md']);
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(text);
}

test('慢盘上 ⌘S 后 120ms 间隔连按 3 次 ⌘W → 关掉 3 个 tab,保存中的写完才关、内容已落盘', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  await slowDisk(electronApp);
  await openThreeAndEditA(window, '// rapid');
  await window.keyboard.press('ControlOrMeta+s');
  for (let i = 0; i < 3; i += 1) {
    await window.waitForTimeout(120);
    await window.keyboard.press('ControlOrMeta+w');
  }
  for (const name of ['README.md', 'b.ts', 'a.ts']) await expect(editorTab(window, name)).toHaveCount(0, { timeout: 5_000 });
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  expect(await readFile(path.join(workspaceRoot, 'src/a.ts'), 'utf8')).toContain('// rapid');
});

test('只读文件 + 慢盘:⌘S 后 ⌘W → 先只弹覆盖确认框;Esc 后才弹「是否保存」,焦点在框里、键入不进文档', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  test.skip(process.platform === 'win32', 'chmod 444 在 Windows 只映射只读属性');
  test.setTimeout(60_000);
  await waitForTestHooks(window);
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await slowDisk(electronApp);
  const aPath = path.join(workspaceRoot, 'src/a.ts');
  await openThreeAndEditA(window, '// ro');
  await chmod(aPath, 0o444);
  await window.keyboard.press('ControlOrMeta+s');
  await window.waitForTimeout(100);
  await window.keyboard.press('ControlOrMeta+w');
  const modals = window.locator('.wm-modal-content');
  await expect(modals.getByText(/^(File Is Read-Only|文件是只读的|읽기 전용 파일)$/)).toBeVisible({ timeout: 5_000 });
  await window.waitForTimeout(300);
  await expect(modals).toHaveCount(1); // 「是否保存」不叠在覆盖确认框上
  await window.keyboard.press('Escape');
  await expect(modals.getByText(EDITOR_SAVE_CHANGES_TITLE)).toBeVisible({ timeout: 5_000 });
  await expect(modals).toHaveCount(1);
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.wm-modal-content') != null)).toBe(true);
  await window.keyboard.type('zzz');
  await expect(window.locator('.cm-content').first()).not.toContainText('zzz');
  await expect(editorTab(window, 'a.ts')).toHaveCount(1);
  await chmod(aPath, 0o644);
});

// 第八十九轮审计 A:同一场景换成「全部关闭」/「关闭编辑器组」(confirmCloseDocs)—— 此前只等保存、不等覆盖确认框,两个框叠放。
for (const command of ['workbench.action.closeAllEditors', 'workbench.action.closeEditorsAndGroup']) {
  test(`只读文件 + 慢盘:⌘S 后 ${command} → 先只弹覆盖确认框;Esc 后才弹「是否保存」`, async ({ electronApp, window, workspaceRoot }) => {
    test.skip(process.platform === 'win32', 'chmod 444 在 Windows 只映射只读属性');
    test.setTimeout(60_000);
    await waitForTestHooks(window);
    await slowDisk(electronApp);
    const aPath = path.join(workspaceRoot, 'src/a.ts');
    await openThreeAndEditA(window, '// ro');
    await chmod(aPath, 0o444);
    try {
      await window.keyboard.press('ControlOrMeta+s');
      await window.waitForTimeout(100);
      void window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), command);
      const modals = window.locator('.wm-modal-content');
      await expect(modals.getByText(/^(File Is Read-Only|文件是只读的|읽기 전용 파일)$/)).toBeVisible({ timeout: 5_000 });
      await window.waitForTimeout(300);
      await expect(modals).toHaveCount(1); // 「是否保存」不叠在覆盖确认框上
      await window.keyboard.press('Escape');
      await expect(modals.getByText(EDITOR_SAVE_CHANGES_TITLE)).toBeVisible({ timeout: 5_000 });
      await expect(modals).toHaveCount(1);
      await window.keyboard.press('Escape');
      await expect(modals).toHaveCount(0);
      await expect(editorTab(window, 'a.ts')).toHaveCount(1); // 取消 → 不关
    } finally {
      await chmod(aPath, 0o644);
    }
  });
}

// 第九十轮审计 A(S1 / S1c / S1d):⌘S 后 ⌘W(在等保存),再「全部关闭」/「关闭编辑器组」/ 点 dock 组 × —— 此前 ⌘W 与关组各自
// 等保存、依次放行,弹出两个相同的「是否保存」,上层「不保存」后下层框残留(BDD:editor-close-while-saving 第 2 条)。
for (const via of ['workbench.action.closeAllEditors', 'workbench.action.closeEditorsAndGroup', 'dock ×'] as const) {
  test(`只读文件 + 慢盘:⌘S、⌘W 后再 ${via} → 只弹一个「是否保存」;「不保存」后不留残留框`, async ({
    electronApp,
    window,
    workspaceRoot,
  }) => {
    test.skip(process.platform === 'win32', 'chmod 444 在 Windows 只映射只读属性');
    test.setTimeout(60_000);
    await waitForTestHooks(window);
    await slowDisk(electronApp);
    const aPath = path.join(workspaceRoot, 'src/a.ts');
    if (via === 'dock ×') {
      // a.ts 只在第二组打开(关组时才需要确认它)
      await openWorkspaceFile(window, ['README.md']);
      await window.keyboard.press('ControlOrMeta+Backslash');
      await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2, { timeout: 10_000 });
      await openWorkspaceFile(window, ['src', 'a.ts']);
      const cm = window.locator('[data-editor-panel-root]').nth(1).locator('.cm-content');
      await expect(cm).toContainText('export const a', { timeout: 10_000 });
      await cm.click();
      await window.keyboard.press('ControlOrMeta+End');
      await window.keyboard.type('// ro');
    } else {
      await openThreeAndEditA(window, '// ro');
    }
    await chmod(aPath, 0o444);
    try {
      await window.keyboard.press('ControlOrMeta+s');
      await window.waitForTimeout(100);
      await window.keyboard.press('ControlOrMeta+w');
      await window.waitForTimeout(100);
      if (via === 'dock ×') {
        const dockTab = window.locator('.dv-tab').filter({ hasText: / 2$/ });
        await dockTab.hover();
        await dockTab.getByRole('button', { name: /^(关闭 |Close |.+ 닫기$)/ }).click();
      } else {
        void window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), via);
      }
      const modals = window.locator('.wm-modal-content');
      await expect(modals.getByText(/^(File Is Read-Only|文件是只读的|읽기 전용 파일)$/)).toBeVisible({ timeout: 5_000 });
      await window.keyboard.press('Escape');
      await expect(modals.getByText(EDITOR_SAVE_CHANGES_TITLE)).toBeVisible({ timeout: 5_000 });
      await window.waitForTimeout(500);
      await expect(modals).toHaveCount(1); // 同一次关闭只问一次
      await modals.getByRole('button', { name: EDITOR_DONT_SAVE }).click();
      await expect(modals).toHaveCount(0);
      await window.waitForTimeout(800);
      await expect(modals).toHaveCount(0); // 没有残留 / 迟到的第二个框
      await expect(editorTab(window, 'a.ts')).toHaveCount(0);
    } finally {
      await chmod(aPath, 0o644);
    }
  });
}
