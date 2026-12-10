// 有终端在 popout 子窗时新建终端不出错;关闭子窗后收回的终端获焦(BDD:dock-terminal-vscode-focus 第 1、3 条)。
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { DOCK_POPOUT, TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';

test('终端弹出到子窗后再新建终端 → 不报错;关闭子窗 → 收回的终端成为活动面板', async ({ electronApp, window }) => {
  const pageErrors: string[] = [];
  window.on('pageerror', (e) => pageErrors.push(e.message));
  await waitForTestHooks(window);
  const newTerminal = () => window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'));

  expect(await newTerminal()).toBe(true);
  const firstTab = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(firstTab).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  // 标题 = 进程名(两个终端都是 shell 名),按面板 id 认回第一个终端(terminal-title)。
  const firstId = await firstTab.getAttribute('data-panel-id');

  // 弹出终端所在组的活动面板(终端)
  const group = window.locator('.dv-groupview', { has: firstTab });
  await group.getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 10_000 });

  // 再新建终端:此前 Reconciler 以 popout 中的终端作参照 → dockview 抛错、无面板。现在落在主窗 grid。
  await window.bringToFront();
  expect(await newTerminal()).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 15_000 });
  await expect(window.locator('.toast[data-level="error"]')).toHaveCount(0);
  expect(pageErrors.filter((m) => /parentElement|referencePanel/.test(m))).toEqual([]);

  // 关闭子窗:终端收回主窗,成为活动面板并获焦
  await child.close({ runBeforeUnload: true });
  await expect.poll(() => electronApp.windows().length).toBe(1);
  const returned = window.locator(`[role=tab][data-panel-id="${firstId}"]`);
  await expect(returned).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT }).first()).toBeAttached();
});

// 第 330 轮 B1:重命名框画在面板当前所在窗口(BDD: terminal-title 第 4 条)。此前定死为打开时的子窗 body:关子窗后主窗无框,
// 再点「重命名…」也不出框(请求状态未清,框画在已关的子窗)。
test('子窗里打开终端「重命名…」框后关子窗 → 框改画到主窗,Esc 关闭;主窗再右键「重命名…」照常出框', async ({
  electronApp,
  window,
}) => {
  const RENAME = /^(Rename…|重命名…|이름 바꾸기…)$/;
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const tab = window.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  const id = await tab.getAttribute('data-panel-id');
  await window.locator('.dv-groupview', { has: tab }).getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  const childTab = child.getByRole('tab', { name: TERMINAL_PANEL_TAB });
  await expect(childTab).toHaveCount(1, { timeout: 10_000 });
  await childTab.click({ button: 'right' });
  await child.getByRole('menuitem', { name: RENAME }).click();
  await expect(child.getByRole('dialog').getByRole('textbox')).toBeFocused();

  // 等价于点子窗关闭按钮(触发 beforeunload,dockview 据此收回面板)
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('popout=1')) w.close();
  });
  await expect.poll(() => electronApp.windows().length).toBe(1);
  const input = window.getByRole('dialog').getByRole('textbox');
  await expect(input).toBeFocused({ timeout: 10_000 });
  await window.keyboard.press('Escape');
  await expect(window.getByRole('dialog')).toHaveCount(0);

  await window.locator(`[role=tab][data-panel-id="${id}"]`).click({ button: 'right' });
  await window.getByRole('menuitem', { name: RENAME }).click();
  await expect(input).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('Escape');
  await expect(window.getByRole('dialog')).toHaveCount(0);
});
