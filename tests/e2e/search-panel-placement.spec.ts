// 搜索面板落点(BDD: src/__tests__/workspace-search/ 1a):只有一个编辑器组时 ⇧⌘F 打开的搜索面板放在编辑器左侧的独立 dock 组
//(VSCode 侧栏位置),点结果后结果列表仍可见;用户把它拖进编辑器组后重启,布局照旧、再按 ⇧⌘F 不被挪回。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForTestHooks } from './helpers/app-ready';
import { openWorkspaceFile } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { SETTINGS } from './helpers/settings';

const SEARCH_PANEL = '[data-testid=search-panel]';
const QUERY = /^(搜索|Search|검색)$/;
const SEARCH_TAB = /^(搜索|Search|검색)$/;
const resultsTree = (main: Page) => main.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });
let userData = '';
let workspace = '';
const apps: ElectronApplication[] = [];

test.beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'ui151-place-'));
  workspace = mkdtempSync(path.join(tmpdir(), 'ui151-place-ws-'));
  writeFileSync(path.join(workspace, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(workspace, 'b.ts'), 'const needle = 2;\n');
  seedExplorerJson(userData, { root: workspace });
});

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await launchContinuo(userData);
  apps.push(app);
  const main = await app.firstWindow();
  await expect(main.getByRole('button', { name: SETTINGS })).toBeVisible({ timeout: 15_000 });
  await waitForTestHooks(main);
  return { app, main };
}

const groupOf = (main: Page, inner: string) => main.locator('.dv-groupview').filter({ has: main.locator(inner) });
const EDITOR_CONTENT = '[data-editor-panel-root] .cm-content';

// 双击打开文件后焦点进编辑器(BDD: src/__tests__/editor-focus-on-open/);等它落定再按 ⇧⌘F,不与「视图挂载后聚焦」赛跑。
async function openFileAndWaitEditorFocus(main: Page, name: string): Promise<void> {
  await openWorkspaceFile(main, [name]);
  await expect(main.locator(EDITOR_CONTENT)).toBeFocused({ timeout: 10_000 });
}

// 编辑器视图挂载前按 ⇧⌘F:视图挂上后不把焦点从搜索框抢回(VSCode editorPanes shouldRestoreFocus)。人为拖慢 CodeEditor
// chunk 的加载(主进程拦 file: 请求,仅本测试进程内生效),让「打开请求已发出、视图未登记」的窗口稳定出现。
test('编辑器视图还没挂上就按 ⇧⌘F → 搜索框获焦后不被随后挂上的编辑器抢回', async () => {
  test.setTimeout(90_000);
  const { app, main } = await launch();
  const hooked = await app.evaluate(({ protocol, net }) => {
    protocol.handle('file', async (req) => {
      if (/\/CodeEditor-[^/]*\.js$/.test(new URL(req.url).pathname)) await new Promise((r) => setTimeout(r, 2000));
      return net.fetch(req, { bypassCustomProtocolHandlers: true });
    });
    return true;
  });
  expect(hooked).toBe(true);
  await openTreeItem(main, /^a\.ts$/);
  // tab 已打开(双击第二下的打开随后完成并发出聚焦请求),再稍等让请求确实先于 ⇧⌘F 发出 —— 本用例覆盖的是
  // 「请求已发出、视图未挂上」这段窗口;CodeEditor chunk 被拖慢 2s,视图此时仍未挂上
  await expect(main.locator('header').first()).toContainText('a.ts', { timeout: 10_000 });
  await main.waitForTimeout(300);
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = main.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(main.locator(EDITOR_CONTENT)).toHaveCount(0);
  // 拖慢的 chunk 到了、视图挂上(并登记聚焦)之后,焦点仍在搜索框
  await expect(main.locator(EDITOR_CONTENT)).toContainText('export const a', { timeout: 15_000 });
  await main.waitForTimeout(300);
  await expect(input).toBeFocused();
});

// 焦点意图在用户操作那一刻记(VSCode doOpenEditor 在 await doSetInput 前 getActiveElement;BDD: src/__tests__/editor-focus-on-open/):
// 打开 / 读盘期间按 ⇧⌘F,搜索框获焦后,读盘完成 / 定位到行时不被编辑器抢回。

/** 拖慢 name 的读盘 2s:包住主进程已注册的 fs:read-file invoke 处理(Electron ipcMain 内部表,仅本测试进程内生效)。 */
async function slowRead(app: ElectronApplication, name: string): Promise<void> {
  const wrapped = await app.evaluate(({ ipcMain }, file) => {
    const table = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const orig = table?.get('fs:read-file');
    if (table === undefined || orig === undefined) return false;
    table.set('fs:read-file', async (...args: unknown[]) => {
      if (JSON.stringify(args.slice(1)).includes(file)) await new Promise((r) => setTimeout(r, 2000));
      return orig(...args);
    });
    return true;
  }, name);
  expect(wrapped).toBe(true);
}

/** 拖慢 CodeEditor 引擎 chunk 2s(主进程拦 file: 请求,仅本测试进程内生效)。 */
async function slowCodeEditorChunk(app: ElectronApplication): Promise<void> {
  const hooked = await app.evaluate(({ protocol, net }) => {
    protocol.handle('file', async (req) => {
      if (/\/CodeEditor-[^/]*\.js$/.test(new URL(req.url).pathname)) await new Promise((r) => setTimeout(r, 2000));
      return net.fetch(req, { bypassCustomProtocolHandlers: true });
    });
    return true;
  });
  expect(hooked).toBe(true);
}

/** 打开已发出(读盘 / chunk 加载中)时按 ⇧⌘F;编辑器内容出现(打开、定位都已完成)之后焦点仍在搜索框。 */
async function pressSearchWhileOpeningThenExpectKept(main: Page, content: string): Promise<void> {
  await main.waitForTimeout(300);
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = main.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(main.locator(EDITOR_CONTENT)).toContainText(content, { timeout: 15_000 });
  await main.waitForTimeout(500);
  await expect(input).toBeFocused();
}

test('读盘被拖慢:资源管理器双击文件后立即 ⇧⌘F → 读盘完成后焦点仍在搜索框', async () => {
  test.setTimeout(90_000);
  const { app, main } = await launch();
  await slowRead(app, 'a.ts');
  await openTreeItem(main, /^a\.ts$/);
  await pressSearchWhileOpeningThenExpectKept(main, 'export const a');
});

test('读盘被拖慢:⌘P 回车打开后立即 ⇧⌘F → 读盘完成后焦点仍在搜索框', async () => {
  test.setTimeout(90_000);
  const { app, main } = await launch();
  await slowRead(app, 'a.ts');
  await main.keyboard.press('ControlOrMeta+p');
  await main.keyboard.type('a.ts');
  await expect(main.getByRole('option').first()).toContainText('a.ts', { timeout: 10_000 });
  await main.keyboard.press('Enter');
  await pressSearchWhileOpeningThenExpectKept(main, 'export const a');
});

test('引擎 chunk 被拖慢:⌘P `b.ts:1` 回车后立即 ⇧⌘F → 定位到行后焦点仍在搜索框', async () => {
  test.setTimeout(90_000);
  const { app, main } = await launch();
  await slowCodeEditorChunk(app);
  await main.keyboard.press('ControlOrMeta+p');
  await main.keyboard.type('b.ts:1');
  await expect(main.getByRole('option')).toHaveCount(1, { timeout: 10_000 });
  await main.keyboard.press('Enter');
  await pressSearchWhileOpeningThenExpectKept(main, 'const needle');
});

test('引擎 chunk 被拖慢:双击搜索结果后立即 ⇧⌘F → 定位到匹配后焦点仍在搜索框', async () => {
  test.setTimeout(90_000);
  const { app, main } = await launch();
  await slowCodeEditorChunk(app);
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = main.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('needle');
  const tree = resultsTree(main);
  await expect(tree.getByRole('treeitem')).toHaveCount(2, { timeout: 10_000 });
  await tree.getByRole('treeitem').nth(1).dblclick();
  await pressSearchWhileOpeningThenExpectKept(main, 'const needle');
  // 打开照常完成:b.ts 是活动标签
  await expect
    .poll(() => main.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/b\.ts$/);
});

test('单组:⇧⌘F 搜索放在编辑器左侧的独立组;点结果后文件在编辑器组打开,结果列表仍可见', async () => {
  test.setTimeout(90_000);
  const { main } = await launch();
  await openFileAndWaitEditorFocus(main, 'a.ts');
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = main.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  // 两个组、同时可见,搜索在左
  await expect(main.locator('.dv-groupview')).toHaveCount(2);
  const searchBox = (await groupOf(main, SEARCH_PANEL).boundingBox())!;
  const editorBox = (await groupOf(main, '[data-editor-panel-root]').boundingBox())!;
  expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(editorBox.x + 1);
  expect(searchBox.width).toBeGreaterThan(200);
  expect(searchBox.width).toBeLessThan(editorBox.width);

  await input.fill('needle');
  const tree = resultsTree(main);
  await expect(tree.getByRole('treeitem')).toHaveCount(2, { timeout: 10_000 });
  await tree.getByRole('treeitem').nth(1).click();
  await expect
    .poll(() => main.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/b\.ts$/);
  await expect(main.locator('[data-editor-panel-root] .cm-content')).toContainText('const needle');
  await expect(tree).toBeVisible();
  await expect(main.locator(SEARCH_PANEL)).toBeVisible();
});

test('用户把搜索拖进编辑器组 → 重启后仍在编辑器组,再按 ⇧⌘F 只聚焦不挪回左侧', async () => {
  test.setTimeout(120_000);
  let { app, main } = await launch();
  await openFileAndWaitEditorFocus(main, 'a.ts');
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(main.getByRole('textbox', { name: QUERY })).toBeFocused({ timeout: 10_000 });
  await expect(main.locator('.dv-groupview')).toHaveCount(2);
  // 搜索 tab 拖进编辑器组中央(叠放)
  const target = groupOf(main, '[data-editor-panel-root]').locator('.dv-content-container');
  const box = (await target.boundingBox())!;
  await main
    .locator('.dv-tab')
    .filter({ hasText: SEARCH_TAB })
    .dragTo(target, { targetPosition: { x: box.width / 2, y: box.height / 2 } });
  await expect(main.locator('.dv-groupview')).toHaveCount(1, { timeout: 10_000 });
  await main.waitForTimeout(800); // 布局自动保存去抖(300ms)落盘
  await closeDiscardingUnsaved(app);
  apps.splice(apps.indexOf(app), 1);

  ({ app, main } = await launch());
  await expect(main.locator('.dv-tab').filter({ hasText: SEARCH_TAB })).toHaveCount(1, { timeout: 10_000 });
  await expect(main.locator('.dv-groupview')).toHaveCount(1);
  await main.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(main.getByRole('textbox', { name: QUERY })).toBeFocused({ timeout: 10_000 });
  await expect(main.locator('.dv-groupview')).toHaveCount(1);
});

// 第五十二轮审计 A3 / B:侧栏组保持自身宽度 —— 主窗只剩搜索组时新开文件不把它撑到一半宽;窗口缩放时编辑区先让位,
// 搜索组最窄 170,选项按钮不被面板右边界裁掉
test('主窗只剩搜索组时打开文件 → 搜索组仍约 280 宽;窗口变窄 / 放宽时编辑区先让位,搜索组最窄 170、按钮不被裁', async () => {
  test.setTimeout(120_000);
  const { app, main } = await launch();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1400, 900));
  await openFileAndWaitEditorFocus(main, 'a.ts');
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(main.getByRole('textbox', { name: QUERY })).toBeFocused({ timeout: 10_000 });
  const searchWidth = async () => (await groupOf(main, SEARCH_PANEL).boundingBox())!.width;
  await expect.poll(searchWidth).toBeCloseTo(280, -1);
  // 关掉编辑器面板,只剩搜索组;再从资源管理器打开文件
  await main.getByRole('button', { name: /^(关闭 (编辑器|Editor)|Close (编辑器|Editor)|(편집기|Editor) 닫기)$/ }).first().click();
  await expect(main.locator('[data-editor-panel-root]')).toHaveCount(0, { timeout: 10_000 });
  await openWorkspaceFile(main, ['b.ts']);
  await expect(main.locator('.dv-groupview')).toHaveCount(2);
  await expect.poll(searchWidth).toBeCloseTo(280, -1);
  // 窗口变窄:编辑区先缩,搜索组随后缩到不小于 170;「切换搜索详细信息」按钮整个在面板内
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(720, 900));
  await expect.poll(searchWidth).toBeGreaterThanOrEqual(169);
  const group = (await groupOf(main, SEARCH_PANEL).boundingBox())!;
  const details = (await main.getByRole('button', { name: /^(切换搜索详细信息|Toggle Search Details|검색 세부 정보 설정\/해제)$/ }).boundingBox())!;
  expect(details.x + details.width).toBeLessThanOrEqual(group.x + group.width + 0.5);
  // 第 270 轮:标题栏全部按钮(含后加的「打开新的搜索编辑器」)都整个在面板内,不被裁到面板外
  const buttons = main.locator(SEARCH_PANEL).getByRole('button');
  expect(await buttons.count()).toBeGreaterThanOrEqual(8);
  for (const button of await buttons.all()) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(group.x - 0.5);
    expect(box.x + box.width, await button.getAttribute('aria-label') ?? '').toBeLessThanOrEqual(group.x + group.width + 0.5);
  }
  // 放宽后回到原宽,不随窗口按比例变化
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1600, 900));
  await expect.poll(searchWidth).toBeCloseTo(280, -1);
});
