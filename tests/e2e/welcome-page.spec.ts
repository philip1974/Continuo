// 欢迎页(BDD: src/__tests__/welcome-page/)。e2e 启动助手默认跳过欢迎页(CONTINUO_E2E_SKIP_WELCOME=1,同 VSCode --skip-welcome),
// 本文件设为 '0' 走真实启动判断:
// 1. 全新数据目录首次启动显示欢迎页;「开始」各项执行对应命令(原生对话框换成桩);取消「启动时显示欢迎页」→ 写设置,重启不再显示;
//    「帮助: 欢迎」(帮助菜单)重新打开
// 2. 「最近」列出最近文件夹(不含当前文件夹),单击在本窗口打开
// 3. 有恢复的编辑器 tab 时不显示;退出时开着的欢迎页不进布局、不被恢复成空白面板
// 4. 布局只恢复出搜索面板(视图,不是编辑器)时重启仍显示欢迎页
// 5. 欢迎页开着时重新加载窗口 → 仍在;关掉后重新加载 → 不出现
// 6. 渲染进程崩溃「重新打开」按新启动判断(含此前有被导航守卫拦下的导航)
// 「复制 MCP 配置」会写系统剪贴板,这里不点(单测覆盖其接线)。
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { waitForAppReady } from './helpers/app-ready';
import { seedExplorerJson } from './helpers/seed-explorer';
import { editorTab } from './helpers/editor';
import { readUserSettingsFile } from './helpers/user-settings-file';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';

const WELCOME_TAB = /^(欢迎|Welcome|시작)/;
const UNTITLED_1 = /^(Untitled-1|无标题-1|제목 없음-1)/;
const SHOW_ON_STARTUP = /^(启动时显示欢迎页|Show welcome page on startup|시작 시 시작 페이지 표시)$/;
const HELP = process.platform === 'darwin' ? 8 : 7;

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

async function launch(ud: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud, { env: { CONTINUO_E2E_SKIP_WELCOME: '0' } });
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForAppReady(win);
  return { app, win };
}

async function close(app: ElectronApplication): Promise<void> {
  apps.splice(apps.indexOf(app), 1);
  await closeDiscardingUnsaved(app);
}

const welcome = (win: Page) => win.locator('[data-welcome-page]');
const welcomeTab = (win: Page) => win.locator('.dv-tab', { hasText: WELCOME_TAB });

/** 启动完成后再等一会:欢迎页在会话恢复完成后才打开,断言「没有」前给它出现的机会。 */
async function expectNoWelcome(win: Page): Promise<void> {
  await expect(win.locator('footer[data-statusbar]')).toBeVisible();
  await win.waitForTimeout(1500);
  await expect(welcome(win)).toHaveCount(0);
  await expect(welcomeTab(win)).toHaveCount(0);
}

async function clickHelpWelcome(app: ElectronApplication): Promise<void> {
  const top = await app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());
  const help: readonly MenuSnapshotItem[] = top[HELP]!.submenu ?? [];
  const index = help.findIndex((m) => m.id === 'workbench.action.openWalkthrough');
  expect(index).toBe(0);
  const winId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  const ok = await app.evaluate(
    (_e, { p, winId }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(p, winId),
    { p: [HELP, index], winId },
  );
  expect(ok).toBe(true);
}

test('首次启动显示欢迎页;开始各项执行命令;取消「启动时显示」后重启不显示;「帮助: 欢迎」重新打开', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui238-ud-');
  const ws = tempDir('ui238-ws-');
  writeFileSync(path.join(ws, 'README.md'), '# welcome ws\n');

  let { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await expect(welcomeTab(win)).toHaveCount(1);
  await expect(welcome(win).getByRole('heading', { level: 1 })).toHaveText('Continuo');
  // 全新数据目录没有最近文件夹
  await expect(welcome(win).locator('[data-welcome-recent]')).toHaveCount(0);
  // 开始各项名称截断时悬停看全文:名称上 title = 全文
  const startLabels = await welcome(win)
    .locator('[data-welcome-start] .truncate')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('title'), el.textContent]));
  expect(startLabels.length).toBeGreaterThan(0);
  for (const [title, text] of startLabels) expect(title).toBe(text);

  // 打开文件夹…(对话框桩)→ 资源管理器显示该文件夹
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, ws);
  await welcome(win).locator('[data-welcome-start="open-folder"]').click();
  await expect(win.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 10_000 });

  // 新建文本文件 → 无标题 tab
  await welcomeTab(win).click();
  await welcome(win).locator('[data-welcome-start="new-file"]').click();
  await expect(editorTab(win, UNTITLED_1)).toBeVisible({ timeout: 10_000 });

  // 取消「启动时显示欢迎页」→ 设置写盘
  await welcomeTab(win).click();
  const sw = welcome(win).getByRole('switch', { name: SHOW_ON_STARTUP });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => readUserSettingsFile(ud)?.['workbench.startupEditor']).toBe('none');

  // 重启(编辑器 tab 都关掉:无标题 tab 不保存)→ 不显示欢迎页
  await close(app);
  ({ app, win } = await launch(ud));
  await expectNoWelcome(win);

  // 帮助 → 欢迎:重新打开,开关反映设置(未勾选)
  await clickHelpWelcome(app);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await expect(welcome(win).getByRole('switch', { name: SHOW_ON_STARTUP })).toHaveAttribute('aria-checked', 'false');
  // 再执行一次:激活已有的,不重复
  await clickHelpWelcome(app);
  await expect(welcomeTab(win)).toHaveCount(1);
});

test('「最近」列出最近文件夹(不含当前文件夹),单击在本窗口打开', async () => {
  test.setTimeout(60_000);
  const ud = tempDir('ui238-ud-');
  const a = tempDir('ui238-ra-');
  const b = tempDir('ui238-rb-');
  writeFileSync(path.join(b, 'from-b.txt'), 'b\n');
  seedExplorerJson(ud, { root: a, recentRoots: [a, b] });

  const { win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  const recents = welcome(win).locator('[data-welcome-recent]');
  await expect(recents).toHaveCount(1);
  await expect(recents.first()).toHaveAttribute('title', b);
  await expect(welcome(win).locator('[data-welcome-more-recent]')).toBeVisible();
  await recents.first().click();
  await expect(win.getByRole('treeitem', { name: /^from-b\.txt$/ })).toBeVisible({ timeout: 10_000 });
  // 切到 b 后列表换成 a
  await expect(recents).toHaveCount(1);
  await expect(recents.first()).toHaveAttribute('title', a);
});

// VSCode gettingStarted.ts:先排除当前文件夹再取 5 个。此前存储上限 5 含当前文件夹,打开最近项后只剩 4 个
test('「最近」打开其中一个文件夹后仍列 5 个(不含当前文件夹)', async () => {
  test.setTimeout(60_000);
  const ud = tempDir('ui788-ud-');
  const f = [1, 2, 3, 4, 5, 6].map((i) => tempDir(`ui788-r${i}-`));
  writeFileSync(path.join(f[3]!, 'from-4.txt'), '4\n');
  seedExplorerJson(ud, { root: f[0]!, recentRoots: f });

  const { win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  const recents = welcome(win).locator('[data-welcome-recent]');
  await expect(recents).toHaveCount(5);
  await welcome(win).locator(`[data-welcome-recent][title="${f[3]}"]`).click();
  await expect(win.getByRole('treeitem', { name: /^from-4\.txt$/ })).toBeVisible({ timeout: 10_000 });
  await expect(recents).toHaveCount(5);
  const titles = await recents.evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  expect(titles).toEqual([f[0], f[1], f[2], f[4], f[5]]);
});

test('「最近」Enter 已不存在的文件夹 → 确认删除后焦点移到原位置的下一项', async () => {
  test.setTimeout(60_000);
  const ud = tempDir('ui628-ud-');
  const a = tempDir('ui628-ra-');
  const b = tempDir('ui628-rb-');
  const c = tempDir('ui628-rc-');
  const cur = tempDir('ui628-cur-');
  const gone = path.join(path.dirname(a), `ui628-gone-${process.pid}-${Date.now()}`);
  // 当前文件夹不列 → 「最近」显示 [a, gone, b, c]
  seedExplorerJson(ud, { root: cur, recentRoots: [cur, a, gone, b, c] });

  const { win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  const recents = welcome(win).locator('[data-welcome-recent]');
  await expect(recents).toHaveCount(4);
  await recents.nth(1).focus();
  await win.keyboard.press('Enter');
  const dialog = win.getByRole('dialog');
  await expect(dialog).toContainText(gone, { timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(删除|Remove|제거)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect(recents).toHaveCount(3);
  await expect(welcome(win).locator(`[data-welcome-recent][title="${b}"]`)).toBeFocused();
});

test('有恢复的编辑器 tab 时不显示欢迎页;退出时开着的欢迎页不被恢复成空白面板', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui238-ud-');
  const ws = tempDir('ui238-ws-');
  writeFileSync(path.join(ws, 'README.md'), '# restore\n');
  seedExplorerJson(ud, { root: ws });

  let { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  // 打开一个文件(欢迎页仍开着)
  await win.getByRole('treeitem', { name: /^README\.md$/ }).click();
  await expect(editorTab(win, /^README\.md/)).toBeVisible({ timeout: 10_000 });
  await expect(welcomeTab(win)).toHaveCount(1);

  await close(app);
  ({ app, win } = await launch(ud));
  await expect(editorTab(win, /^README\.md/)).toBeVisible({ timeout: 10_000 });
  await expectNoWelcome(win);
  // 布局里没有残留的空白 / 未知面板 tab:只有编辑器
  await expect(win.locator('.dv-tab')).toHaveCount(1);
});

const SEARCH_TAB = /^(搜索|Search|검색)$/;

/** 重新加载窗口(同 ⌘R 的最后一步 webContents.reload),等新文档就绪。 */
async function reloadWindow(app: ElectronApplication, win: Page): Promise<void> {
  await win.evaluate(() => {
    (window as unknown as { __beforeReload?: boolean }).__beforeReload = true;
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.reload());
  await win.waitForFunction(() => !(window as unknown as { __beforeReload?: boolean }).__beforeReload, undefined, {
    timeout: 15_000,
  });
  await win.waitForLoadState('domcontentloaded');
  await waitForAppReady(win);
}

test('布局只恢复出搜索面板(视图)时重启仍显示欢迎页', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui242-ud-');
  const ws = tempDir('ui242-ws-');
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  seedExplorerJson(ud, { root: ws });

  let { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(win.locator('.dv-tab', { hasText: SEARCH_TAB })).toHaveCount(1, { timeout: 10_000 });

  await close(app);
  ({ app, win } = await launch(ud));
  // 搜索面板随布局恢复,欢迎页照样打开
  await expect(win.locator('.dv-tab', { hasText: SEARCH_TAB })).toHaveCount(1, { timeout: 10_000 });
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await expect(welcomeTab(win)).toHaveCount(1);
});

test('欢迎页开着时重新加载窗口仍在;关掉后重新加载不出现', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui242-ud-');
  const { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });

  await reloadWindow(app, win);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await expect(welcomeTab(win)).toHaveCount(1);

  await welcomeTab(win).getByRole('button', { name: /^(关闭 |Close |.+ 닫기$)/ }).click();
  await expect(welcomeTab(win)).toHaveCount(0);
  await reloadWindow(app, win);
  await expectNoWelcome(win);
});

// 崩溃不经 pagehide,也就没有「重新加载」记录:「重新打开」按新启动判断(VSCode doResolveStartupKind 无关闭原因 → NewWindow)。
// 此前 sessionStorage 里的「已做过启动判断」标记把它当成重新加载,欢迎页不见了。
/** 渲染进程崩溃并在原生崩溃框应答「重新打开」,等工作区文件树恢复后断言新 renderer 里有欢迎页。 */
async function expectWelcomeAfterCrashReopen(app: ElectronApplication): Promise<void> {
  // 原生崩溃框:应答「重新打开」(0)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer());
  // Playwright 的 Page 在崩溃后保持 crashed 状态:经 main 在重新打开后的新 renderer 里查
  const probe = (js: string) =>
    app.evaluate(
      ({ BrowserWindow }, code) =>
        BrowserWindow.getAllWindows()[0]!
          .webContents.executeJavaScript(code)
          .catch(() => null),
      js,
    );
  await expect
    .poll(() => probe(`[...document.querySelectorAll('[role=treeitem]')].some((e) => e.textContent.includes('README.md'))`), {
      timeout: 15_000,
    })
    .toBe(true);
  await expect
    .poll(() => probe(`document.querySelectorAll('[data-welcome-page]').length`), { timeout: 10_000 })
    .toBe(1);
}

test('打开工作区、没有编辑器时渲染进程崩溃 →「重新打开」后欢迎页仍在', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui887-ud-');
  const ws = tempDir('ui887-ws-');
  writeFileSync(path.join(ws, 'README.md'), '# crash\n');
  seedExplorerJson(ud, { root: ws });
  const { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await expectWelcomeAfterCrashReopen(app);
});

// 被导航守卫(will-frame-navigate)拦下的跨文档导航:beforeunload 已跑、页面没卸载。「重新加载」记录只在真正卸载(pagehide)
// 时写,此前写在 beforeunload,残留的「已关」记录让之后的崩溃「重新打开」被当成重新加载,欢迎页不出现。
test('关掉欢迎页后跨文档导航被拦下,再崩溃 →「重新打开」后欢迎页仍按启动判断出现', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui891-ud-');
  const ws = tempDir('ui891-ws-');
  writeFileSync(path.join(ws, 'README.md'), '# crash\n');
  seedExplorerJson(ud, { root: ws });
  const { app, win } = await launch(ud);
  await expect(welcome(win)).toBeVisible({ timeout: 10_000 });
  await welcomeTab(win).getByRole('button', { name: /^(关闭 |Close |.+ 닫기$)/ }).click();
  await expect(welcomeTab(win)).toHaveCount(0);

  await win.evaluate(() => {
    (window as { __ui891Alive?: boolean }).__ui891Alive = true;
    location.href = location.href.split('?')[0] + '?probe=1';
  });
  // 导航被拦下:页面仍是原来那个(标记还在)、地址没变
  await win.waitForTimeout(1_000);
  expect(await win.evaluate(() => (window as { __ui891Alive?: boolean }).__ui891Alive === true && !location.search.includes('probe'))).toBe(true);

  await expectWelcomeAfterCrashReopen(app);
});
