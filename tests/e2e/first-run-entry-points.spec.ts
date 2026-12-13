// 首次使用(未打开文件夹)的入口:文件 → 打开文件… / 命令面板打开文件(对话框为 E2E 桩)、空编辑区五项、帮助命令与配置显示语言、
// 双击打不开的文件只提示一次、无文件夹时搜索视图「打开文件夹」按钮与快速打开列最近的文件夹。
// BDD: src/__tests__/open-file-dialog/、editor-welcome/、help-commands/、configure-locale/、explorer-double-click-open/、
// workspace-search/(search-no-folder)、quick-open-modal/(quick-open-no-folder)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { commandPaletteInput, openCommandPalette, openQuickOpen, quickOpenInput } from './helpers/palette';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';

const SETTINGS = /^(设置|Settings|설정)$/;
const FILE_MENU = process.platform === 'darwin' ? 1 : 0;
const OPEN_FAILED = /(打开失败|Failed to open|열기 실패)/;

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

/** 启动;seed:explorer.json 内容(缺省 = 全新,无文件夹)。 */
async function launch(seed?: (ud: string) => void): Promise<{ app: ElectronApplication; win: Page }> {
  const ud = tempDir('fre-ud-');
  seed?.(ud);
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect(win.getByRole('button', { name: SETTINGS })).toBeVisible({ timeout: 15_000 });
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  return { app, win };
}

/** 无文件夹、最近列表里有 recent。 */
function seedNoFolder(recent: readonly string[]) {
  return (ud: string) =>
    writeFileSync(
      path.join(ud, 'explorer.json'),
      JSON.stringify({
        version: 1,
        workspace: { root: null, recentRoots: recent },
        explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
        pinned: { paths: [] },
      }),
    );
}

/** main 的打开对话框桩:记录调用的 properties,返回 picked。 */
async function stubOpenDialog(app: ElectronApplication, picked: readonly string[]): Promise<void> {
  await app.evaluate(({ dialog }, files) => {
    const g = globalThis as { __openDialogCalls?: unknown[] };
    g.__openDialogCalls = [];
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const opts = (args.length > 1 ? args[1] : args[0]) as { properties?: string[] };
      g.__openDialogCalls!.push(opts.properties);
      return { canceled: false, filePaths: files };
    }) as typeof dialog.showOpenDialog;
  }, picked);
}
const openDialogCalls = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { __openDialogCalls?: unknown[] }).__openDialogCalls ?? []);

const editorTab = (win: Page, name: string) => win.locator('[role=tab]').filter({ hasText: name });

/** 按界面语言输入查询(命令面板按本地化标题匹配)。 */
async function runPaletteCommand(
  win: Page,
  query: { readonly en: string; readonly zh: string; readonly ko: string },
  title: RegExp,
): Promise<void> {
  const lang = await win.evaluate(() => document.documentElement.lang);
  await openCommandPalette(win);
  await commandPaletteInput(win).fill(lang.startsWith('zh') ? query.zh : lang.startsWith('ko') ? query.ko : query.en);
  const option = win.getByRole('option').filter({ hasText: title }).first();
  await expect(option).toBeVisible();
  await option.click();
}

test('文件 → 打开文件…(无文件夹):对话框可多选文件,选中的工作区外文件常驻打开', async () => {
  const { app, win } = await launch();
  const outside = tempDir('fre-out-');
  const a = path.join(outside, 'alpha.txt');
  const b = path.join(outside, 'beta.txt');
  writeFileSync(a, 'alpha\n');
  writeFileSync(b, 'beta\n');
  await stubOpenDialog(app, [a, b]);

  const snapshot = await app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());
  const file: readonly MenuSnapshotItem[] = snapshot[FILE_MENU]!.submenu ?? [];
  const openFile = file.findIndex((m) => m.id === 'workbench.action.files.openFile');
  const openFolder = file.findIndex((m) => m.id === 'workbench.action.files.openFolder');
  expect(openFile).toBeGreaterThan(-1);
  expect(openFile).toBe(openFolder - 1);
  const winId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  expect(
    await app.evaluate(
      (_e, { p, winId }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(p, winId),
      { p: [FILE_MENU, openFile], winId },
    ),
  ).toBe(true);

  await expect(editorTab(win, 'alpha.txt')).toBeVisible({ timeout: 10_000 });
  await expect(editorTab(win, 'beta.txt')).toBeVisible();
  expect(await openDialogCalls(app)).toEqual([['openFile', 'multiSelections']]);
});

test('命令面板「文件: 打开文件…」同样打开', async () => {
  const { app, win } = await launch();
  const outside = tempDir('fre-out-');
  const f = path.join(outside, 'gamma.md');
  writeFileSync(f, '# gamma\n');
  await stubOpenDialog(app, [f]);
  await runPaletteCommand(win, { en: 'open file', zh: '打开文件', ko: '파일 열기' }, /(打开文件…|Open File…|파일 열기…)/);
  await expect(editorTab(win, 'gamma.md')).toBeVisible({ timeout: 10_000 });
});

test('空编辑区(无文件夹)五项:显示所有命令 / 打开最近的文件夹 / 打开文件 / 打开文件夹 / 新建无标题文本文件', async () => {
  const { app, win } = await launch();
  const main = win.locator('main');
  const items = main.locator('[data-welcome-action]');
  await expect(items).toHaveCount(5, { timeout: 10_000 });
  expect(await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-welcome-action')))).toEqual([
    'show-commands',
    'open-recent',
    'open-file',
    'open-folder',
    'new-untitled',
  ]);
  const mac = process.platform === 'darwin';
  await expect(main.locator('[data-welcome-action="open-recent"] kbd.wm-keycap')).toHaveText(mac ? ['⌃', 'R'] : []);
  await expect(main.locator('[data-welcome-action="new-untitled"] kbd.wm-keycap')).toHaveText(mac ? ['⌘', 'N'] : ['Ctrl', 'N']);
  await expect(main.locator('[data-welcome-action="open-file"] kbd.wm-keycap')).toHaveCount(0);

  // 打开文件 → 对话框(桩)→ 打开
  const outside = tempDir('fre-out-');
  const f = path.join(outside, 'delta.txt');
  writeFileSync(f, 'delta\n');
  await stubOpenDialog(app, [f]);
  await main.locator('[data-welcome-action="open-file"]').click();
  await expect(editorTab(win, 'delta.txt')).toBeVisible({ timeout: 10_000 });
});

test('帮助命令:命令面板「帮助: 文档」打开固定链接,「帮助: 关于」弹关于对话框', async () => {
  const { app, win } = await launch();
  await app.evaluate(({ shell, dialog }) => {
    const g = globalThis as { __opened?: string[]; __about?: number };
    g.__opened = [];
    g.__about = 0;
    shell.openExternal = (async (url: string) => {
      g.__opened!.push(url);
    }) as typeof shell.openExternal;
    dialog.showMessageBox = (async () => {
      g.__about! += 1;
      return { response: 1, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  await runPaletteCommand(win, { en: 'documentation', zh: '帮助 文档', ko: '도움말 문서' }, /(文档|Documentation|문서)/);
  await expect
    .poll(() => app.evaluate(() => (globalThis as { __opened?: string[] }).__opened))
    .toEqual(['https://github.com/philip1974/Continuo']);
  await runPaletteCommand(win, { en: 'help about', zh: '帮助 关于', ko: '도움말 정보' }, /(关于|About|정보)/);
  await expect.poll(() => app.evaluate(() => (globalThis as { __about?: number }).__about)).toBe(1);
});

test('配置显示语言:选择器标当前语言,选另一种后界面立即切换', async () => {
  const { win } = await launch();
  await runPaletteCommand(
    win,
    { en: 'display language', zh: '配置显示语言', ko: '표시 언어 구성' },
    /(配置显示语言|Configure Display Language|표시 언어 구성)/,
  );
  const current = win.locator('[role=option][aria-selected=true]');
  await expect(current).toHaveCount(1);
  const currentLocale = await current.getAttribute('data-locale');
  await expect(current).toContainText(/(当前|Current|현재)$/);
  const target = currentLocale === 'ko' ? 'en' : 'ko';
  await win.locator(`[role=option][data-locale="${target}"]`).click();
  await expect(win.getByRole('button', { name: target === 'ko' ? '설정' : 'Settings' })).toBeVisible({ timeout: 10_000 });
});

test('双击打不开的二进制文件:「打开失败」只提示一次(不再 ×2)', async () => {
  const ws = tempDir('fre-ws-');
  writeFileSync(path.join(ws, 'data.bin'), Buffer.from([0, 1, 2, 0, 255, 254, 0, 0, 7]));
  const { win } = await launch((ud) => seedExplorerJson(ud, { root: ws }));
  const row = win.locator('aside').nth(1).getByText('data.bin', { exact: true });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.dblclick();
  const toast = win.locator('.toast').filter({ has: win.locator('.toast__message', { hasText: OPEN_FAILED }) });
  await expect(toast).toBeVisible({ timeout: 10_000 });
  // 给第二下足够时间落地(此前它会把同一条通知合并成 ×2)
  await win.waitForTimeout(800);
  await expect(toast).toHaveCount(1);
  await expect(toast.locator('.toast__count')).toHaveCount(0);
  // 真正的第二次操作照常计数
  await row.dblclick();
  await expect(toast.locator('.toast__count')).toHaveText('×2', { timeout: 10_000 });
});

test('无文件夹:搜索视图显示「打开文件夹」按钮;快速打开列最近的文件夹,选中即打开', async () => {
  const recent = tempDir('fre-recent-');
  writeFileSync(path.join(recent, 'hello.md'), 'hello\n');
  const { app, win } = await launch(seedNoFolder([recent]));

  // 搜索视图:不用先搜就有提示与按钮;按钮执行打开文件夹(对话框桩返回取消 → 仍无文件夹)
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  const panel = win.locator('[data-testid=search-panel]');
  await expect(panel.locator('[data-search-status]')).toHaveText(/(尚未打开文件夹。|You have not yet opened a folder\.|아직 폴더를 열지 않았습니다\.)/, {
    timeout: 10_000,
  });
  await app.evaluate(({ dialog }) => {
    const g = globalThis as { __folderDialog?: number };
    g.__folderDialog = 0;
    dialog.showOpenDialog = (async () => {
      g.__folderDialog! += 1;
      return { canceled: true, filePaths: [] };
    }) as typeof dialog.showOpenDialog;
  });
  await panel.getByRole('button', { name: /^(打开文件夹|Open Folder|폴더 열기)$/ }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { __folderDialog?: number }).__folderDialog)).toBe(1);

  // 快速打开:列最近的文件夹,Enter 打开 → 资源管理器出现文件
  await openQuickOpen(win);
  const option = win.getByRole('option').filter({ hasText: path.basename(recent) });
  await expect(option).toBeVisible();
  await expect(option).toContainText(/(最近打开的文件夹|recent folders|최근 폴더)/);
  await quickOpenInput(win).press('Enter');
  await expect(win.locator('aside').nth(1).getByText('hello.md', { exact: true })).toBeVisible({ timeout: 15_000 });
});
