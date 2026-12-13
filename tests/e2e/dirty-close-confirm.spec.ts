// 真实 Electron 下的关窗未保存确认(单元规范见 src/__tests__/dirty-close-confirm/,那里 electron 全 mock)。
// 原生 messageBox 无法由 Playwright 点击 → 在 main 里替换 dialog.showMessageBox 记录调用并按需应答:
//   1. 改脏 a.ts → 关窗 → 确认框被调用(1 个脏文件时标题写文件名),选「取消」→ 窗口保持打开、tab 仍 dirty
//   2. 再关窗选「不保存」→ 窗口关闭

import { test, expect } from './fixtures/with-workspace';
import { DOCK_POPOUT, EDITOR_UNSAVED_CHANGES_SELECTOR } from './helpers/editor';

test('改脏 a.ts → 关窗弹确认:取消保持打开,不保存则关闭', async ({ electronApp, window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.type(' // dirty');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });

  // 按钮下标:0 保存 / 1 不保存 / 2 取消(electron/main/dirty-close-confirm.ts)。
  const stubDialog = (response: number) =>
    electronApp.evaluate(({ dialog }, r) => {
      const g = globalThis as unknown as { __dirtyCloseCalls?: string[] };
      g.__dirtyCloseCalls = [];
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const opts = args.find((a) => a && typeof a === 'object' && 'buttons' in (a as object)) as
          | { message?: string; detail?: string }
          | undefined;
        g.__dirtyCloseCalls!.push(`${opts?.message ?? ''}\n${opts?.detail ?? ''}`);
        return { response: r, checkboxChecked: false };
      }) as unknown as typeof dialog.showMessageBox;
    }, response);
  const calls = () =>
    electronApp.evaluate(
      () => (globalThis as unknown as { __dirtyCloseCalls?: string[] }).__dirtyCloseCalls ?? [],
    );
  const closeWindow = () =>
    electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.close();
    });
  const windowCount = () =>
    electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

  // 脏态上报是异步 IPC:等它到达 main 再关窗(否则 main 认为无脏文件直接关)。
  await stubDialog(2);
  await expect
    .poll(
      async () => {
        await closeWindow();
        return (await calls()).length;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);
  // 只有 1 个脏文件 → 标题写文件名(panels.editor.save_changes_title 三语)
  expect((await calls())[0]).toMatch(/(对「a\.ts」|made to a\.ts\?|a\.ts의)/);
  // 取消 → 窗口仍在、内容仍 dirty。
  expect(await windowCount()).toBe(1);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible();

  // 不保存 → 窗口关闭。
  await stubDialog(1);
  await closeWindow();
  await expect.poll(windowCount, { timeout: 15_000 }).toBe(0);
});

// 第 330 轮 B1:子窗里「是否保存」框开着时关掉子窗 → 编辑器与框回到主窗;框的 Esc / Tab / 焦点陷阱随之搬到主窗
//(此前仍挂在已关的子窗文档:焦点在背后正文、Esc 关不掉、Tab 进不去、键入写进文档)。BDD: src/__tests__/popout-panel-keyboard/
test('子窗 ⌘W 弹出保存确认框后关子窗 → 主窗里焦点在框内、键入不进文档、Tab 不出框、Esc 关框', async ({ electronApp, window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeFocused({ timeout: 10_000 });
  await window.keyboard.type('// dirty ');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });

  const childOpened = electronApp.waitForEvent('window', { timeout: 10_000 });
  await window.getByRole('button', { name: DOCK_POPOUT }).first().click();
  const child = await childOpened;
  await expect(child.locator('.cm-content')).toContainText('// dirty', { timeout: 10_000 });
  await child.locator('.cm-content').click();
  await child.keyboard.press('ControlOrMeta+w');
  const childDialog = child.getByRole('dialog').or(child.getByRole('alertdialog'));
  await expect(childDialog).toBeVisible({ timeout: 5_000 });

  // 等价于点子窗关闭按钮(触发 beforeunload,dockview 据此收回面板);Playwright page.close() 不触发它。
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('popout=1')) w.close();
  });
  await expect.poll(() => electronApp.windows().length).toBe(1);

  const dialog = window.getByRole('dialog').or(window.getByRole('alertdialog'));
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  const focusInDialog = () =>
    window.evaluate(() => document.activeElement?.closest('.wm-modal-content') != null);
  await expect.poll(focusInDialog).toBe(true);
  await window.keyboard.type('QQ');
  await expect(cm).not.toContainText('QQ');
  for (let i = 0; i < 4; i += 1) {
    await window.keyboard.press('Tab');
    expect(await focusInDialog()).toBe(true);
  }
  await window.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // 取消 → 编辑器仍在、仍未保存
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible();
});
