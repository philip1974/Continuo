// popout 子窗里打开选择器 / 主窗面板(BDD: src/__tests__/popout-picker/)。编辑器组弹出到子窗、子窗获焦后经菜单钩子
//(与真实点击同一路径)或按键触发:
// 1. 转到文件 / 命令面板 / 转到行 / 打开最近 → 选择器画在子窗、子窗仍是获焦窗口、输入进选择器、Esc 在子窗关闭、选中后作用于
//    子窗的编辑器组(此前画在主窗,焦点留在子窗,接着输入的字进了子窗编辑器,子窗里 Esc 关不掉)
// 2. ⇧⌘F(在文件中查找)→ 搜索面板在主窗打开并激活主窗,输入进搜索框(VSCode 同)
// Playwright 默认焦点模拟让每个窗口 document.hasFocus() 都为 true → 关掉它,用 BrowserWindow.focus() 真正切换窗口。窗口有没有系统焦点
// 走 expectOsFocus(应用不在前台时记未验证进汇总);「激活了 / 没激活哪个窗口」另记应用的 BrowserWindow#focus 调用(产品行为)。
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type ElectronApplication, type Page } from '@playwright/test';
import { DOCK_POPOUT } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForTestHooks } from './helpers/app-ready';
import {
  expectOsFocus,
  focusExpect as expect,
  isPageWindowFocused,
  markFocusUnverified,
  recordWindowFocusCalls,
} from './helpers/os-focus';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mac = process.platform === 'darwin';
// macOS 顶层:应用 0 / 文件 1 / 编辑 2 / 选择 3 / 显示 4 / 转到 5;其它平台没有应用菜单
const FILE = mac ? 1 : 0;
const EDIT = mac ? 2 : 1;
const VIEW = mac ? 4 : 3;
const GOTO = mac ? 5 : 4;

const editorRoots = (page: Page) => page.locator('[data-editor-panel-root]');
const dialog = (page: Page) => page.locator('[role="dialog"]');
const dialogInput = (page: Page) => dialog(page).locator('input').first();

const snapshot = (app: ElectronApplication): Promise<MenuSnapshotItem[]> =>
  app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());

function pathOf(items: readonly MenuSnapshotItem[], top: number, id: string): number[] {
  const walk = (list: readonly MenuSnapshotItem[], prefix: number[]): number[] | null => {
    for (const [i, m] of list.entries()) {
      if (m.id === id) return [...prefix, i];
      const sub = m.submenu ? walk(m.submenu, [...prefix, i]) : null;
      if (sub) return sub;
    }
    return null;
  };
  const found = walk(items[top]!.submenu ?? [], [top]);
  if (!found) throw new Error(`menu item ${id} not found in top menu ${top}`);
  return found;
}

const windowId = (app: ElectronApplication, popout: boolean): Promise<number> =>
  app.evaluate(
    ({ BrowserWindow }, popout) =>
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1') === popout)!.id,
    popout,
  );

/** 子窗获焦时点菜单项(viaKey = 由 accelerator 触发)。 */
async function clickMenuInPopout(app: ElectronApplication, top: number, id: string, viaKey = false): Promise<void> {
  const p = pathOf(await snapshot(app), top, id);
  const winId = await windowId(app, true);
  const ok = await app.evaluate(
    (_e, { p, winId, viaKey }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(p, winId, viaKey),
    { p, winId, viaKey },
  );
  expect(ok).toBe(true);
}

/** 当前获焦的是哪个窗口(main 进程视角)。 */
const focusedWindow = (app: ElectronApplication): Promise<'main' | 'popout' | null> =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getFocusedWindow();
    return w ? (w.webContents.getURL().includes('popout=1') ? 'popout' : 'main') : null;
  });

// 「激活 / moveTop 了另一窗口」只在子窗真有系统焦点时可验证:应用不在前台时目标窗口页面经 CDP 收到过点击,document.hasFocus()
// 恒为 true(helpers/os-focus isPageWindowFocused),产品据此认为它已获焦、不激活 / 不 moveTop —— 与被测行为无关
const NO_OS_FOCUS_ACTIVATION = '应用拿不到系统焦点(别的应用在前台),未验证从子窗激活 / moveTop 主窗';

const focusPopout =(app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
  });

async function disableFocusEmulation(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

/** 主窗编辑器组开 main-file.ts;⌘\ 拆出第二组开 child-file.ts 并弹出到子窗;关焦点模拟,切到子窗。 */
async function setup(): Promise<{ app: ElectronApplication; win: Page; child: Page; recent: string; focusCalls: () => Promise<string[]> }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui102c-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui102c-ws-'));
  const recent = mkdtempSync(path.join(tmpdir(), 'ui102c-recent-'));
  dirs.push(ud, ws, recent);
  writeFileSync(path.join(ws, 'main-file.ts'), 'export const main = 1;\n');
  writeFileSync(path.join(ws, 'child-file.ts'), 'export const child = 2;\nexport const line2 = 22;\nexport const line3 = 33;\n');
  writeFileSync(path.join(ws, 'zebra-target.ts'), 'export const zebra = 9;\n');
  seedExplorerJson(ud, { root: ws, recentRoots: [ws, recent] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');

  await openTreeItem(win, /^main-file\.ts$/);
  const cm = editorRoots(win).first().locator('.cm-content');
  await expect(cm).toContainText('export const main', { timeout: 10_000 });
  await cm.click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(editorRoots(win)).toHaveCount(2, { timeout: 10_000 });
  await openTreeItem(win, /^child-file\.ts$/);
  await expect(editorRoots(win).nth(1).locator('.cm-content')).toContainText('export const child', { timeout: 10_000 });
  await editorRoots(win).nth(1).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(editorRoots(child).locator('.cm-content')).toContainText('export const child', { timeout: 10_000 });

  await disableFocusEmulation(win);
  await disableFocusEmulation(child);
  await focusPopout(app);
  await expectOsFocus(app, () => focusedWindow(app), 'popout');
  const focusCalls = await recordWindowFocusCalls(app);
  await editorRoots(child).locator('.cm-content').click();
  return { app, win, child, recent, focusCalls };
}

/** 子窗仍是获焦窗口:应用没激活主窗(BrowserWindow#focus,与在不在前台无关);系统焦点仍在子窗(应用不在前台时记未验证)。 */
async function expectPopoutStillFocused(app: ElectronApplication, focusCalls: () => Promise<string[]>): Promise<void> {
  expect((await focusCalls()).filter((url) => !url.includes('popout=1'))).toEqual([]);
  // 此时焦点早已落定,不必等满默认 10 秒(应用不在前台时每处都要等到超时才记未验证)
  await expectOsFocus(app, () => focusedWindow(app), 'popout', 2_000);
}

/** 选择器在子窗、焦点在其输入框、子窗仍是获焦窗口;主窗没有选择器。 */
async function expectPickerInPopout(
  app: ElectronApplication,
  win: Page,
  child: Page,
  focusCalls: () => Promise<string[]>,
): Promise<void> {
  await expect(dialog(child)).toBeVisible({ timeout: 10_000 });
  await expect(dialog(win)).toHaveCount(0);
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('[role="dialog"]') != null)).toBe(true);
  await expectPopoutStillFocused(app, focusCalls);
}

test('子窗获焦时经菜单打开 转到文件 / 命令面板 / 转到行 / 打开最近:画在子窗,输入进选择器,Esc 在子窗关闭,选中作用于子窗', async () => {
  test.setTimeout(150_000);
  const { app, win, child, recent, focusCalls } = await setup();
  const childCm = editorRoots(child).locator('.cm-content');
  const mainCm = editorRoots(win).first().locator('.cm-content');

  // 转到文件:输入 → 选择器;Enter → 文件开在子窗的编辑器组,主窗编辑器不变
  await clickMenuInPopout(app, GOTO, 'workbench.action.quickOpen');
  await expectPickerInPopout(app, win, child, focusCalls);
  await child.keyboard.type('zebra');
  await expect(dialogInput(child)).toHaveValue('zebra');
  await expect(dialog(child).getByText('zebra-target.ts').first()).toBeVisible({ timeout: 10_000 });
  await child.keyboard.press('Enter');
  await expect(dialog(child)).toHaveCount(0);
  await expect(editorRoots(child).locator('.cm-content')).toContainText('export const zebra', { timeout: 10_000 });
  await expect(mainCm).toContainText('export const main');
  await expect(mainCm).not.toContainText('zebra');

  // 回到 child-file.ts
  await child.getByRole('tab', { name: /child-file\.ts/ }).click();
  await expect(childCm).toContainText('export const child');

  // 命令面板:输入 xyz 进面板,不进子窗编辑器;Esc 在子窗关闭,焦点回子窗编辑器
  await clickMenuInPopout(app, VIEW, 'workbench.action.showCommands');
  await expectPickerInPopout(app, win, child, focusCalls);
  await child.keyboard.type('xyz');
  await expect(dialogInput(child)).toHaveValue('xyz');
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);
  await expect(childCm).not.toContainText('xyz');
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);

  // 转到行(经 accelerator 触发,viaKey):预填 `:`;输入 3 + Enter → 子窗编辑器光标到第 3 行
  await clickMenuInPopout(app, GOTO, 'workbench.action.gotoLine', true);
  await expectPickerInPopout(app, win, child, focusCalls);
  await expect(dialogInput(child)).toHaveValue(':');
  await child.keyboard.type('3');
  await child.keyboard.press('Enter');
  await expect(dialog(child)).toHaveCount(0);
  await expect(child.locator('.cm-activeLine')).toContainText('line3');
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
  await expectPopoutStillFocused(app, focusCalls);

  // 打开最近:列出最近文件夹;Esc 在子窗关闭
  await clickMenuInPopout(app, FILE, 'workbench.action.openRecent');
  await expectPickerInPopout(app, win, child, focusCalls);
  await expect(dialog(child).getByText(path.basename(recent)).first()).toBeVisible({ timeout: 10_000 });
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);
  await expect(dialog(win)).toHaveCount(0);
});

// 第 168 轮 B 组审计:子窗获焦时执行「管理工作区信任」,对话框此前固定画在主窗(焦点留在子窗,子窗里 Esc 关不掉)
test('子窗获焦时执行「管理工作区信任」:对话框画在子窗、焦点在其中、子窗仍获焦,Esc 在子窗关闭', async () => {
  test.setTimeout(120_000);
  const { app, win, child, focusCalls } = await setup();
  const childCm = editorRoots(child).locator('.cm-content');
  // 子窗里经命令面板执行(面板画在子窗,执行的命令以子窗为命令窗口)
  const lang = await win.evaluate(() => document.documentElement.lang);
  const catalog = lang.startsWith('zh') ? zh : lang.startsWith('ko') ? ko : en;
  await clickMenuInPopout(app, VIEW, 'workbench.action.showCommands');
  await expectPickerInPopout(app, win, child, focusCalls);
  await child.keyboard.type(catalog['commands.workspaces.manage_trust.title']);
  await expect(dialog(child).getByText(catalog['commands.workspaces.manage_trust.title']).first()).toBeVisible();
  await child.keyboard.press('Enter');
  await expect(dialog(child).getByText(catalog['workspace_trust.manage.folders_title'])).toBeVisible({ timeout: 10_000 });
  await expect(dialog(win)).toHaveCount(0);
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('[role="dialog"]') != null)).toBe(true);
  await expectPopoutStillFocused(app, focusCalls);
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);
  await expect(dialog(win)).toHaveCount(0);
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
  await expect(childCm).toContainText('export const child');
});

test('子窗里按 ⌘P / ⇧⌘P / ⌃G:选择器画在子窗', async () => {
  test.setTimeout(120_000);
  const { app, win, child, focusCalls } = await setup();

  await child.keyboard.press('ControlOrMeta+p');
  await expectPickerInPopout(app, win, child, focusCalls);
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);

  await child.keyboard.press('ControlOrMeta+Shift+p');
  await expectPickerInPopout(app, win, child, focusCalls);
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);

  await editorRoots(child).locator('.cm-content').click();
  await child.keyboard.press('Control+g');
  await expectPickerInPopout(app, win, child, focusCalls);
  await expect(dialogInput(child)).toHaveValue(':');
  await child.keyboard.press('Escape');
  await expect(dialog(child)).toHaveCount(0);
});

test('子窗获焦时 ⇧⌘F(菜单 编辑 → 在文件中查找):搜索面板在主窗打开并激活主窗,输入进搜索框', async () => {
  test.setTimeout(120_000);
  const { app, win, child, focusCalls } = await setup();
  const childCm = editorRoots(child).locator('.cm-content');

  await clickMenuInPopout(app, EDIT, 'workbench.action.findInFiles', true);
  // 产品行为:应用激活主窗(BrowserWindow#focus),与在不在前台无关;系统焦点到主窗(应用不在前台时记未验证)。不看 document.hasFocus():
  // 收到过 CDP 输入的页面即使窗口没有系统焦点也恒为 true
  await expect.poll(focusCalls, { timeout: 10_000 }).toContain(win.url());
  if (await expectOsFocus(app, () => focusedWindow(app), 'main')) expect(await isPageWindowFocused(app, child)).toBe(false);
  await expect.poll(() => win.evaluate(() => document.activeElement instanceof HTMLInputElement)).toBe(true);
  await win.keyboard.type('needle');
  await expect.poll(() => win.evaluate(() => (document.activeElement as HTMLInputElement).value)).toBe('needle');
  await expect(childCm).not.toContainText('needle');
});

// 第 125 轮 B 组审计:从主窗把焦点交给子窗里的编辑器时只做了 DOM 聚焦(renderer 的 window.focus() 不激活原生窗口),系统焦点
// 留在主窗、按键落进大纲 / 资源管理器。BDD 第 3 条。
/** 工作区放 files,启动后双击打开 open(再执行 prepare);把 locate(win) 所在的 dock 组弹出到子窗,关两窗的焦点模拟。 */
async function launchAndPopOut(
  files: Readonly<Record<string, string>>,
  open: string,
  locate: (win: Page) => ReturnType<Page['locator']>,
  prepare?: (win: Page) => Promise<unknown>,
  /** 启动前写 userData(如第三方插件)。 */
  seed?: (ud: string, ws: string) => void,
): Promise<{ app: ElectronApplication; win: Page; child: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui402-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui402-ws-'));
  dirs.push(ud, ws);
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(ws, name), text);
  seedExplorerJson(ud, { root: ws });
  seed?.(ud, ws);
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, open);
  await expect(editorRoots(win).first().locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await prepare?.(win);
  await expect(locate(win)).toBeVisible({ timeout: 10_000 });
  await locate(win).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await disableFocusEmulation(win);
  await disableFocusEmulation(child);
  return { app, win, child, ws };
}

const focusMain = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('popout=1'))?.focus();
  });

// 第 151 轮:⇧⌘F 带入的内容取触发它的窗口(VSCode 取获焦窗口的活动编辑器)。此前从子窗触发仍读主窗残留焦点所在的查找框:
// 带入主窗查找词并打开正则。
test('子窗获焦时 ⇧⌘F:带入子窗编辑器选区,不带入主窗查找框的查找词与正则选项', async () => {
  test.setTimeout(120_000);
  const { app, win, child } = await setup();
  await focusMain(app);
  await editorRoots(win).first().locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+KeyF');
  const find = win.locator('.cm-search [name="search"]');
  await expect(find).toBeActiveElement();
  await win.keyboard.type('mainword');
  await win.keyboard.press(mac ? 'Meta+Alt+KeyR' : 'Alt+KeyR');
  await win.keyboard.press('ControlOrMeta+A');
  await expect(find).toBeActiveElement();

  await focusPopout(app);
  const childCm = editorRoots(child).locator('.cm-content');
  await childCm.locator('.cm-line').first().click();
  // 「export const child = 2;」:行首后选中第 3 个单词 child
  await child.keyboard.press(mac ? 'Meta+ArrowLeft' : 'Home');
  for (let i = 0; i < 3; i++) await child.keyboard.press(mac ? 'Alt+ArrowRight' : 'Control+ArrowRight');
  await child.keyboard.press(mac ? 'Alt+Shift+ArrowLeft' : 'Control+Shift+ArrowLeft');
  await expect.poll(() => child.evaluate(() => document.getSelection()?.toString())).toBe('child');

  await clickMenuInPopout(app, EDIT, 'workbench.action.findInFiles', true);
  const panel = win.locator('[data-testid=search-panel]');
  const input = panel.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toHaveValue('child', { timeout: 10_000 });
  await expect(panel.getByRole('button', { name: /^(使用正则表达式|Use Regular Expression|정규식 사용)$/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('主窗获焦时大纲双击子窗编辑器里的标题 → 选中该节并激活子窗;单击只定位不激活', async () => {
  test.setTimeout(120_000);
  // 唯一的编辑器组弹出到子窗:主窗大纲显示子窗编辑器的标题
  const { app, win, child } = await launchAndPopOut(
    { 'yak-notes.md': '# Yak\n\n## Section 1\n\none\n\n## Section 2\n\ntwo\n' },
    'yak-notes.md',
    (page) => editorRoots(page).first(),
  );
  const OUTLINE = /^(大纲|Outline|개요)$/;
  const popoutFocusCalls = async (calls: () => Promise<string[]>) => (await calls()).filter((url) => url.includes('popout=1'));
  await expect(editorRoots(child).locator('.cm-content')).toContainText('Section 2', { timeout: 10_000 });

  await focusMain(app);
  await expectOsFocus(app, () => focusedWindow(app), 'main');
  const calls = await recordWindowFocusCalls(app);
  const header = win.getByRole('button', { name: OUTLINE });
  if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
  const tree = win.getByRole('tree', { name: OUTLINE });
  const item = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  await expect(item('Section 2')).toBeVisible({ timeout: 10_000 });

  // 单击:只定位(焦点留在大纲),不激活子窗
  await item('Section 1').click();
  await expect(child.locator('.cm-activeLine')).toContainText('## Section 1');
  await win.waitForTimeout(300);
  expect(await popoutFocusCalls(calls)).toEqual([]);

  // 双击:子窗编辑器选中该节(VSCode documentSymbolsOutline.reveal(select) 选中 symbol.range)并获焦,子窗成为系统焦点窗口
  await item('Section 2').dblclick();
  await expect.poll(() => child.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
  await expect.poll(() => child.evaluate(() => document.getSelection()?.toString() ?? '')).toMatch(/^## Section 2\s+two/);
  await expect.poll(() => popoutFocusCalls(calls), { timeout: 10_000 }).not.toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'popout');
});

// 第 125 轮 B 组审计问题 4:子窗里欢迎页「新建文本文件」按 popout-open-target 落在主窗(已登记),此前子窗无反应、键盘无处可去。
test('子窗欢迎页「新建文本文件」→ 新文件开在主窗,主窗被激活且新编辑器获焦', async () => {
  test.setTimeout(120_000);
  const NEW_TEXT_FILE = /^(新建文本文件|New Text File|새 텍스트 파일)/; // 名称后带快捷键
  // 欢迎页所在的组弹出到子窗
  const { app, win, child } = await launchAndPopOut(
    { 'main-file.ts': 'export const main = 1;\n' },
    'main-file.ts',
    (page) => page.locator('[data-welcome-page]'),
    (page) => page.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.openWalkthrough')),
  );
  const start = child.getByRole('button', { name: NEW_TEXT_FILE });
  await expect(start).toBeVisible({ timeout: 10_000 });
  await focusPopout(app);
  const popoutFocused = await expectOsFocus(app, () => focusedWindow(app), 'popout');
  const calls = await recordWindowFocusCalls(app);
  await start.click();
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') != null), { timeout: 10_000 }).toBe(true);
  if (!popoutFocused) return markFocusUnverified(NO_OS_FOCUS_ACTIVATION);
  await expect.poll(async () => (await calls()).filter((url) => !url.includes('popout=1')), { timeout: 10_000 }).not.toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'main');
});

// 第 126 轮 A1 复审(BDD 第 4 条):只有用户发起才激活窗口。插件(第三方,真实 PluginManager 加载)经 setTimeout 显示输出面板 /
// 带行号打开文件 → 不把子窗顶到前台;搜索结果双击(用户)→ 激活编辑器所在窗口。
const PROBE = 'com.e2e.focusprobe';
const PROBE_MAIN = `const { Plugin } = globalThis.co;
export default class FocusProbe extends Plugin {
  onload() {
    this.app.output.appendLine('focus probe ready');
    globalThis.__e2eProbe = {
      show: () => this.app.output.show(),
      exec: (id) => this.app.commands.execute(id),
      // 已持久化的 scope 在首次 requestScope 时水合,覆盖 → 静默授予(不弹窗)
      open: async (dir, file, line) => {
        if ((await this.app.fs.requestScope([{ path: dir, mode: 'r' }])) !== 'grant') return { ok: false, code: 'SCOPE' };
        return this.app.editor.openFile(file, { line });
      },
    };
  }
}
`;
/** 第三方插件 PROBE:已授权 fs、可读工作区(授权记录直接写进 userData,省去两次授权弹窗)。 */
function seedProbe(ud: string, ws: string): void {
  const plugins = path.join(ud, 'plugins');
  mkdirSync(path.join(plugins, PROBE), { recursive: true });
  writeFileSync(
    path.join(plugins, PROBE, 'manifest.json'),
    JSON.stringify({ id: PROBE, name: 'Focus Probe', version: '1.0.0', permissions: ['fs'] }),
  );
  writeFileSync(path.join(plugins, PROBE, 'main.js'), PROBE_MAIN);
  writeFileSync(path.join(plugins, '_enabled.json'), JSON.stringify([PROBE]));
  writeFileSync(path.join(plugins, '_permissions.json'), JSON.stringify({ [PROBE]: [{ permission: 'fs', granted: true, decidedAt: 1 }] }));
  // 持久化的 scope 是 canonical 路径(产品只写 realpath 后的路径);tmpdir() 经符号链接(macOS /var → /private/var、/tmp →
  // /private/tmp)时直接写 ws 水合后不覆盖请求的 canonical 路径 → 弹授权框,open() 一直挂到用例超时。
  writeFileSync(path.join(plugins, '_plugin-path-scopes.json'), JSON.stringify({ [PROBE]: [{ path: realpathSync(ws), mode: 'r' }] }));
}
type Probe = { show(): void; exec(id: string): Promise<void>; open(dir: string, file: string, line: number): Promise<{ ok: boolean; lineApplied?: boolean }> };
const probe = (page: Page) => page.waitForFunction(() => (globalThis as { __e2eProbe?: unknown }).__e2eProbe !== undefined);

test('插件 setTimeout 里 app.output.show()(输出面板在子窗,主窗获焦)→ 显示插件通道,不激活子窗;用户「显示输出」→ 激活', async () => {
  test.setTimeout(120_000);
  const { app, win, child } = await launchAndPopOut(
    { 'main-file.ts': 'export const main = 1;\n' },
    'main-file.ts',
    (page) => page.locator('[data-output-channel-picker]'),
    async (page) => {
      await waitForTestHooks(page);
      await page.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
    },
    seedProbe,
  );
  await probe(win);
  await expect(child.locator('[data-output-channel-picker]')).toBeVisible({ timeout: 10_000 });
  await focusMain(app);
  await expectOsFocus(app, () => focusedWindow(app), 'main');
  const calls = await recordWindowFocusCalls(app);
  const moveTops = await recordMoveTopCalls(app);
  await win.evaluate(() => {
    setTimeout(() => (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe.show(), 0);
  });
  await expect(child.locator(`[data-output-channel="plugin:${PROBE}"]`)).toContainText('focus probe ready', { timeout: 10_000 });
  await win.waitForTimeout(500);
  expect(await calls()).toEqual([]);
  expect(await moveTops()).toEqual([]); // 视图不动窗口(VSCode outputChannel.show → openView 不调 hostService)
  await expectOsFocus(app, () => focusedWindow(app), 'main', 2_000);

  // 对照:用户命令(同一面板、同一窗口状态)照旧激活子窗
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
  await expect.poll(async () => (await calls()).filter((url) => url.includes('popout=1')), { timeout: 10_000 }).not.toEqual([]);
});

/** 记录此后应用对窗口调用的 BrowserWindow#moveTop(窗口 URL),返回读取函数;照常执行。 */
async function recordMoveTopCalls(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { __e2eMoveTop?: string[]; __e2eMoveTopHooked?: boolean };
    g.__e2eMoveTop = [];
    if (g.__e2eMoveTopHooked) return;
    g.__e2eMoveTopHooked = true;
    const proto = BrowserWindow.prototype as unknown as { moveTop: (this: Electron.BrowserWindow) => void };
    const orig = proto.moveTop;
    proto.moveTop = function (this: Electron.BrowserWindow) {
      g.__e2eMoveTop?.push(this.webContents.getURL());
      return orig.call(this);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { __e2eMoveTop?: string[] }).__e2eMoveTop ?? []);
}

// VSCode 扩展 showTextDocument → openEditor → editorPart.activateGroup → hostService.moveTop:编辑器所在窗口移到最上层,系统焦点
// 窗口不变(BDD 第 4 条)。
test('插件 app.editor.openFile 带行号(编辑器在主窗,子窗获焦)→ 主窗编辑器定位并获 DOM 焦点,主窗只移到最上层(moveTop),不激活', async () => {
  test.setTimeout(120_000);
  // 输出面板所在的组弹出到子窗(子窗里没有编辑器组:打开落在主窗的活动编辑器组,见 popout-open-target)
  const { app, win, child, ws } = await launchAndPopOut(
    { 'probe-target.ts': 'export const first = 1;\nexport const second = 2;\n' },
    'probe-target.ts',
    (page) => page.locator('[data-output-channel-picker]'),
    async (page) => {
      await waitForTestHooks(page);
      await page.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
    },
    seedProbe,
  );
  await probe(win);
  await expect(child.locator('[data-output-channel-picker]')).toBeVisible({ timeout: 10_000 });
  await expect(editorRoots(child)).toHaveCount(0);
  await expect(editorRoots(win).locator('.cm-content')).toContainText('second', { timeout: 10_000 });
  await focusPopout(app);
  const popoutFocused = await expectOsFocus(app, () => focusedWindow(app), 'popout');
  const calls = await recordWindowFocusCalls(app);
  const moveTops = await recordMoveTopCalls(app);
  const result = await win.evaluate(
    async ([dir, file]) => JSON.stringify(await (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe.open(dir!, file!, 2)),
    [ws, path.join(ws, 'probe-target.ts')],
  );
  expect(JSON.parse(result)).toEqual({ ok: true, lineApplied: true });
  await expect(win.locator('.cm-activeLine')).toContainText('export const second');
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
  const isMain = (url: string) => !url.includes('popout=1');
  if (!popoutFocused) {
    await win.waitForTimeout(500);
    expect(await calls()).toEqual([]);
    return markFocusUnverified(NO_OS_FOCUS_ACTIVATION);
  }
  await expect.poll(async () => (await moveTops()).map(isMain), { timeout: 10_000 }).toEqual([true]);
  await win.waitForTimeout(500);
  expect(await calls()).toEqual([]);
  expect((await moveTops()).map(isMain)).toEqual([true]);
  await expectOsFocus(app, () => focusedWindow(app), 'popout', 2_000);
});

test('搜索面板在子窗、子窗获焦:双击结果 → 主窗编辑器定位获焦,主窗被激活;单击(只定位)→ 不激活', async () => {
  test.setTimeout(120_000);
  const QUERY = /^(搜索|Search|검색)$/;
  const { app, win, child } = await launchAndPopOut(
    { 'main-file.ts': 'export const main = 1;\n', 'zz-needle.ts': 'const a = 0;\nexport const needle = 7;\n' },
    'main-file.ts',
    (page) => page.locator('[data-testid=search-panel]'),
    async (page) => {
      await waitForTestHooks(page);
      await page.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.findInFiles'));
    },
  );
  await child.getByRole('textbox', { name: QUERY }).fill('needle');
  const rows = child.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ }).getByRole('treeitem');
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  await focusPopout(app);
  const popoutFocused = await expectOsFocus(app, () => focusedWindow(app), 'popout');
  const calls = await recordWindowFocusCalls(app);
  const mainCalls = async () => (await calls()).filter((url) => !url.includes('popout=1'));

  await rows.nth(1).click();
  await expect(win.locator('.cm-activeLine')).toContainText('export const needle', { timeout: 10_000 });
  await win.waitForTimeout(500);
  expect(await mainCalls()).toEqual([]);

  await rows.nth(1).dblclick();
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') != null), { timeout: 10_000 }).toBe(true);
  if (!popoutFocused) return markFocusUnverified(NO_OS_FOCUS_ACTIVATION);
  await expect.poll(mainCalls, { timeout: 10_000 }).not.toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'main');
});

// 第 127 轮 A1 复审(BDD 第 4 条):withoutWindowActivation 只覆盖同步段 —— 插件执行的后退在 await(等视图 / 加载 scrollToLine)之后
// 聚焦子窗编辑器,此前按用户来源激活了子窗,主窗正在打的字落进子窗。
test('插件 commands.execute 后退(上一位置在子窗编辑器,主窗获焦)→ 子窗编辑器获 DOM 焦点、子窗只 moveTop 不激活;用户 ⌃- → 激活子窗', async () => {
  test.setTimeout(120_000);
  const { app, win, child } = await launchAndPopOut(
    { 'main-file.ts': 'export const main = 1;\n', 'child-file.ts': 'export const child = 2;\n' },
    'main-file.ts',
    (page) => editorRoots(page).nth(1),
    async (page) => {
      // ⌘\ 拆出第二组开 child-file.ts(随后弹出到子窗)
      await editorRoots(page).first().locator('.cm-content').click();
      await page.keyboard.press('ControlOrMeta+Backslash');
      await expect(editorRoots(page)).toHaveCount(2, { timeout: 10_000 });
      await openTreeItem(page, /^child-file\.ts$/);
      await expect(editorRoots(page).nth(1).locator('.cm-content')).toContainText('export const child', { timeout: 10_000 });
      // 点进去:这条导航记录带光标,后退时先等视图、加载 scrollToLine 恢复光标(await 之后才聚焦)
      await editorRoots(page).nth(1).locator('.cm-content').click();
    },
    seedProbe,
  );
  await probe(win);
  await expect(editorRoots(child).locator('.cm-content')).toContainText('export const child', { timeout: 10_000 });
  const popoutEditorFocused = () => child.evaluate(() => document.activeElement?.closest('.cm-editor') != null);
  const isPopout = (url: string) => url.includes('popout=1');
  /** 主窗获焦,点进主窗编辑器:导航栈 … 子窗 child-file → 主窗 main-file(当前)。 */
  const typingInMain = async () => {
    await focusMain(app);
    await expectOsFocus(app, () => focusedWindow(app), 'main');
    await editorRoots(win).locator('.cm-content').click();
    await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
    // 各窗口文档各自保留焦点元素:清掉子窗里的,之后据它判断子窗编辑器是否被聚焦
    await child.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(popoutEditorFocused).toBe(false);
  };

  await typingInMain();
  const calls = await recordWindowFocusCalls(app);
  const moveTops = await recordMoveTopCalls(app);
  await win.evaluate(() => (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe.exec('workbench.action.navigateBack'));
  await expect.poll(popoutEditorFocused, { timeout: 10_000 }).toBe(true);
  await expect.poll(async () => (await moveTops()).map(isPopout), { timeout: 10_000 }).toEqual([true]);
  await win.waitForTimeout(500);
  expect(await calls()).toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'main', 2_000);

  // 对照:用户在主窗按 ⌃- / Alt+←(同一栈、同一窗口状态)→ 激活子窗
  await typingInMain();
  await recordWindowFocusCalls(app);
  await win.keyboard.press(process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft');
  await expect.poll(popoutEditorFocused, { timeout: 10_000 }).toBe(true);
  await expect.poll(async () => (await calls()).filter(isPopout), { timeout: 10_000 }).not.toEqual([]);
  await expectOsFocus(app, () => focusedWindow(app), 'popout');
});

// 第 141 轮 A1(BDD 第 4 条):插件执行「新建终端」/「运行活动文件」(无运行中终端时新建),create 应答与会话推送都在 await 之后,
// 新终端加入时已不在 withoutWindowActivation 里 → 此前按用户来源激活主窗(主窗最小化时 restore + focus,抢走子窗焦点)。
// 主窗最小化用 isMinimized 桩模拟,restore / focus / moveTop 只记录不执行(不打扰本机桌面)。
test('主窗最小化、子窗获焦:插件 setTimeout 执行运行活动文件 / 新建终端 / 并发新建两个 → 新终端在主窗获焦,不还原不激活主窗;用户按键新建 → 还原并激活', async () => {
  test.setTimeout(150_000);
  const { app, win, child } = await launchAndPopOut(
    { 'main-file.ts': 'export const main = 1;\n', 'child-file.txt': 'not a script\n' },
    'main-file.ts',
    (page) => editorRoots(page).nth(1),
    async (page) => {
      await editorRoots(page).first().locator('.cm-content').click();
      await page.keyboard.press('ControlOrMeta+Backslash');
      await expect(editorRoots(page)).toHaveCount(2, { timeout: 10_000 });
      await openTreeItem(page, /^child-file\.txt$/);
      await expect(editorRoots(page).nth(1).locator('.cm-content')).toContainText('not a script', { timeout: 10_000 });
    },
    seedProbe,
  );
  await probe(win);
  await expect(editorRoots(child).locator('.cm-content')).toContainText('not a script', { timeout: 10_000 });
  const terminalTabs = win.locator('[role=tab][data-panel-id^="terminal-"]');
  await expect(terminalTabs).toHaveCount(0);
  await focusPopout(app);
  const popoutFocused = await expectOsFocus(app, () => focusedWindow(app), 'popout');
  await editorRoots(child).locator('.cm-content').click();
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { __e2eWin: string[]; __e2eWinOrig: Record<string, unknown> };
    g.__e2eWin = [];
    const proto = BrowserWindow.prototype as unknown as Record<string, unknown>;
    g.__e2eWinOrig = Object.fromEntries(['isMinimized', 'restore', 'focus', 'moveTop'].map((k) => [k, proto[k]]));
    const kind = (w: Electron.BrowserWindow) => (w.webContents.getURL().includes('popout=1') ? 'popout' : 'main');
    const origIsMinimized = g.__e2eWinOrig.isMinimized as (this: Electron.BrowserWindow) => boolean;
    proto.isMinimized = function (this: Electron.BrowserWindow) {
      return kind(this) === 'main' ? true : origIsMinimized.call(this);
    };
    for (const name of ['restore', 'focus', 'moveTop'] as const) {
      proto[name] = function (this: Electron.BrowserWindow) {
        // canAppTakeOsFocus 的探测窗口不加载页面(URL 为空),照常执行、不计入
        if (this.webContents.getURL() === '') return (g.__e2eWinOrig[name] as (this: Electron.BrowserWindow) => void).call(this);
        g.__e2eWin.push(`${name}:${kind(this)}`);
      };
    }
  });
  const calls = () => app.evaluate(() => (globalThis as unknown as { __e2eWin: string[] }).__e2eWin);
  const xtermFocusedInMain = () => win.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea') ?? false);
  try {
    // 插件运行活动文件(子窗编辑器里的 child-file.txt;没有终端 → 新建)
    await win.evaluate(() => {
      setTimeout(() => void (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe.exec('workbench.action.terminal.runActiveFile'), 0);
    });
    await expect(terminalTabs).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(xtermFocusedInMain, { timeout: 10_000 }).toBe(true);
    // 插件新建终端
    await win.evaluate(() => {
      setTimeout(() => void (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe.exec('terminal.new'), 0);
    });
    await expect(terminalTabs).toHaveCount(2, { timeout: 15_000 });
    // 第 142 轮 A2:插件并发新建两个终端(登记此前只有一个槽位,后一次覆盖前一次 → 其中一个激活主窗)
    await win.evaluate(() => {
      setTimeout(() => {
        const p = (globalThis as unknown as { __e2eProbe: Probe }).__e2eProbe;
        void Promise.all([p.exec('terminal.new'), p.exec('terminal.new')]);
      }, 0);
    });
    await expect(terminalTabs).toHaveCount(4, { timeout: 15_000 });
    await win.waitForTimeout(500);
    expect(await calls()).toEqual([]);

    // 对照:用户在子窗按新建终端的键(菜单 accelerator,同一窗口状态)→ 主窗先还原再激活。只在子窗此刻仍有系统焦点时可验证
    //(期间别的应用抢走前台 → 用户路径同样不激活)
    if (!popoutFocused || !(await expectOsFocus(app, () => focusedWindow(app), 'popout', 2_000))) {
      markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证用户新建终端激活主窗(插件路径的无调用断言因此也无鉴别力)');
      return;
    }
    const items = await snapshot(app);
    const top = items.findIndex((m) => (m.submenu ?? []).some((s) => s.id === 'terminal.new'));
    await clickMenuInPopout(app, top, 'terminal.new', true);
    await expect(terminalTabs).toHaveCount(5, { timeout: 15_000 });
    await expect.poll(calls, { timeout: 10_000 }).toEqual(['restore:main', 'focus:main']);
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as { __e2eWinOrig: Record<string, unknown> };
      Object.assign(BrowserWindow.prototype, g.__e2eWinOrig);
    });
  }
});
