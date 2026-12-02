// 第 139 轮 B 组(agent / MCP 交互):
// 1. agent 新建终端 / agent 驱动的调试停下自动打开调试视图,不退出用户最大化的组(编辑器组最大化、⇧⌘Enter 放大自己的终端);
//    BDD: src/__tests__/dock-terminal-vscode-focus/ README 第 9 条。
// 2. agent 终端弹出到子窗后授权弹窗仍只在主窗(子窗不能批准),但主窗被子窗盖住时 moveTop + flashFrame、子窗显示提示条与
//    「转到主窗口」;BDD: src/__tests__/agent-auth-service/ T20、src/__tests__/agent-auth-prompt/「popout 提示条」。
// 窗口层叠 / 闪烁只记录不执行。
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo, REPO_ROOT } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { openTreeItem } from './helpers/explorer';
import { DOCK_POPOUT } from './helpers/editor';
import { McpClient } from './helpers/mcp-client';
import { markFocusUnverified, recordWindowFocusCalls } from './helpers/os-focus';

const ADAPTER = path.join(REPO_ROOT, 'scripts/debug-spike/.adapter/js-debug/src/dapDebugServer.js');
const GRANT_SESSION = /^(本次启动期间允许|Allow this launch|이번 실행 동안 허용)$/;
const DENY = /^(拒绝|Deny|거부)$/;
const MAXIMIZE = /^(最大化组|Maximize Group|그룹 최대화)$/;
const UNMAXIMIZE = /^(取消最大化组|Unmaximize Group|그룹 최대화 해제)$/;
const POPOUT_HINT = /(请在主窗口中确认|Respond in the main window|기본 창에서 응답하세요)/;
const POPOUT_HINT_FOCUS = /^(转到主窗口|Go to Main Window|기본 창으로 이동)$/;

const PROGRAM = ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}', 'add(2, 3);', ''].join('\n');

const apps: ElectronApplication[] = [];
const dirs: string[] = [];
const clients: McpClient[] = [];

test.afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function openWorkspace(): Promise<{ app: ElectronApplication; win: Page; ws: string; mcp: McpClient }> {
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'amx-ud-'));
  const ws = mkdtempSync(path.join(base, 'amx-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'app.js'), PROGRAM);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  await openTreeItem(win, 'app.js');
  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  return { app, win, ws, mcp };
}

const dockTab = (win: Page, panelId: string): Locator => win.locator(`[role=tab][data-panel-id="${panelId}"]`);
/** 最大化组每个 dock tab 上都有退出缩放按钮,取第一个。 */
const maximizeIndicator = (win: Page): Locator => win.getByTestId('tab-maximize-indicator').first();
const run = (win: Page, id: string) => win.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);

/** 等授权弹窗出现,过防误触延迟后点按钮。 */
async function answerPrompt(win: Page, name: RegExp): Promise<void> {
  const button = win.getByRole('button', { name });
  await expect(button).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600);
  await button.click();
}

async function agentTerminal(win: Page, mcp: McpClient, grant: boolean): Promise<string> {
  const created = mcp.call<{ session_id: string }>('terminal.create_session', {});
  if (grant) await answerPrompt(win, GRANT_SESSION);
  const { session_id } = await created;
  await expect(dockTab(win, `terminal-${session_id}`)).toHaveCount(1, { timeout: 15_000 });
  return session_id;
}

/** 名为 panelId 的面板所在组是否占满 dock(最大化:其它组宽 / 高为 0)。 */
const groupFillsDock = (win: Page, panelId: string) =>
  win.evaluate((id) => {
    const group = document.querySelector(`[role=tab][data-panel-id="${id}"]`)?.closest('.dv-groupview');
    const dock = document.querySelector('.dv-dockview');
    if (!group || !dock) return false;
    const g = group.getBoundingClientRect();
    const d = dock.getBoundingClientRect();
    return Math.abs(g.width - d.width) <= 2 && Math.abs(g.height - d.height) <= 2;
  }, panelId);

test('编辑器组最大化 / 用户放大自己的终端后 agent 新建终端 → 不退出最大化;退出后 agent 终端正常显示', async () => {
  test.setTimeout(90_000);
  const { win, mcp } = await openWorkspace();
  // 用户终端(此时没有 grid 终端 → 作为 tab 进编辑器所在组);之后 agent 终端在它右侧分屏出新组(dockview addView 会退出最大化)
  const userPanelId = await userTerminal(win);
  await dockTab(win, 'editor').click();
  await maximizeEditorGroup(win);

  const a0 = await agentTerminal(win, mcp, true);
  await win.waitForTimeout(300);
  await expect(maximizeIndicator(win)).toBeVisible();
  expect(await groupFillsDock(win, 'editor')).toBe(true);

  // 用户退出最大化 → agent 终端可见且已按实际尺寸渲染
  await dockTab(win, 'editor').click({ button: 'right' });
  await win.getByRole('menuitem', { name: UNMAXIMIZE }).click();
  await expect(maximizeIndicator(win)).toHaveCount(0);
  await expect(dockTab(win, `terminal-${a0}`)).toBeVisible();
  await dockTab(win, `terminal-${a0}`).click();
  await expect
    .poll(() => win.locator(`[data-session-id="${a0}"] .xterm-screen, .dv-groupview:has([role=tab][data-panel-id="terminal-${a0}"]) .xterm-screen`).first().evaluate((el) => el.getBoundingClientRect().width), { timeout: 10_000 })
    .toBeGreaterThan(100);

  // 用户回到自己的终端并 ⇧⌘Enter 放大 → agent 再建终端(已授权,不弹窗,作为 tab 加进被藏起的 agent 组)→ 仍放大,焦点仍在用户终端
  await dockTab(win, userPanelId).click();
  await expect.poll(() => focusedInPanel(win, userPanelId), { timeout: 10_000 }).toBe(true);
  await run(win, 'terminal.zoom.toggle');
  await expect(maximizeIndicator(win)).toBeVisible();
  expect(await groupFillsDock(win, userPanelId)).toBe(true);

  await agentTerminal(win, mcp, false);
  await win.waitForTimeout(300);
  await expect(maximizeIndicator(win)).toBeVisible();
  expect(await groupFillsDock(win, userPanelId)).toBe(true);
  expect(await focusedInPanel(win, userPanelId)).toBe(true);
});

/** 新建用户终端(焦点进 xterm),返回其 dock 面板 id。 */
async function userTerminal(win: Page): Promise<string> {
  await run(win, 'terminal.new');
  await expect
    .poll(() => win.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea') ?? false), { timeout: 10_000 })
    .toBe(true);
  const id = await win.evaluate(
    () => document.activeElement?.closest('.dv-groupview')?.querySelector('.dv-tab.dv-active-tab [role=tab]')?.getAttribute('data-panel-id') ?? null,
  );
  expect(id).toMatch(/^terminal-/);
  return id!;
}

/** 先 ⌘\ 拆出第二个编辑器组(「最大化组」只在多组时提供),再把左侧编辑器组最大化。 */
async function maximizeEditorGroup(win: Page): Promise<void> {
  await win.locator('[data-editor-panel-root] .cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(win.locator('[role=tab][data-panel-id^="editor:"]')).toHaveCount(1, { timeout: 15_000 });
  await dockTab(win, 'editor').click({ button: 'right' });
  await win.getByRole('menuitem', { name: MAXIMIZE }).click();
  await expect(maximizeIndicator(win)).toBeVisible();
  expect(await groupFillsDock(win, 'editor')).toBe(true);
}

/** 焦点在 panelId 面板所在组里(xterm 输入框)。 */
const focusedInPanel = (win: Page, panelId: string) =>
  win.evaluate(
    (id) => document.activeElement?.closest('.dv-groupview')?.querySelector(`[role=tab][data-panel-id="${id}"]`) != null,
    panelId,
  );

test('编辑器组最大化时 agent debug.launch 撞断点 → 调试视图在后台建好,编辑器组仍最大化', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, mcp } = await openWorkspace();
  const line = win.locator('.cm-line').nth(1);
  await expect(line).toHaveText('  const sum = a + b;');
  const gutter = (await win.locator('.cm-breakpoint-gutter').first().boundingBox())!;
  const box = (await line.boundingBox())!;
  await win.mouse.click(gutter.x + gutter.width / 2, box.y + box.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
  const debugTab = win.locator('[role=tab][data-panel-id^="debug"]');
  await expect(debugTab).toHaveCount(0);
  await maximizeEditorGroup(win);

  const launched = mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'app.js') });
  await answerPrompt(win, GRANT_SESSION);
  const { session_id } = await launched;
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => win.locator('.cm-debug-exec-line').first().textContent(), { timeout: 15_000 }).toBe('  const sum = a + b;');
  await expect(debugTab).toHaveCount(1, { timeout: 10_000 });
  await win.waitForTimeout(300);
  await expect(maximizeIndicator(win)).toBeVisible();
  expect(await groupFillsDock(win, 'editor')).toBe(true);
  await mcp.call('debug.disconnect', { session_id });
});

/** agent 终端所在组弹出到子窗,关两窗焦点模拟并让子窗获焦;返回子窗页与子窗是否真拿到系统焦点。 */
async function agentTerminalInPopout(
  app: ElectronApplication,
  win: Page,
  mcp: McpClient,
): Promise<{ child: Page; childFocused: boolean }> {
  await run(win, 'terminal.new');
  const a0 = await agentTerminal(win, mcp, true);
  await dockTab(win, `terminal-${a0}`).click();
  await dockTab(win, `terminal-${a0}`)
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await expect(dockTab(child, `terminal-${a0}`)).toBeVisible({ timeout: 10_000 });

  for (const page of [win, child]) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
  });
  const childFocused = await app
    .evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL().includes('popout=1') ?? false)
    .catch(() => false);
  return { child, childFocused };
}

test('agent 终端在子窗、子窗获焦时 agent 请求授权 → 主窗 moveTop + 闪烁,子窗提示条「转到主窗口」激活主窗;子窗不能批准', async () => {
  test.setTimeout(90_000);
  const { app, win, ws, mcp } = await openWorkspace();
  const { child, childFocused } = await agentTerminalInPopout(app, win, mcp);
  // 记录层叠 / 闪烁(不执行:不打扰本机桌面)与窗口激活
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { __e2eAttention: string[] };
    g.__e2eAttention = [];
    const proto = BrowserWindow.prototype as unknown as {
      moveTop: (this: Electron.BrowserWindow) => void;
      flashFrame: (this: Electron.BrowserWindow, flag: boolean) => void;
    };
    const kind = (w: Electron.BrowserWindow) => (w.webContents.getURL().includes('popout=1') ? 'popout' : 'main');
    proto.moveTop = function () {
      g.__e2eAttention.push(`moveTop:${kind(this)}`);
    };
    proto.flashFrame = function (flag) {
      g.__e2eAttention.push(`flash:${String(flag)}:${kind(this)}`);
    };
  });
  const attention = () => app.evaluate(() => (globalThis as unknown as { __e2eAttention: string[] }).__e2eAttention);
  const focusCalls = await recordWindowFocusCalls(app);

  // 新的授权域(debug)→ 主窗弹窗
  const launched = mcp.call('debug.launch', { program: path.join(ws, 'app.js') }).then(
    () => 'granted',
    (err: unknown) => String(err),
  );
  await expect(win.getByRole('button', { name: DENY })).toBeVisible({ timeout: 15_000 });
  // 子窗:非模态提示条,只有「转到主窗口」,没有批准 / 拒绝
  const hint = child.locator('[data-agent-auth-popout-hint]');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(POPOUT_HINT);
  await expect(hint.getByRole('button')).toHaveCount(1);
  await expect(child.getByRole('button', { name: GRANT_SESSION })).toHaveCount(0);
  await expect(win.locator('[data-agent-auth-popout-hint]')).toHaveCount(0);
  if (childFocused) {
    await expect.poll(attention).toEqual(['moveTop:main', 'flash:true:main']);
  } else {
    markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证子窗获焦时主窗 moveTop');
    await expect.poll(attention).toContain('flash:true:main');
  }
  expect(await focusCalls()).toEqual([]);

  // 用户点「转到主窗口」→ 激活主窗
  await hint.getByRole('button', { name: POPOUT_HINT_FOCUS }).click();
  await expect.poll(async () => (await focusCalls()).filter((url) => !url.includes('popout=1')).length).toBeGreaterThan(0);

  // 主窗里拒绝 → 提示条消失、停止闪烁
  await answerPrompt(win, DENY);
  expect(await launched).not.toBe('granted');
  await expect(hint).toHaveCount(0);
  await expect.poll(attention).toContain('flash:false:main');
});

// 第 140 轮:主窗最小化时 macOS 上 focus() 无效(NativeWindowMac::Focus 对不可见窗口直接返回),「转到主窗口」须先 restore(VSCode
// doFocusWindow);授权弹窗开始显示时 agent 不还原 / 不 moveTop 最小化的主窗,只闪烁。最小化用 isMinimized 桩模拟,
// restore / focus / moveTop / flashFrame 只记录不执行(不打扰本机桌面)。
test('主窗最小化、子窗获焦时 agent 请求授权 → 只闪烁;子窗「转到主窗口」→ 主窗先 restore 再 focus', async () => {
  test.setTimeout(90_000);
  const { app, win, ws, mcp } = await openWorkspace();
  const { child, childFocused } = await agentTerminalInPopout(app, win, mcp);
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { __e2eWin: string[]; __e2eWinOrig: Record<string, unknown> };
    g.__e2eWin = [];
    const proto = BrowserWindow.prototype as unknown as Record<string, unknown>;
    g.__e2eWinOrig = Object.fromEntries(['isMinimized', 'restore', 'focus', 'moveTop', 'flashFrame'].map((k) => [k, proto[k]]));
    const kind = (w: Electron.BrowserWindow) => (w.webContents.getURL().includes('popout=1') ? 'popout' : 'main');
    const origIsMinimized = g.__e2eWinOrig.isMinimized as (this: Electron.BrowserWindow) => boolean;
    proto.isMinimized = function (this: Electron.BrowserWindow) {
      return kind(this) === 'main' ? true : origIsMinimized.call(this);
    };
    for (const name of ['restore', 'focus', 'moveTop'] as const) {
      proto[name] = function (this: Electron.BrowserWindow) {
        g.__e2eWin.push(`${name}:${kind(this)}`);
      };
    }
    proto.flashFrame = function (this: Electron.BrowserWindow, flag: boolean) {
      g.__e2eWin.push(`flash:${String(flag)}:${kind(this)}`);
    };
  });
  const calls = () => app.evaluate(() => (globalThis as unknown as { __e2eWin: string[] }).__e2eWin);
  try {
    const launched = mcp.call('debug.launch', { program: path.join(ws, 'app.js') }).then(
      () => 'granted',
      (err: unknown) => String(err),
    );
    await expect(win.getByRole('button', { name: DENY })).toBeVisible({ timeout: 15_000 });
    const hint = child.locator('[data-agent-auth-popout-hint]');
    await expect(hint).toBeVisible();
    if (!childFocused) markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证子窗获焦时不 moveTop 最小化的主窗');
    await expect.poll(calls).toEqual(['flash:true:main']);

    // 用户点「转到主窗口」→ 主窗先还原再激活
    await hint.getByRole('button', { name: POPOUT_HINT_FOCUS }).click();
    await expect.poll(async () => (await calls()).slice(1)).toEqual(['restore:main', 'focus:main']);

    await answerPrompt(win, DENY);
    expect(await launched).not.toBe('granted');
    await expect.poll(calls).toContain('flash:false:main');
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as { __e2eWinOrig: Record<string, unknown> };
      Object.assign(BrowserWindow.prototype, g.__e2eWinOrig);
    });
  }
});
