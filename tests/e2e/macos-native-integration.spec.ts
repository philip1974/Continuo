// macOS 原生集成(BDD: src/__tests__/macos-native-integration/):关光窗口后点 Dock(app.emit('activate'))开新的空白窗口;无窗口时
// 菜单(e2e 钩子 __continuoAppMenu)的兜底与置灰;系统「最近使用」(e2e 替身 __continuoRecentDocuments,不写真实系统列表);
// 标题栏代理图标与 ⌘ 点击路径菜单(e2e 钩子 __continuoTitlePathMenu,不弹原生菜单 / 不打开 Finder);终端「退出时确认」。
// 只在 macOS 跑(这些都是 macOS 专属行为)。
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { explorerSidebar, openTreeItem } from './helpers/explorer';
import { TERMINAL_INPUT, TERMINAL_PANEL_TAB } from './helpers/editor';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';
import type { TitlePathMenuE2eHook } from '../../electron/main/lib/title-path-menu';
import type { RecentDocumentsE2eRecord } from '../../electron/main/services/mac-recent-documents';

test.skip(process.platform !== 'darwin', 'macOS 专属');

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function launch(
  seed: { root: string; recentRoots?: string[]; expandedPaths?: string[] },
  settings?: Record<string, unknown>,
) {
  const ud = tmp('mni-ud-');
  seedExplorerJson(ud, seed);
  if (settings) writeFileSync(path.join(ud, 'user-settings.json'), JSON.stringify(settings));
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);
  return { app, win, ud };
}

const windowCount = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);

async function closeAllWindows(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.close();
  });
  await expect.poll(() => windowCount(app), { timeout: 15_000 }).toBe(0);
}

const menuSnapshot = (app: ElectronApplication): Promise<MenuSnapshotItem[]> =>
  app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());

/** id = 命令 id 的菜单项的下标路径。 */
function pathOf(items: readonly MenuSnapshotItem[], id: string): number[] {
  const walk = (list: readonly MenuSnapshotItem[], prefix: number[]): number[] | null => {
    for (const [i, m] of list.entries()) {
      if (m.id === id) return [...prefix, i];
      const sub = m.submenu ? walk(m.submenu, [...prefix, i]) : null;
      if (sub) return sub;
    }
    return null;
  };
  const found = walk(items, []);
  if (!found) throw new Error(`menu item ${id} not found`);
  return found;
}

function itemAt(items: readonly MenuSnapshotItem[], p: readonly number[]): MenuSnapshotItem {
  let list = items;
  let item: MenuSnapshotItem | undefined;
  for (const i of p) {
    item = list[i];
    list = item?.submenu ?? [];
  }
  return item!;
}

const clickMenu = (app: ElectronApplication, p: readonly number[]): Promise<boolean> =>
  app.evaluate((_e, at) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(at, -1), p);

test('关光窗口后点 Dock 图标 → 开新的空白窗口(不是编号 0 的旧窗口);有可见窗口时不开', async () => {
  test.setTimeout(120_000);
  const ws = tmp('mni-ws-');
  writeFileSync(path.join(ws, 'alpha-marker.txt'), 'x\n');
  const { app, win } = await launch({ root: ws });
  await expect(explorerSidebar(win)).toContainText('alpha-marker.txt', { timeout: 15_000 });

  // 有可见窗口:不开
  await app.evaluate(({ app: a }) => a.emit('activate', { preventDefault() {} }, true));
  await win.waitForTimeout(500);
  expect(await windowCount(app)).toBe(1);

  await closeAllWindows(app);
  const next = app.waitForEvent('window');
  await app.evaluate(({ app: a }) => a.emit('activate', { preventDefault() {} }, false));
  const fresh = await next;
  await waitForAppReady(fresh);
  const seq = new URL(fresh.url()).searchParams.get('windowSeq');
  expect(seq).not.toBe('0');
  // 空白窗口:不恢复旧窗口的工作区
  await expect(fresh.locator('[data-title-text]')).toHaveText('Continuo', { timeout: 10_000 });
  expect(await windowCount(app)).toBe(1);
});

// VSCode windowsStateHandler lastClosedState:关掉最后一个窗口后,无窗口时新开的第一个窗口沿用它的位置尺寸;还有窗口时照常错开。
test('关光窗口后点 Dock 开的新窗口沿用刚关掉窗口的位置尺寸', async () => {
  test.setTimeout(120_000);
  const ws = tmp('mni-ws-');
  const { app } = await launch({ root: ws });
  const rect = { x: 120, y: 90, width: 900, height: 600 };
  await app.evaluate(({ BrowserWindow }, r) => BrowserWindow.getAllWindows()[0]!.setBounds(r), rect);
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())).toEqual(rect);

  await closeAllWindows(app);
  const next = app.waitForEvent('window');
  await app.evaluate(({ app: a }) => a.emit('activate', { preventDefault() {} }, false));
  await waitForAppReady(await next);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())).toEqual(rect);
});

test('无窗口时的菜单:新建文本文件 / 打开最近在新窗口里执行;清除最近打开由 main 确认并清空;其余命令项置灰', async () => {
  test.setTimeout(150_000);
  const ws = tmp('mni-ws-');
  const other = tmp('mni-other-');
  const { app, ud } = await launch({ root: ws, recentRoots: [ws, other] });
  await closeAllWindows(app);
  // 窗口数变化后菜单重建(下一轮)
  await expect.poll(async () => itemAt(await menuSnapshot(app), pathOf(await menuSnapshot(app), 'workbench.action.openSettings')).enabled).toBe(false);
  const snap = await menuSnapshot(app);
  for (const id of ['terminal.new', 'workbench.action.showCommands', 'workbench.action.files.save']) {
    expect(itemAt(snap, pathOf(snap, id)).enabled, id).toBe(false);
    expect(await clickMenu(app, pathOf(snap, id)), id).toBe(false);
  }
  expect(itemAt(snap, pathOf(snap, 'workbench.action.files.newUntitledFile')).enabled).toBeUndefined();

  // 新建文本文件 → 新窗口里出现无标题文件
  let next = app.waitForEvent('window');
  expect(await clickMenu(app, pathOf(snap, 'workbench.action.files.newUntitledFile'))).toBe(true);
  const w1 = await next;
  await waitForAppReady(w1);
  await expect(w1.getByRole('tab', { name: /^(Untitled-1|无标题-1|제목 없음-1)/ })).toBeVisible({ timeout: 15_000 });
  await closeAllWindows(app);

  // 打开最近 → 新窗口里打开「打开最近」选择器
  next = app.waitForEvent('window');
  const snap2 = await menuSnapshot(app);
  expect(await clickMenu(app, pathOf(snap2, 'workbench.action.openRecent'))).toBe(true);
  const w2 = await next;
  await waitForAppReady(w2);
  await expect(w2.getByRole('option')).toHaveCount(2, { timeout: 15_000 });
  await w2.keyboard.press('Escape');
  await closeAllWindows(app);

  // 清除最近打开:main 弹确认(无父窗口),取消不清;确认后清空 explorer.json 的 recentRoots 与系统最近列表
  await app.evaluate(({ dialog }) => {
    const g = globalThis as { __mniDialogs?: unknown[] };
    g.__mniDialogs = [];
    let answer = 1;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      g.__mniDialogs!.push(args.length);
      const r = { response: answer, checkboxChecked: false };
      answer = 0;
      return r;
    }) as unknown as typeof dialog.showMessageBox;
  });
  const recentRoots = () =>
    (JSON.parse(readFileSync(path.join(ud, 'explorer.json'), 'utf8')) as { workspace: { recentRoots: string[] } }).workspace
      .recentRoots;
  const before = recentRoots();
  expect(before.length).toBeGreaterThan(0);
  const snap3 = await menuSnapshot(app);
  expect(await clickMenu(app, pathOf(snap3, 'workbench.action.clearRecentFiles'))).toBe(true);
  await expect.poll(() => app.evaluate(() => (globalThis as { __mniDialogs?: unknown[] }).__mniDialogs!.length)).toBe(1);
  expect(recentRoots()).toEqual(before);
  expect(await clickMenu(app, pathOf(snap3, 'workbench.action.clearRecentFiles'))).toBe(true);
  await expect.poll(recentRoots, { timeout: 10_000 }).toEqual([]);
  // 无父窗口:showMessageBox(options) 单参
  expect(await app.evaluate(() => (globalThis as { __mniDialogs?: unknown[] }).__mniDialogs)).toEqual([1, 1]);
  const calls = await app.evaluate(
    () => (globalThis as { __continuoRecentDocuments?: RecentDocumentsE2eRecord }).__continuoRecentDocuments?.calls ?? [],
  );
  expect(calls.at(-1)).toEqual(['clear']);
  expect(await windowCount(app)).toBe(0);
});

test('「最近打开」文件夹同步到系统最近使用(e2e 替身);从系统最近项选择 → open-file 打开该文件夹', async () => {
  test.setTimeout(120_000);
  const ws = tmp('mni-ws-');
  const other = tmp('mni-other-');
  writeFileSync(path.join(other, 'other-marker.txt'), 'y\n');
  const { app } = await launch({ root: ws, recentRoots: [ws, other] });
  const calls = () =>
    app.evaluate(() => (globalThis as { __continuoRecentDocuments?: RecentDocumentsE2eRecord }).__continuoRecentDocuments?.calls ?? []);
  // 启动时与上次的「最近打开」对齐 → 节流后整体重写:clear,再最旧 → 最新 add
  await expect.poll(calls, { timeout: 10_000 }).toContainEqual(['add', ws]);
  const all = await calls();
  const lastClear = all.map((c) => c[0]).lastIndexOf('clear');
  const adds = all.slice(lastClear + 1).map((c) => c[1]);
  expect(adds).toEqual([other, ws]);

  // Dock 菜单 / 系统最近项选文件夹 = macOS open-file → 在新窗口打开
  const next = app.waitForEvent('window');
  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), other);
  const w = await next;
  await waitForAppReady(w);
  await expect(explorerSidebar(w)).toContainText('other-marker.txt', { timeout: 15_000 });
});

// 第 343 轮 B 组:open-file 指向已删除的文件夹 → 此前毫无反应、最近列表不变。VSCode doExtractPathsFromAPI 提示「路径不存在」,
// doResolveFilePath 从最近打开移除。
test('open-file 指向已删除的文件夹 → 不开窗口,从最近打开移除并提示「路径不存在」;无权限的文件夹照旧静默跳过', async () => {
  test.setTimeout(120_000);
  const ws = tmp('mni-ws-');
  const gone = tmp('mni-gone-');
  // 父目录无执行权限 → stat(inner) 报 EACCES:路径可能还在,不提示、不移除
  const parent = tmp('mni-noexec-');
  const inner = path.join(parent, 'inner');
  mkdirSync(inner);
  const { app, ud } = await launch({ root: ws, recentRoots: [ws, gone, inner] });
  rmSync(gone, { recursive: true, force: true });
  const recentRoots = () =>
    (JSON.parse(readFileSync(path.join(ud, 'explorer.json'), 'utf8')) as { workspace: { recentRoots: string[] } }).workspace
      .recentRoots;
  await expect.poll(recentRoots, { timeout: 10_000 }).toEqual([ws, gone, inner]);
  await app.evaluate(({ dialog }) => {
    const g = globalThis as { __mniBoxes?: unknown[] };
    g.__mniBoxes = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      g.__mniBoxes!.push(args.at(-1));
      return { response: 0, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
  });
  const boxes = () => app.evaluate(() => (globalThis as { __mniBoxes?: unknown[] }).__mniBoxes!);

  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), gone);
  await expect.poll(boxes, { timeout: 10_000 }).toHaveLength(1);
  expect((await boxes())[0]).toMatchObject({ type: 'info', message: expect.stringContaining(gone) });
  await expect.poll(recentRoots, { timeout: 10_000 }).toEqual([ws, inner]);
  expect(await windowCount(app)).toBe(1);

  chmodSync(parent, 0o000);
  try {
    await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), inner);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(await boxes()).toHaveLength(1);
    expect(await windowCount(app)).toBe(1);
  } finally {
    chmodSync(parent, 0o700);
  }
  expect(recentRoots()).toEqual([ws, inner]);
});

test('标题栏代理图标 = 活动文件;⌘ 点击标题弹逐级路径菜单,点一级 = 在 Finder 中显示(替身);无标题文件 → 清除', async () => {
  test.setTimeout(120_000);
  const ws = tmp('mni-ws-');
  mkdirSync(path.join(ws, 'src'));
  writeFileSync(path.join(ws, 'src', 'deep.ts'), 'let deep = 1;\n');
  const { app, win } = await launch({ root: ws, recentRoots: [ws], expandedPaths: [ws, path.join(ws, 'src')] });
  await openTreeItem(win, 'deep.ts');
  const represented = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getRepresentedFilename());
  await expect.poll(represented, { timeout: 10_000 }).toMatch(/\/src\/deep\.ts$/);
  const repPath = await represented();
  expect(repPath.endsWith(path.join(path.basename(ws), 'src', 'deep.ts'))).toBe(true);

  const hook = () =>
    app.evaluate(() => {
      const h = (globalThis as { __continuoTitlePathMenu?: TitlePathMenuE2eHook }).__continuoTitlePathMenu;
      return h ? { last: h.last, revealed: [...h.revealed] } : null;
    });
  const title = win.locator('[data-title-text]');
  // 普通点击不弹
  await title.click();
  await win.waitForTimeout(300);
  expect(await hook()).toBeNull();
  await title.click({ modifiers: ['Meta'] });
  await expect.poll(async () => (await hook())?.last?.slice(0, 3).map((e) => e.label)).toEqual([
    'deep.ts',
    'src',
    path.basename(ws),
  ]);
  expect(await app.evaluate(() => (globalThis as { __continuoTitlePathMenu?: TitlePathMenuE2eHook }).__continuoTitlePathMenu!.click(1))).toBe(true);
  expect((await hook())!.revealed).toEqual([repPath]);

  // 右键同样弹
  await app.evaluate(() => {
    (globalThis as { __continuoTitlePathMenu?: TitlePathMenuE2eHook }).__continuoTitlePathMenu!.last = null;
  });
  await title.click({ button: 'right' });
  await expect.poll(async () => (await hook())?.last?.[0]?.label).toBe('deep.ts');

  // 新建无标题文件 → 代理文件清除,⌘ 点击不弹
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.newUntitledFile'));
  await expect.poll(represented, { timeout: 10_000 }).toBe('');
});

test('terminal.integrated.confirmOnExit = hasChildProcesses:⌘Q / 关窗前有子进程在跑 → 确认(列出终端与程序名,默认取消);取消则不退出 / 不关窗', async () => {
  test.setTimeout(150_000);
  const ws = tmp('mni-ws-');
  const { app, win } = await launch({ root: ws }, { 'terminal.integrated.confirmOnExit': 'hasChildProcesses' });
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toBeVisible({ timeout: 15_000 });
  const input = win.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  await expect
    .poll(() => win.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');

  await app.evaluate(({ dialog }) => {
    const g = globalThis as { __mniBoxes?: unknown[] };
    g.__mniBoxes = [];
    dialog.showMessageBox = (async (...args: unknown[]) => {
      g.__mniBoxes!.push(args.at(-1));
      return { response: 1, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
  });
  const boxes = () =>
    app.evaluate(
      () =>
        ((globalThis as { __mniBoxes?: unknown[] }).__mniBoxes ?? []) as {
          message: string;
          detail: string;
          defaultId: number;
          cancelId: number;
        }[],
    );

  // 只有 shell:退出不确认 —— 这里不真的退出,先确认有程序运行时才弹
  await win.keyboard.type('sleep 30');
  await win.keyboard.press('Enter');
  await expect(win.getByRole('tab', { name: /sleep/ })).toBeVisible({ timeout: 10_000 });

  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes()).length, { timeout: 10_000 }).toBe(1);
  const [quitBox] = await boxes();
  expect(quitBox!.message).toMatch(/(terminate the active terminal session|终止活动终端会话|활성 터미널 세션을 종료)/);
  expect(quitBox!.detail).toContain('sleep');
  expect(quitBox!.defaultId).toBe(1);
  expect(quitBox!.cancelId).toBe(1);
  await win.waitForTimeout(800);
  expect(await windowCount(app)).toBe(1);
  await expect(win.locator('footer')).toBeVisible();

  // 关单个窗口:同样确认,取消 → 窗口保持打开
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect.poll(async () => (await boxes()).length, { timeout: 10_000 }).toBe(2);
  await win.waitForTimeout(800);
  expect(await windowCount(app)).toBe(1);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true);

  // 终止 → 正常退出(afterEach 的 closeDiscardingUnsaved 回 1 = 取消,这里先放行)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
  });
  apps.splice(apps.indexOf(app), 1);
  await app.close();
});
