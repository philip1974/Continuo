// 唯一的编辑器组移到新窗口后,从主窗打开文件落在主窗且主窗保持获焦,接着打字进主窗打开的文件(VSCode:按获焦窗口的编辑器区取
// 活动组,主窗总保留一个编辑器组)。此前文件进了子窗的 tab 栏,焦点却留在主窗,打字落进主窗资源管理器。
// BDD: src/__tests__/popout-open-target/(打开文件)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { expectOsFocus, recordWindowFocusCalls } from './helpers/os-focus';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const editors = (page: Page) => page.locator('[data-editor-panel-root] .cm-content');

async function noFocusEmulation(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

const focusedWindow = (app: ElectronApplication): Promise<'main' | 'popout' | null> =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getFocusedWindow();
    return w ? (w.webContents.getURL().includes('popout=1') ? 'popout' : 'main') : null;
  });

const focusMain = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('popout=1'))?.focus();
  });

/** 打开 one.ts(beforeMove:随后在主窗里的准备)后把唯一的编辑器组移到新窗口;回到主窗。 */
async function setup(
  beforeMove?: (win: Page) => Promise<void>,
): Promise<{ app: ElectronApplication; win: Page; child: Page; focusCalls: () => Promise<string[]> }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui145-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui145-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'one.ts'), 'export const one = 1;\n');
  writeFileSync(path.join(ws, 'two.ts'), 'export const two = 2;\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);
  await openTreeItem(win, /^one\.ts$/);
  await expect(editors(win)).toContainText('export const one', { timeout: 10_000 });
  await beforeMove?.(win);
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(editors(child)).toContainText('export const one', { timeout: 10_000 });
  await expect(editors(win)).toHaveCount(0);
  await noFocusEmulation(win);
  await noFocusEmulation(child);
  await focusMain(app);
  // 前提:系统焦点在主窗(应用不在前台时拿不到,记未验证进汇总)
  await expectOsFocus(app, () => focusedWindow(app), 'main');
  return { app, win, child, focusCalls: await recordWindowFocusCalls(app) };
}

/** 主窗仍获焦:应用没激活子窗(BrowserWindow#focus,与在不在前台无关);系统焦点仍在主窗(应用不在前台时记未验证)。 */
async function expectMainStillFocused(app: ElectronApplication, focusCalls: () => Promise<string[]>): Promise<void> {
  expect((await focusCalls()).filter((url) => url.includes('popout=1'))).toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'main', 2_000);
}

test('主窗没有编辑器组:资源管理器单击 / ⌘P 打开 → 落在主窗新建的编辑器组,主窗仍获焦,打字进主窗的文件', async () => {
  test.setTimeout(120_000);
  const { app, win, child, focusCalls } = await setup();

  // 资源管理器单击(预览):文件在主窗打开,子窗不变,焦点留在主窗
  await explorerTreeItem(win, /^two\.ts$/).click();
  await expect(editors(win)).toContainText('export const two', { timeout: 10_000 });
  await expect(editors(child)).toHaveCount(1);
  await expect(editors(child)).not.toContainText('export const two');
  await expectMainStillFocused(app, focusCalls);

  // ⌘P 打开子窗里开着的 one.ts → 在主窗的组里也打开,焦点进主窗编辑器;打字进主窗
  await win.keyboard.press('ControlOrMeta+KeyP');
  const qo = win.getByRole('combobox');
  await expect(qo).toBeVisible({ timeout: 5_000 });
  await qo.fill('one.ts');
  await expect(win.getByRole('option').first()).toContainText('one.ts', { timeout: 10_000 });
  await win.keyboard.press('Enter');
  await expect(editors(win)).toContainText('export const one', { timeout: 10_000 });
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-content') != null)).toBe(true);
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('zz');
  await expect(editors(win)).toContainText('zz');
  await expectMainStillFocused(app, focusCalls);
  // 子窗的编辑器显示同一文档(共享内容),但窗口焦点仍在主窗、子窗 tab 栏没有多出 two.ts
  await expect(child.getByRole('tab', { name: /two\.ts/ })).toHaveCount(0);
});

// 第 131 轮:编辑器组都在子窗时从主窗「关闭所有编辑器」,脏文件的确认框画在子窗的组面板里 → 激活子窗(用户发起),确认框看得见、
// 键盘落在那里;此前子窗不获焦,在主窗后面时完全看不到,流程挂起。VSCode 对话框显示在获焦窗口上。
// BDD: src/__tests__/workbench-editor-commands/ 第 8 条「被挡住的组的确认框」
test('编辑器组都在子窗:主窗关闭所有编辑器 → 脏文件确认框所在的子窗被激活,确认框可操作', async () => {
  test.setTimeout(120_000);
  // 在主窗改脏后再移出:子窗页面不经 CDP 点按(否则它的 document.hasFocus() 恒为 true,见 helpers/os-focus isPageWindowFocused)
  const { app, win, child, focusCalls } = await setup(async (w) => {
    await editors(w).click();
    await w.keyboard.press('ControlOrMeta+End');
    await w.keyboard.type('// dirty');
    await expect(editors(w)).toContainText('// dirty');
  });
  await expect(editors(child)).toContainText('// dirty');

  await win.evaluate(() => {
    void globalThis.__continuoTest!.executeCommand('workbench.action.closeAllEditors');
  });
  const dialog = child.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(win.getByRole('dialog')).toHaveCount(0);
  // 应用激活了子窗(BrowserWindow#focus 记录,与应用在不在前台无关);系统焦点到子窗(应用不在前台时记未验证)
  await expect.poll(async () => (await focusCalls()).some((url) => url.includes('popout=1'))).toBe(true);
  await expectOsFocus(app, () => focusedWindow(app), 'popout');
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('[role="dialog"]') != null)).toBe(true);
  await dialog.getByRole('button', { name: /^(不保存|Don't Save|저장 안 함)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect(editors(child)).toHaveCount(0);
});
