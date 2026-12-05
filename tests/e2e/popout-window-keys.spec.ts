// popout 子窗的原生按键不被主进程吞掉(第 285 轮 B 组;VSCode 辅助窗口主进程不拦按键)。此前 main 在子窗 before-input-event 里吞掉
// 所有 ⌃R / ⌘R 与带任何修饰键的 F5(防刷新黑屏):子窗终端 ⌃R 不进 shell、mac ⌃R「打开最近」失效。刷新由刷新入口
//(reloadMainWindow 对 popout 返回)与导航守卫拦,子窗仍不会被刷新。
// Playwright 的按键经 CDP 合成、绕过 before-input-event,这里用 webContents.sendInputEvent 发原生键。
// BDD: src/__tests__/popout-contracts/、src/__tests__/workbench-editor-commands/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { DOCK_POPOUT, TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const OUTPUT_TAB = /^(输出|Output|출력)/;

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page; ws: string }> {
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'pk-ud-'));
  const ws = mkdtempSync(path.join(base, 'pk-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'file-0.ts'), 'export const zero = 0;\n');
  seedExplorerJson(ud, { root: ws, recentRoots: [ws] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  return { app, win, ws };
}

const groupOf = (tab: Locator): Locator => tab.locator('xpath=ancestor::*[contains(@class,"dv-groupview")]');

async function popOut(app: ElectronApplication, win: Page, tab: Locator): Promise<Page> {
  await tab.click();
  await groupOf(tab).getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  return child;
}

/** 子窗收到原生按键(sendInputEvent 走 before-input-event,同真实键盘)。 */
async function nativeKey(app: ElectronApplication, keyCode: string, modifiers: readonly string[] = []): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { keyCode, modifiers }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('popout=1'))!;
      w.focus();
      w.webContents.focus();
      const mods = modifiers as never;
      w.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods });
      w.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods });
    },
    { keyCode, modifiers },
  );
}

const terminalText = (win: Page): Promise<string> =>
  win.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

test('子窗终端里原生 ⌃R 进入 shell 的反向历史搜索', async () => {
  test.setTimeout(120_000);
  const { app, win } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const term = win.getByRole('tab', { name: TERMINAL_PANEL_TAB }).last();
  await expect(term).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => terminalText(win), { timeout: 15_000 }).not.toBe('');
  const child = await popOut(app, win, term);
  const input = child.getByRole('textbox', { name: TERMINAL_INPUT });
  await input.focus();
  await expect.poll(() => input.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
  // 等 shell 提示符稳定后再按
  await child.waitForTimeout(1500);

  await nativeKey(app, 'R', ['control']);
  await expect.poll(() => terminalText(win), { timeout: 10_000 }).toMatch(/bck-i-search|reverse-i-search/);
  // 退出搜索(⌃G),不执行任何命令
  await nativeKey(app, 'G', ['control']);
});

test('mac:子窗里原生 ⌃R 打开「打开最近」选择器(画在子窗)', async () => {
  test.skip(process.platform !== 'darwin', '⌃R 是 mac 的「打开最近」默认键');
  test.setTimeout(120_000);
  const { app, win } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'))).toBe(true);
  const child = await popOut(app, win, win.locator('.dv-tab').filter({ hasText: OUTPUT_TAB }));
  await expect(child.locator('.dv-tab').filter({ hasText: OUTPUT_TAB })).toBeVisible();

  await nativeKey(app, 'R', ['control']);
  await expect(child.getByRole('combobox')).toBeVisible({ timeout: 10_000 });
  await nativeKey(app, 'Escape');
  await expect(child.getByRole('combobox')).toHaveCount(0, { timeout: 10_000 });
});

test('子窗里原生 ⌘R / ⌃R / F5 / ⇧F5 与菜单「重新加载窗口」都不刷新子窗', async () => {
  test.setTimeout(120_000);
  const { app, win } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'))).toBe(true);
  const child = await popOut(app, win, win.locator('.dv-tab').filter({ hasText: OUTPUT_TAB }));
  const mark = () =>
    child.evaluate(() => {
      (globalThis as { __beforeReload?: boolean }).__beforeReload = true;
    });
  const marked = () =>
    child.evaluate(() => (globalThis as { __beforeReload?: boolean }).__beforeReload === true).catch(() => false);
  await mark();

  await nativeKey(app, 'R', ['meta']);
  await nativeKey(app, 'R', ['control']);
  await nativeKey(app, 'Escape');
  await nativeKey(app, 'F5');
  await nativeKey(app, 'F5', ['shift']);
  await nativeKey(app, 'R', ['meta', 'shift']);
  // 菜单「重新加载窗口 / 强制重新加载」(⌘R / ⇧⌘R)在子窗获焦时点:作用于子窗 → 不刷新
  const reloadItems = await app.evaluate(() => {
    type Item = { accelerator?: string; submenu?: Item[] };
    const hook = (globalThis as { __continuoAppMenu?: { snapshot(): Item[] } }).__continuoAppMenu!;
    const out: number[][] = [];
    const walk = (items: Item[], at: number[]) =>
      items.forEach((m, i) => {
        if (m.accelerator === 'CmdOrCtrl+R' || m.accelerator === 'Shift+CmdOrCtrl+R') out.push([...at, i]);
        if (m.submenu) walk(m.submenu, [...at, i]);
      });
    walk(hook.snapshot(), []);
    return out;
  });
  expect(reloadItems).toHaveLength(2);
  const childId = await app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))!.id,
  );
  for (const p of reloadItems) {
    await app.evaluate(
      (_e, { p, childId }) =>
        (globalThis as { __continuoAppMenu?: { click(p: number[], id: number): boolean } }).__continuoAppMenu!.click(p, childId),
      { p, childId },
    );
  }

  await child.waitForTimeout(1500);
  expect(child.isClosed()).toBe(false);
  expect(await marked()).toBe(true);
  await expect(child.locator('.dv-tab').filter({ hasText: OUTPUT_TAB })).toBeVisible();
});
