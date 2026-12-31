// 应用菜单栏补全(BDD: src/__tests__/app-menu-bar/)。E2E 模式下应用菜单为 null,经 main 的 e2e 钩子(__continuoAppMenu,仅
// CONTINUO_E2E=1)读同一份模板、按路径调用菜单项的 click(与真实点击同一路径:sendMenuCommand → 获焦窗口的主窗 renderer)。
// 1. 菜单结构 + accelerator 跟随改键 / 解绑(renderer 推送生效键位,只显示 registerAccelerator: false)
// 2. 帮助 → 键盘快捷方式参考:打开设置的快捷键页,焦点在该页搜索框
// 3. 编辑 → 切换行注释:焦点不在编辑器也作用于活动文本编辑器(同命令面板);popout 子窗获焦 → 作用于子窗的编辑器,主窗不动
// 4. 编辑 → 撤销 / 重做:文件树聚焦 → 撤销 / 重做文件操作;代码编辑器 / Markdown 编辑聚焦 → 编辑器自己的撤销栈(命令产生的修改、
//    重做都生效;popout 子窗同样);焦点在编辑器 tab / 无文件操作的文件树 → 活动编辑器(侧栏搜索框不被原生撤销)
// 5. 选择 → 全选:代码编辑器里选中整篇(长文件、原选区非空也一样);Markdown 预览只选预览内容;关闭窗口键位来自键位表
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type ElectronApplication, type Page } from '@playwright/test';
import { DOCK_POPOUT, EDITOR_MODE_PREVIEW, editorModeButton, editorTab } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';
import { focusExpect as expect, expectOsFocus, expectPageOsFocus } from './helpers/os-focus';

const KEYBINDINGS_SEARCH = /^(搜索命令名 \/ 分类 \/ 快捷键…|Search commands \/ categories \/ hotkeys…|명령어 \/ 카테고리 \/ 단축키 검색…)$/;

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui100c-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui100c-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'main-file.ts'), 'let main = 1;\n');
  writeFileSync(path.join(ws, 'child-file.ts'), 'let child = 2;\n');
  writeFileSync(path.join(ws, 'note.md'), '# Title\n\npara one\n');
  mkdirSync(path.join(ws, 'src'));
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return { app, win, ws };
}

const snapshot = (app: ElectronApplication): Promise<MenuSnapshotItem[]> =>
  app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());

/** 顶层第 top 个菜单里 id = 命令 id 的菜单项的下标路径(含子菜单)。 */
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

const itemAt = (items: readonly MenuSnapshotItem[], p: readonly number[]): MenuSnapshotItem => {
  let list = items;
  let item: MenuSnapshotItem | undefined;
  for (const i of p) {
    item = list[i];
    list = item?.submenu ?? [];
  }
  return item!;
};

// macOS 撤销 / 重做 / 全选按系统焦点分派:无获焦窗口或页面未获焦 → 交给 Cocoa 响应链(原生面板),不到页面(menu-command.ts
// runEditUndoRedo)。真实点菜单时应用必在前台;e2e 经钩子调用,应用可能不在前台(别的应用在前台、被隐藏)。
// 用到这些菜单项的用例开头(在页面里设焦点之前)先让主窗拿到系统焦点:窗口第一次成为 key window 时 Chromium 没有存下的焦点元素,
// 会把焦点放到页面第一个可聚焦元素(侧栏按钮)上,点菜单前才获焦会丢掉用例设好的编辑器焦点。点这些菜单项前再确认目标窗口获焦。
// 拿不到系统焦点 → 记 annotation 并跳过余下断言(明确原因,而非无关的断言失败)。
const FOCUS_ROUTED: ReadonlySet<string> = new Set(['undo', 'redo', 'selectAll']);
const NO_OS_FOCUS = '应用拿不到系统焦点(别的应用在前台):macOS 菜单撤销 / 重做 / 全选会交给原生响应链,无法验证';

/** 目标窗口有系统焦点且焦点在页面里(runEditUndoRedo 交给页面的条件)。 */
const isMenuTargetFocused = (app: ElectronApplication, winId: number): Promise<boolean> =>
  app.evaluate(({ BrowserWindow }, winId) => {
    const active = BrowserWindow.getFocusedWindow();
    return active?.id === winId && active.webContents.isFocused();
  }, winId);

/** 用例开头:主窗拿到系统焦点(被隐藏则先 app.show();BrowserWindow#focus 不强抢前台),页面也已获焦。非 macOS 不需要。 */
async function focusMainWindowForMenu(app: ElectronApplication, win: Page): Promise<void> {
  if (process.platform !== 'darwin') return;
  const winId = await windowId(app, false);
  // 每次轮询没获焦就再 focus 一次:app.show() 异步取消隐藏,窗口可见之前的 focus() 不生效
  const focusOnce = async (): Promise<boolean> => {
    if ((await isMenuTargetFocused(app, winId)) && (await win.evaluate(() => document.hasFocus()))) return true;
    await app.evaluate(({ app, BrowserWindow }, winId) => {
      if (app.isHidden()) app.show();
      BrowserWindow.fromId(winId)?.focus();
    }, winId);
    return false;
  };
  if (!(await expectOsFocus(app, focusOnce, true, 5_000))) test.skip(true, NO_OS_FOCUS);
}

/** 窗口 id(主窗 / popout 子窗)。 */
const windowId = (app: ElectronApplication, popout: boolean): Promise<number> =>
  app.evaluate(
    ({ BrowserWindow }, popout) =>
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1') === popout)!.id,
    popout,
  );

async function clickMenu(app: ElectronApplication, top: number, id: string, popout = false): Promise<void> {
  const p = pathOf(await snapshot(app), top, id);
  const winId = await windowId(app, popout);
  if (
    process.platform === 'darwin' &&
    FOCUS_ROUTED.has(id) &&
    !(await expectOsFocus(app, () => isMenuTargetFocused(app, winId), true, 5_000))
  ) {
    test.skip(true, NO_OS_FOCUS);
  }
  const ok = await app.evaluate(
    (_e, { p, winId }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(p, winId),
    { p, winId },
  );
  expect(ok).toBe(true);
}

// macOS 顶层:应用 0 / 文件 1 / 编辑 2 / 选择 3 / 显示 4 / 转到 5 / 终端 6 / 窗口 7 / 帮助 8
const EDIT = process.platform === 'darwin' ? 2 : 1;
const SELECTION = process.platform === 'darwin' ? 3 : 2;
const HELP = process.platform === 'darwin' ? 8 : 7;
const FILE = process.platform === 'darwin' ? 1 : 0;

test('菜单结构;accelerator 跟随改键 / 解绑,只显示', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch();
  const top = await snapshot(app);
  expect(top.length).toBe(process.platform === 'darwin' ? 9 : 8);
  expect(top.at(-1)?.role).toBe('help');

  const saveAll = async () => itemAt(await snapshot(app), pathOf(await snapshot(app), FILE, 'workbench.action.files.saveAll'));
  const mod = process.platform === 'darwin' ? 'Command' : 'Ctrl';
  await expect.poll(async () => (await saveAll()).accelerator, { timeout: 15_000 }).toBe(`${mod}+Alt+S`);
  expect((await saveAll()).registerAccelerator).toBe(false);

  await win.evaluate(() => globalThis.__continuoTest!.setHotkey('workbench.action.files.saveAll', 'mod+shift+9'));
  await expect.poll(async () => (await saveAll()).accelerator).toBe(`${mod}+Shift+9`);
  await win.evaluate(() => globalThis.__continuoTest!.setHotkey('workbench.action.files.saveAll', ''));
  await expect.poll(async () => (await saveAll()).accelerator).toBeUndefined();

  // 关闭窗口:默认 ⇧⌘W 来自键位表(此前写死),改键后菜单标注跟随
  const closeWindow = async () =>
    itemAt(await snapshot(app), pathOf(await snapshot(app), FILE, 'workbench.action.closeWindow'));
  await expect.poll(async () => (await closeWindow()).accelerator).toBe(`${mod}+Shift+W`);
  expect((await closeWindow()).registerAccelerator).toBe(false);
  await win.evaluate(() => globalThis.__continuoTest!.setHotkey('workbench.action.closeWindow', 'mod+shift+8'));
  await expect.poll(async () => (await closeWindow()).accelerator).toBe(`${mod}+Shift+8`);
});

test('选择 → 全选:长文件里已有选区时选中整篇(不只已渲染部分),随后输入替换全文', async () => {
  test.setTimeout(90_000);
  const { app, win, ws } = await launch();
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await focusMainWindowForMenu(app, win);
  const file = path.join(ws, 'long.ts');
  writeFileSync(file, Array.from({ length: 3000 }, (_, i) => `const line${i} = ${i};`).join('\n'));
  await openTreeItem(win, /^long\.ts$/);
  const cm = win.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toContainText('const line0 = 0;', { timeout: 10_000 });
  // 先选中第 3–4 行(原选区非空:原生全选只会选中已渲染的行)
  await cm.locator('.cm-line').nth(2).click();
  await win.keyboard.press('Home');
  await win.keyboard.press('Shift+ArrowDown');
  await win.keyboard.press('Shift+ArrowDown');
  await clickMenu(app, SELECTION, 'selectAll');
  // 菜单点击经 main → renderer 异步生效:等选区落成整篇再输入,负载高时提前输入的 Z 会替换掉原选区
  await expect
    .poll(() =>
      cm.evaluate((el) => {
        const { state } = (el as unknown as { cmTile: { root: { view: { state: { doc: { length: number }; selection: { main: { from: number; to: number } } } } } } }).cmTile.root.view;
        return state.selection.main.from === 0 && state.selection.main.to === state.doc.length;
      }),
    )
    .toBe(true);
  await win.keyboard.type('Z');
  await win.keyboard.press('ControlOrMeta+S');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 10_000 }).toBe('Z');
});

test('选择 → 全选:焦点在 Markdown 预览 → 只选中预览内容(不含 编辑 / 源码 / 预览 按钮等界面文字)', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await focusMainWindowForMenu(app, win);
  await openTreeItem(win, /^note\.md$/);
  await editorModeButton(win, EDITOR_MODE_PREVIEW).click();
  const preview = win.locator('main .milkdown .ProseMirror[contenteditable="false"]');
  await expect(preview).toContainText('para one', { timeout: 10_000 });
  await preview.focus();
  await clickMenu(app, SELECTION, 'selectAll');
  await expect.poll(() => win.evaluate(() => document.getSelection()?.toString() ?? '')).toMatch(/^\s*Title\s+para one\s*$/);
});

test('帮助 → 键盘快捷方式参考:打开设置的快捷键页,焦点在该页搜索框', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launch();
  await expect(win.getByRole('treeitem', { name: /^main-file\.ts$/ })).toBeVisible({ timeout: 15_000 });
  await clickMenu(app, HELP, 'workbench.action.openGlobalKeybindings');
  const search = win.getByRole('textbox', { name: KEYBINDINGS_SEARCH });
  await expect(search).toBeVisible({ timeout: 10_000 });
  // 只验页面里的焦点元素:比较 document.activeElement,不看系统焦点(toBeFocused 还要求 document.hasFocus(),机器上别的
  // Electron 应用在前台时为 false;第七十四轮)
  await expect.poll(() => search.evaluate((el) => el === el.ownerDocument.activeElement)).toBe(true);
});

test('编辑 → 切换行注释:作用于获焦窗口的活动文本编辑器;popout 子窗获焦 → 子窗的编辑器,主窗不动', async () => {
  test.setTimeout(120_000);
  const { app, win } = await launch();
  const editors = (page: Page) => page.locator('[data-editor-panel-root]');

  // 主窗:开 main-file.ts,焦点放到资源管理器(不在编辑器里)→ 菜单仍作用于活动编辑器
  await openTreeItem(win, /^main-file\.ts$/);
  const mainCm = editors(win).first().locator('.cm-content');
  await expect(mainCm).toContainText('let main = 1;', { timeout: 10_000 });
  await win.getByRole('treeitem', { name: /^src$/ }).click();
  await clickMenu(app, EDIT, 'editor.action.commentLine');
  await expect(mainCm).toContainText('// let main = 1;');

  // ⌘\ 拆出第二组开 child-file.ts,弹出到子窗
  await mainCm.click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(editors(win)).toHaveCount(2, { timeout: 10_000 });
  await openTreeItem(win, /^child-file\.ts$/);
  await expect(editors(win).nth(1).locator('.cm-content')).toContainText('let child = 2;', { timeout: 10_000 });
  await editors(win).nth(1).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  const childCm = editors(child).locator('.cm-content');
  await expect(childCm).toContainText('let child = 2;', { timeout: 10_000 });

  // 关掉焦点模拟,真正切到子窗(主窗活动编辑器仍是 main-file.ts)
  for (const page of [win, child]) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
  });
  // 下面的菜单命令都作用于获焦窗口:应用拿不到系统焦点(别的应用在前台,已记 annotation)时没法验证,到此为止(前面的断言已跑完)
  if (!(await expectPageOsFocus(app, child))) return;

  await clickMenu(app, EDIT, 'editor.action.commentLine', true);
  await expect(childCm).toContainText('// let child = 2;');
  await expect(mainCm).toContainText('// let main = 1;');
  await expect(mainCm).not.toContainText('// // let main');

  // 子窗编辑器聚焦 → 菜单撤销 / 重做作用于子窗编辑器自己的撤销栈,主窗不动
  await childCm.click();
  await clickMenu(app, EDIT, 'undo', true);
  await expect(childCm.locator('.cm-line').first()).toHaveText('let child = 2;', { timeout: 5_000 });
  await clickMenu(app, EDIT, 'redo', true);
  await expect(childCm).toContainText('// let child = 2;', { timeout: 5_000 });
  await expect(mainCm).toContainText('// let main = 1;');
});

test('编辑 → 撤销 / 重做:Markdown 编辑模式里撤销输入后可重做', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await focusMainWindowForMenu(app, win);
  await openTreeItem(win, /^note\.md$/);
  await win.locator('main').getByRole('radio', { name: /^(编辑|Edit|편집)$/ }).first().click();
  const para = win.locator('[data-editor-panel-root] .ProseMirror p').first();
  await expect(para).toHaveText('para one', { timeout: 10_000 });
  await para.click();
  await win.keyboard.press('End');
  await win.keyboard.type(' abc');
  await expect(para).toHaveText('para one abc');
  await clickMenu(app, EDIT, 'undo');
  await expect(para).toHaveText('para one', { timeout: 5_000 });
  await clickMenu(app, EDIT, 'redo');
  await expect(para).toHaveText('para one abc', { timeout: 5_000 });
});

// VSCode EditorOrNativeTextInputCommand:焦点不在编辑器也不在输入框 → 转给活动编辑器;不对没有焦点的输入框做原生撤销
test('编辑 → 撤销 / 重做:焦点在编辑器 tab / 无文件操作的文件树 → 撤销活动编辑器,侧栏搜索框不变', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await focusMainWindowForMenu(app, win);
  await openTreeItem(win, /^main-file\.ts$/);
  const cm = win.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toContainText('let main = 1;', { timeout: 10_000 });
  await cm.click();
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('zzz');
  await expect(cm).toContainText('zzz');
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  const search = win.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(search).toBeFocused({ timeout: 10_000 });
  await win.keyboard.type('needle');
  await expect(search).toHaveValue('needle');

  await editorTab(win, 'main-file.ts').focus();
  await clickMenu(app, EDIT, 'undo');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('needle');
  await expect(cm).toBeActiveElement();

  await win.keyboard.press('ControlOrMeta+Shift+KeyE');
  const row = win.getByRole('treeitem', { name: /^child-file\.ts$/ });
  await row.focus();
  await clickMenu(app, EDIT, 'redo');
  await expect(cm).toContainText('zzz', { timeout: 5_000 });
  await expect(search).toHaveValue('needle');
});

test('编辑 → 撤销 / 重做:文件树聚焦时撤销 / 重做文件操作;代码编辑器里照旧撤销输入', async () => {
  test.setTimeout(90_000);
  const { app, win, ws } = await launch();
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await focusMainWindowForMenu(app, win);
  const exists = (p: string) => existsSync(p);

  // 代码编辑器:打开后还没打字,只做命令修改(切换行注释)→ 菜单撤销撤掉它(Chromium 原生撤销栈里没有命令修改);
  // 再输入 → 菜单撤销撤掉输入 → 菜单重做找回(都走 CodeMirror 自己的撤销栈)
  await openTreeItem(win, /^main-file\.ts$/);
  const cm = win.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toContainText('let main = 1;', { timeout: 10_000 });
  await cm.click();
  await win.keyboard.press('ControlOrMeta+Home');
  await clickMenu(app, EDIT, 'editor.action.commentLine');
  await expect(cm).toContainText('// let main = 1;');
  await clickMenu(app, EDIT, 'undo');
  await expect(cm.locator('.cm-line').first()).toHaveText('let main = 1;', { timeout: 5_000 });
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('zzz');
  await expect(cm).toContainText('zzz');
  await clickMenu(app, EDIT, 'undo');
  await expect(cm).not.toContainText('zzz', { timeout: 5_000 });
  await clickMenu(app, EDIT, 'redo');
  await expect(cm).toContainText('zzz', { timeout: 5_000 });

  // 文件树:改名后焦点在树里,点菜单撤销 → 改名撤销,重做 → 再改回
  const child = win.getByRole('treeitem', { name: /^child-file\.ts$/ });
  await child.click();
  await child.press('F2');
  const input = win.locator('[role=treeitem] input');
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.fill('renamed-child.ts');
  await input.press('Enter');
  const renamed = path.join(ws, 'renamed-child.ts');
  await expect.poll(() => exists(renamed)).toBe(true);
  await win.getByRole('treeitem', { name: /^renamed-child\.ts$/ }).click();
  await clickMenu(app, EDIT, 'undo');
  await expect.poll(() => exists(path.join(ws, 'child-file.ts'))).toBe(true);
  expect(existsSync(renamed)).toBe(false);
  await clickMenu(app, EDIT, 'redo');
  await expect.poll(() => exists(renamed)).toBe(true);
});
