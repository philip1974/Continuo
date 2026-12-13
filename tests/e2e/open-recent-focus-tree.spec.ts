// 键盘从资源管理器「更多操作」→「最近打开」切换文件夹后,焦点交给新 root 的文件树(VSCode:切换文件夹后焦点在资源管理器)。
// 此前触发按钮随 root 变化卸载,300ms 内焦点落到 BODY 并一直停在那里。BDD: src/__tests__/explorer-commands/(§4)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  EXPLORER_CLOSE_FOLDER,
  EXPLORER_OPEN_FOLDER,
  explorerMoreActionsButton,
  explorerSidebar,
} from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette } from './helpers/palette';
import { DOCK_POPOUT } from './helpers/editor';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** 焦点所在:BODY / 文件树(treeitem 或 tree)/ 其它。 */
const focusWhere = (win: Page): Promise<string> =>
  win.evaluate(() => {
    const a = document.activeElement;
    if (a === null || a === document.body) return 'BODY';
    if (a.closest('[role=tree]') !== null) return 'tree';
    return `${a.tagName}:${a.getAttribute('role') ?? ''}:${(a.textContent ?? '').slice(0, 30)}`;
  });

test('键盘:更多操作 → 方向键选最近目录 → 回车,焦点落在新 root 的文件树并保持', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui98b-ud-');
  const ws1 = tempDir('ui98b-ws1-');
  const ws3 = tempDir('ui98b-ws3-');
  writeFileSync(path.join(ws1, 'one.txt'), '1\n');
  writeFileSync(path.join(ws3, 'three.txt'), '3\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1, ws3] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
  await expect(explorerSidebar(win)).toContainText('one.txt', { timeout: 15_000 });

  await explorerMoreActionsButton(win).focus();
  await win.keyboard.press('Enter');
  const target = path.basename(ws3);
  let found = false;
  for (let i = 0; i < 12 && !found; i++) {
    await win.keyboard.press('ArrowDown');
    found = await win.evaluate((name) => (document.activeElement?.textContent ?? '').includes(name), target);
  }
  expect(found).toBe(true);
  await win.keyboard.press('Enter');

  await expect(explorerSidebar(win)).toContainText('three.txt', { timeout: 10_000 });
  await expect.poll(() => focusWhere(win), { timeout: 10_000 }).toBe('tree');
  await win.waitForTimeout(800);
  expect(await focusWhere(win)).toBe('tree');
  // 焦点行属于新 root(方向键可直接在新树里移动)。读 activeElement:CSS :focus 只在窗口真实获焦时匹配
  expect(
    await win.evaluate(() => {
      const a = document.activeElement;
      return a?.getAttribute('role') === 'treeitem' ? (a.textContent ?? '') : null;
    }),
  ).toContain('three.txt');
});

/** 启动(真实欢迎页)并让 :focus / activeElement 不依赖窗口真实获焦。 */
async function launchFocused(ud: string, env: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud, { env });
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
  return { app, win };
}

// 欢迎页「最近」在编辑区(不在侧栏):打开后当前文件夹被滤出列表、被点的入口卸载 —— 焦点须交给新 root 的文件树(同「打开
// 文件夹…」),此前掉到 body。BDD: src/__tests__/welcome-page/
for (const how of ['click', 'Enter'] as const) {
  test(`欢迎页「最近」${how} 打开文件夹后,焦点落在新 root 的文件树并保持`, async () => {
    test.setTimeout(90_000);
    const ud = tempDir('ui359-ud-');
    const ws1 = tempDir('ui359-ws1-');
    const ws2 = tempDir('ui359-ws2-');
    writeFileSync(path.join(ws1, 'one.txt'), '1\n');
    writeFileSync(path.join(ws2, 'two.txt'), '2\n');
    seedExplorerJson(ud, { root: ws1, recentRoots: [ws1, ws2] });
    const { win } = await launchFocused(ud, { CONTINUO_E2E_SKIP_WELCOME: '0' });
    const item = win.locator(`[data-welcome-page] [data-welcome-recent][title="${ws2}"]`);
    await expect(item).toBeVisible({ timeout: 15_000 });
    if (how === 'click') await item.click();
    else {
      await item.focus();
      await win.keyboard.press('Enter');
    }
    await expect(explorerSidebar(win)).toContainText('two.txt', { timeout: 10_000 });
    await expect.poll(() => focusWhere(win), { timeout: 10_000 }).toBe('tree');
    await win.waitForTimeout(800);
    expect(await focusWhere(win)).toBe('tree');
  });
}

// 关闭文件夹:文件树(含菜单焦点还原目标「更多操作」)卸载 → 焦点交给侧栏空态「打开文件夹」(此前掉到 body,键入丢失);
// 接着 Enter 打开文件夹(对话框桩)→ 焦点进新文件树。BDD: src/__tests__/explorer-commands/
test('键盘:更多操作 → 关闭文件夹,焦点落在空态「打开文件夹」;Enter 打开文件夹后进新文件树', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui359-ud-');
  const ws1 = tempDir('ui359-ws1-');
  const ws2 = tempDir('ui359-ws2-');
  writeFileSync(path.join(ws1, 'one.txt'), '1\n');
  writeFileSync(path.join(ws2, 'two.txt'), '2\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1] });
  const { app, win } = await launchFocused(ud);
  await expect(explorerSidebar(win)).toContainText('one.txt', { timeout: 15_000 });

  await explorerMoreActionsButton(win).focus();
  await win.keyboard.press('Enter');
  const closeItem = win.getByRole('menu').getByRole('menuitem', { name: EXPLORER_CLOSE_FOLDER });
  await expect(closeItem).toBeVisible();
  await closeItem.focus();
  await win.keyboard.press('Enter');

  const openFolder = explorerSidebar(win).getByRole('button', { name: EXPLORER_OPEN_FOLDER });
  await expect(openFolder).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => win.evaluate(() => document.activeElement?.hasAttribute('data-open-folder') ?? false)).toBe(true);
  await win.waitForTimeout(500);
  expect(await win.evaluate(() => document.activeElement?.hasAttribute('data-open-folder') ?? false)).toBe(true);

  // 不弹真实对话框:桩 dialog.showOpenDialog 返回 ws2
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, ws2);
  await win.keyboard.press('Enter');
  await expect(explorerSidebar(win)).toContainText('two.txt', { timeout: 10_000 });
  await expect.poll(() => focusWhere(win), { timeout: 10_000 }).toBe('tree');
});

const openFolderFocused = (win: Page): Promise<boolean> =>
  win.evaluate(() => document.activeElement?.hasAttribute('data-open-folder') ?? false);

// 焦点在文件树行上用命令面板「关闭文件夹」:面板要还原的树行已卸载,祖先回退曾落到侧栏调宽拖拽条(←/→ 改侧栏宽度)——
// 须落在空态「打开文件夹」;Enter 打开文件夹(对话框桩)后进新文件树。BDD: src/__tests__/explorer-commands/(§4)
test('文件树行获焦时命令面板「关闭文件夹」,焦点落在空态「打开文件夹」(不落调宽拖拽条);Enter 打开后进新文件树', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui362-ud-');
  const ws1 = tempDir('ui362-ws1-');
  const ws2 = tempDir('ui362-ws2-');
  writeFileSync(path.join(ws1, 'one.txt'), '1\n');
  writeFileSync(path.join(ws2, 'two.txt'), '2\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1] });
  const { app, win } = await launchFocused(ud);
  await expect(explorerSidebar(win)).toContainText('one.txt', { timeout: 15_000 });
  await explorerSidebar(win).getByRole('treeitem').filter({ hasText: 'one.txt' }).click();
  expect(await focusWhere(win)).toBe('tree');

  await openCommandPalette(win);
  await commandPaletteInput(win).fill('Close Folder');
  await expect(win.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').first()).toContainText(
    /关闭文件夹|Close Folder|폴더 닫기/,
  );
  await win.keyboard.press('Enter');

  await expect(explorerSidebar(win).getByRole('button', { name: EXPLORER_OPEN_FOLDER })).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => openFolderFocused(win), { timeout: 5_000 }).toBe(true);
  await win.waitForTimeout(500);
  expect(await openFolderFocused(win)).toBe(true);
  const width = await explorerSidebar(win).evaluate((el) => el.getBoundingClientRect().width);
  await win.keyboard.press('ArrowRight');
  expect(await explorerSidebar(win).evaluate((el) => el.getBoundingClientRect().width)).toBe(width);

  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, ws2);
  await win.keyboard.press('Enter');
  await expect(explorerSidebar(win)).toContainText('two.txt', { timeout: 10_000 });
  await expect.poll(() => focusWhere(win), { timeout: 10_000 }).toBe('tree');
});

// 欢迎页「最近」项获焦时经「打开最近」picker 打开同一文件夹:picker 关闭把焦点还给该项,随后它被滤出列表卸载 —— 焦点须交给新文件树,
// 此前掉到 BODY。BDD: src/__tests__/workbench-missing-commands/、src/__tests__/welcome-page/
test('欢迎页「最近」项获焦时用「打开最近」picker 打开同一文件夹,焦点落在新 root 的文件树并保持', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui362-ud-');
  const ws1 = tempDir('ui362-ws1-');
  const ws2 = tempDir('ui362-ws2-');
  writeFileSync(path.join(ws1, 'one.txt'), '1\n');
  writeFileSync(path.join(ws2, 'two.txt'), '2\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1, ws2] });
  const { win } = await launchFocused(ud, { CONTINUO_E2E_SKIP_WELCOME: '0' });
  await waitForTestHooks(win);
  const item = win.locator(`[data-welcome-page] [data-welcome-recent][title="${ws2}"]`);
  await expect(item).toBeVisible({ timeout: 15_000 });
  await item.focus();

  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.openRecent'));
  const input = win.getByRole('combobox');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.fill(path.basename(ws2));
  await expect(win.getByRole('option')).toHaveCount(1, { timeout: 5_000 });
  await win.keyboard.press('Enter');

  await expect(explorerSidebar(win)).toContainText('two.txt', { timeout: 10_000 });
  await expect.poll(() => focusWhere(win), { timeout: 10_000 }).toBe('tree');
  await win.waitForTimeout(800);
  expect(await focusWhere(win)).toBe('tree');
});

// 欢迎页弹出到 popout 子窗后单击「最近」:焦点不跨窗(文件树在主窗),子窗焦点落到欢迎页根,不落子窗 BODY。BDD: src/__tests__/welcome-page/
test('popout 子窗里的欢迎页单击「最近」打开文件夹,子窗焦点落在欢迎页根(不落 BODY)', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui362-ud-');
  const ws1 = tempDir('ui362-ws1-');
  const ws2 = tempDir('ui362-ws2-');
  writeFileSync(path.join(ws1, 'one.txt'), '1\n');
  writeFileSync(path.join(ws2, 'two.txt'), '2\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1, ws2] });
  const { app, win } = await launchFocused(ud, { CONTINUO_E2E_SKIP_WELCOME: '0' });
  await expect(win.locator('[data-welcome-page]')).toBeVisible({ timeout: 15_000 });

  const childOpened = app.waitForEvent('window', { timeout: 10_000 });
  await win.getByRole('button', { name: DOCK_POPOUT }).first().click();
  const child = await childOpened;
  const item = child.locator(`[data-welcome-page] [data-welcome-recent][title="${ws2}"]`);
  await expect(item).toBeVisible({ timeout: 10_000 });
  await item.click();

  await expect(explorerSidebar(win)).toContainText('two.txt', { timeout: 10_000 });
  const childFocus = (): Promise<string> =>
    child.evaluate(() => {
      const a = document.activeElement;
      if (a === null || a === document.body) return 'BODY';
      return a.hasAttribute('data-welcome-page') ? 'welcome-root' : `${a.tagName}:${(a.textContent ?? '').slice(0, 30)}`;
    });
  await expect.poll(childFocus, { timeout: 5_000 }).toBe('welcome-root');
  await win.waitForTimeout(500);
  expect(await childFocus()).toBe('welcome-root');
});
