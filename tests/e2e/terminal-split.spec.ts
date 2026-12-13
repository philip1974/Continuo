// 拆分终端(VSCode workbench.action.terminal.split):终端获焦时 ⌘\ / Ctrl+Shift+5 在当前终端右侧拆出新终端(不拆编辑器、
// 不进 shell),焦点进新终端、cwd 继承父终端;终端右键菜单 / 「终端」菜单 / 命令面板都有入口。BDD: src/__tests__/terminal-split/
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { TERMINAL_PANEL_TAB, openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';
import type { AppMenuE2eHook } from '../../electron/main/app-menu-e2e';

const isMac = process.platform === 'darwin';
const SPLIT_KEY = isMac ? 'Meta+Backslash' : 'Control+Shift+Digit5';
const SPLIT_LABEL = /^(拆分终端|Split Terminal|터미널 분할)/;

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(opts: { readonly zdotdir?: string } = {}): Promise<{ app: ElectronApplication; win: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'split-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'split-ws-'));
  dirs.push(ud, ws);
  mkdirSync(path.join(ws, 'sub'));
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  seedExplorerJson(ud, { root: ws });
  // zdotdir:zsh 从空目录读启动文件(不加载用户 ~/.zshrc 里可能上报 OSC 7 的插件);launchContinuo 继承本进程 env
  const prevZdotdir = process.env.ZDOTDIR;
  if (opts.zdotdir !== undefined) process.env.ZDOTDIR = opts.zdotdir;
  const app = await launchContinuo(ud).finally(() => {
    if (prevZdotdir === undefined) delete process.env.ZDOTDIR;
    else process.env.ZDOTDIR = prevZdotdir;
  });
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  return { app, win, ws };
}

interface Layout {
  /** 可见 dock 组(左到右)的终端 tab。 */
  readonly groups: string[][];
  /** 焦点所在终端的面板 id。 */
  readonly focused: string | null;
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(() => {
    const groups = [...document.querySelectorAll<HTMLElement>('.dv-groupview')]
      .map((g) => ({ g, r: g.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .sort((a, b) => a.r.left - b.r.left || a.r.top - b.r.top)
      .map(({ g }) =>
        [...g.querySelectorAll<HTMLElement>('[role=tab][data-panel-id]')]
          .map((t) => t.getAttribute('data-panel-id')!)
          .filter((id) => id.startsWith('terminal-')),
      )
      .filter((ids) => ids.length > 0);
    const el = document.activeElement;
    const focused = el?.closest('[data-co-terminal]')
      ? (el.closest('.dv-groupview')?.querySelector('[role=tab][aria-selected=true]')?.getAttribute('data-panel-id') ?? null)
      : null;
    return { groups, focused };
  });

const activeText = (win: Page): Promise<string> => win.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

/**
 * 获焦终端的 cwd 是工作区下的 sub。长临时路径在拆分后的窄终端里会折行(读出的缓冲区按屏幕行分行),
 * 不直接比对 `pwd` 输出:在 shell 里比对 $PWD 的末两段,只输出短标记(命令回显里没有拼好的标记,不会误中)。
 */
async function expectCwdIsSub(win: Page, ws: string): Promise<void> {
  await win.keyboard.type(`case "$PWD" in */${path.basename(ws)}/sub) printf '%s-%s\\n' CWD OK;; *) printf '%s-%s\\n' CWD BAD;; esac`);
  await win.keyboard.press('Enter');
  await expect.poll(() => activeText(win), { timeout: 10_000 }).toMatch(/^CWD-(OK|BAD)$/m);
  expect(await activeText(win)).toMatch(/^CWD-OK$/m);
}

async function focusTerminal(win: Page, id: string): Promise<void> {
  await win.locator(`[role=tab][data-panel-id="${id}"]`).click();
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(id);
}

test('终端获焦时拆分键在当前终端右侧拆出新终端:焦点进新终端、cwd 继承、按键不进 shell;右键 / 菜单 / 命令面板入口', async () => {
  test.setTimeout(120_000);
  const { app, win, ws } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const [first] = (await layout(win)).groups.flat();
  await focusTerminal(win, first!);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  // 父终端 cd 进子目录(zsh 经 OSC 7 上报 cwd)
  await win.keyboard.type('cd sub && printf "%s\\n" READY');
  await win.keyboard.press('Enter');
  await expect.poll(() => activeText(win), { timeout: 10_000 }).toMatch(/^READY$/m);
  await win.waitForTimeout(800);

  await win.keyboard.press(SPLIT_KEY);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(2, { timeout: 20_000 });
  const second = await expect
    .poll(async () => (await layout(win)).groups, { timeout: 10_000 })
    .toHaveLength(2)
    .then(() => layout(win));
  const newId = second.groups[1]![0]!;
  expect(second.groups[0]).toEqual([first]);
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(newId);
  // 编辑器没有被拆分(没有新的编辑器组)、拆分键没进父终端的 shell
  expect(await win.locator('.dv-groupview').evaluateAll((gs) => gs.filter((g) => g.getBoundingClientRect().width > 0).length)).toBe(2);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  await expectCwdIsSub(win, ws);
  await focusTerminal(win, first!);
  const parentText = await activeText(win);
  expect(parentText).not.toContain('\u001c');
  expect(parentText).not.toMatch(/\^\\/);

  // 右键父终端「拆分终端」(带键位)→ 新终端紧挨父终端右侧(不是追加到最右)
  await win.locator(`[role=tab][data-panel-id="${first}"]`).click();
  const host = win.locator('[data-testid=terminal-panel-view-xterm-host]').first();
  await host.click({ button: 'right' });
  const item = win.getByRole('menuitem', { name: SPLIT_LABEL });
  await expect(item).toBeVisible();
  await expect(item).toContainText(isMac ? '⌘\\' : 'Ctrl+Shift+5');
  await item.click();
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(3, { timeout: 20_000 });
  await expect.poll(async () => (await layout(win)).groups.length, { timeout: 10_000 }).toBe(3);
  const third = await layout(win);
  expect(third.groups[0]).toEqual([first]);
  expect(third.groups[2]).toEqual([newId]);
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(third.groups[1]![0]);

  // 「终端」菜单:新建终端之后是拆分终端,显示键位;点它拆分当前终端(E2E 下应用菜单为 null,经 main 的 __continuoAppMenu 钩子)
  const menu = await app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());
  const top = menu.findIndex((m) => m.submenu?.some((s) => s.id === 'terminal.new'));
  const items = menu[top]!.submenu!;
  expect(items.map((m) => m.id).slice(0, 2)).toEqual(['terminal.new', 'workbench.action.terminal.split']);
  expect(items[1]!.label).toMatch(SPLIT_LABEL);
  expect(items[1]!.accelerator).toMatch(isMac ? /\\$/ : /Shift\+5$/);
  const winId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  expect(
    await app.evaluate(
      (_e, { top, winId }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click([top, 1], winId),
      { top, winId },
    ),
  ).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(4, { timeout: 20_000 });

  // 命令面板可搜
  await openCommandPalette(win);
  await commandPaletteInput(win).fill('Split Terminal');
  await expect(win.getByRole('option', { name: /(拆分终端|Split Terminal|터미널 분할)/ }).first()).toBeVisible();
});

test('右键「拆分终端」失败(父终端目录与工作区已被删除,新建被拒)→ 焦点回到父终端,不掉到 body', async () => {
  test.setTimeout(90_000);
  const { win, ws } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const [first] = (await layout(win)).groups.flat();
  await focusTerminal(win, first!);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  rmSync(ws, { recursive: true, force: true });
  await win.locator('[data-testid=terminal-panel-view-xterm-host]').first().click({ button: 'right' });
  await win.getByRole('menuitem', { name: SPLIT_LABEL }).click();
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(first);
  await win.waitForTimeout(500);
  expect((await layout(win)).groups.flat()).toEqual([first]);
  expect((await layout(win)).focused).toBe(first);
});

test('shell 不上报 OSC 7(macOS 默认 zsh、无用户插件):拆分仍继承父终端 `cd` 之后的目录(main 端取 shell 进程真实目录)', async () => {
  test.setTimeout(90_000);
  const zdotdir = mkdtempSync(path.join(tmpdir(), 'split-zdot-'));
  dirs.push(zdotdir);
  const { win, ws } = await launch({ zdotdir });
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const [first] = (await layout(win)).groups.flat();
  await focusTerminal(win, first!);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  await win.keyboard.type('cd sub && printf "%s\\n" READY');
  await win.keyboard.press('Enter');
  await expect.poll(() => activeText(win), { timeout: 10_000 }).toMatch(/^READY$/m);
  await win.keyboard.press(SPLIT_KEY);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(2, { timeout: 20_000 });
  await expect.poll(async () => (await layout(win)).groups.length, { timeout: 10_000 }).toBe(2);
  const newId = (await layout(win)).groups[1]![0]!;
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(newId);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  await expectCwdIsSub(win, ws);
});

// 第 326 轮:⇧⌘Enter 最大化拆分出的终端 → dockview 把另一组宽度压成 0(元素不卸载、高度不变)。此前 FitAddon 按下限提议 2 列,
// 被挡住的终端连同 PTY 缩成 2 列,期间输出排版错乱、末尾若干行丢失;现同 VSCode terminalInstance.layout 0 尺寸跳过、保留原行列。
// BDD: src/__tests__/terminal-resize-debounce/ README「容器 0 尺寸」。
test('拆分终端被另一终端最大化挡住期间:PTY 保持原行列,期间输出完整;还原后行列不变', async () => {
  test.setTimeout(120_000);
  const zdotdir = mkdtempSync(path.join(tmpdir(), 'split-zdot-'));
  dirs.push(zdotdir);
  const { win, ws } = await launch({ zdotdir });
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const [first] = (await layout(win)).groups.flat();
  await focusTerminal(win, first!);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');
  await win.keyboard.press(SPLIT_KEY);
  await expect.poll(async () => (await layout(win)).groups.length, { timeout: 20_000 }).toBe(2);
  const second = (await layout(win)).groups[1]![0]!;
  await expect.poll(async () => (await layout(win)).focused, { timeout: 10_000 }).toBe(second);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).not.toBe('');

  // 第一个终端:先灌 300 行(buffer ≥ 200 走列防抖路径),再延时输出并在前后记录 PTY 行列
  await focusTerminal(win, first!);
  await win.keyboard.type('for i in $(seq 1 300); do echo L-$i; done');
  await win.keyboard.press('Enter');
  await expect.poll(() => activeText(win), { timeout: 15_000 }).toMatch(/^L-300$/m);
  await win.keyboard.type('stty size >> sizes; sleep 3; stty size >> sizes; for i in $(seq 1 30); do echo B-$i; done; echo DONE-2; stty size >> sizes');
  const started = Date.now();
  await win.keyboard.press('Enter');

  // 立即切到第二个终端并最大化它所在组 → 第一个终端的容器宽 0
  await focusTerminal(win, second);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.zoom.toggle'))).toBe(true);
  const firstHost = win
    .locator('.dv-groupview', { has: win.locator(`[role=tab][data-panel-id="${first}"]`) })
    .locator('[data-testid=terminal-panel-view-xterm-host]');
  await expect.poll(() => firstHost.evaluate((el) => el.clientWidth)).toBe(0);
  expect(Date.now() - started).toBeLessThan(2_500); // 延时输出在被挡住期间才开始
  await win.waitForTimeout(5_000);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.zoom.toggle'))).toBe(true);
  await expect.poll(() => firstHost.evaluate((el) => el.clientWidth)).toBeGreaterThan(100);

  await focusTerminal(win, first!);
  await expect.poll(() => activeText(win), { timeout: 15_000 }).toMatch(/^DONE-2$/m);
  const text = await activeText(win);
  for (let i = 1; i <= 30; i++) expect(text).toMatch(new RegExp(`^B-${i}$`, 'm'));
  const sizes = readFileSync(path.join(ws, 'sizes'), 'utf8').trim().split('\n');
  expect(sizes).toHaveLength(3);
  expect(Number(sizes[0]!.split(' ')[1])).toBeGreaterThan(10);
  expect(new Set(sizes).size).toBe(1);
});

/** 可见 dock 组(左到右)的全部 dock tab 面板 id。 */
const columns = (page: Page): Promise<string[][]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.dv-groupview')]
      .map((g) => ({ g, r: g.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .sort((a, b) => a.r.left - b.r.left || a.r.top - b.r.top)
      .map(({ g }) =>
        [...g.querySelectorAll<HTMLElement>('[role=tab][data-panel-id]')].map((t) => t.getAttribute('data-panel-id')!),
      ),
  );

/** 「重新加载窗口」(先 flush 布局再 webContents.reload),等新文档就绪。 */
async function reloadWindow(win: Page): Promise<void> {
  await win.evaluate(() => {
    (window as unknown as { __beforeReload?: boolean }).__beforeReload = true;
    void globalThis.__continuoTest!.executeCommand('workbench.action.reloadWindow');
  });
  await win.waitForFunction(() => !(window as unknown as { __beforeReload?: boolean }).__beforeReload, undefined, {
    timeout: 15_000,
  });
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
}

test('有拆分终端时重新加载窗口:编辑器组仍在左(第一个终端是其 tab),拆分终端仍在右;再重载不变', async () => {
  test.setTimeout(120_000);
  const { win } = await launch();
  await openWorkspaceFile(win, ['a.ts']);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const [first] = (await layout(win)).groups.flat();
  await focusTerminal(win, first!);
  await win.keyboard.press(SPLIT_KEY);
  await expect.poll(async () => (await layout(win)).groups.length, { timeout: 20_000 }).toBe(2);
  const second = (await layout(win)).groups[1]![0]!;
  const before = await columns(win);
  expect(before).toHaveLength(2);
  // 左组:编辑器组面板 + 第一个终端(tab);右组:拆分终端
  expect(before[0]).toContain(first);
  expect(before[0]!.filter((id) => !id.startsWith('terminal-'))).toHaveLength(1);
  expect(before[1]).toEqual([second]);

  for (let reload = 0; reload < 2; reload++) {
    await reloadWindow(win);
    await expect.poll(() => columns(win), { timeout: 20_000 }).toEqual(before);
  }
});
