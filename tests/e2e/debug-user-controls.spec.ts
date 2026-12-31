// 用户接管 agent 的调试会话(真实 js-debug):gutter 设断点 → agent 经 MCP debug.launch → 停下时自动打开调试视图并定位
//(焦点留在资源管理器)→ F10 单步 → F5 继续 → 调试控制台 / debug.read_output 看到 console.log → ⇧F5 停止。
// BDD: src/__tests__/debug-user-controls/
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';
import { DOCK_POPOUT, editorTab } from './helpers/editor';
import {
  expectOsFocus,
  focusExpect as expect,
  isPageWindowFocused,
  markFocusUnverified,
  recordWindowFocusCalls,
} from './helpers/os-focus';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ADAPTER = path.join(REPO, 'scripts/debug-spike/.adapter/js-debug/src/dapDebugServer.js');
const GRANT_SESSION = /^(本次启动期间允许|Allow this launch|이번 실행 동안 허용)$/;
const DEBUG_CONSOLE_TAB = /^(调试控制台|Debug Console|디버그 콘솔)$/;

const PROGRAM = [
  'function add(a, b) {',
  '  const sum = a + b;',
  '  return sum;',
  '}',
  "console.log('before', 1);",
  'add(2, 3);',
  'add(4, 5);',
  "console.log('after');",
  '',
].join('\n');

/** 最小 MCP 客户端:经 scripts/continuo-mcp-stdio.mjs 连本实例的 <userData>/mcp.sock(不发 hello → 主窗)。 */
class McpClient {
  private readonly proc: ChildProcessWithoutNullStreams;
  private buf = '';
  private id = 0;
  private readonly waiters = new Map<number, (msg: { result?: { content?: Array<{ text: string }>; isError?: boolean } }) => void>();

  constructor(socket: string) {
    this.proc = spawn(process.execPath, [path.join(REPO, 'scripts/continuo-mcp-stdio.mjs')], {
      env: { ...process.env, CONTINUO_MCP_SOCKET: socket, CONTINUO_WINDOW_ID: '', CONTINUO_MCP_TOKEN: '' },
    });
    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buf += chunk.toString('utf8');
      for (let i = this.buf.indexOf('\n'); i >= 0; i = this.buf.indexOf('\n')) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        try {
          const msg = JSON.parse(line) as { id?: number };
          if (typeof msg.id === 'number') this.waiters.get(msg.id)?.(msg as never);
        } catch {
          // 非 JSON 行忽略
        }
      }
    });
  }

  rpc(method: string, params: unknown): Promise<{ result?: { content?: Array<{ text: string }>; isError?: boolean } }> {
    const id = ++this.id;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise((resolve) => this.waiters.set(id, resolve));
  }

  async init(): Promise<void> {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }

  async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const msg = await this.rpc('tools/call', { name, arguments: args });
    const text = msg.result?.content?.[0]?.text ?? '';
    if (msg.result?.isError) throw new Error(`${name} failed: ${text}`);
    // 工具错误可能以 JSON-RPC error 返回(无 result):带原始回复报错,不落到 JSON.parse('')。
    if (!text) throw new Error(`${name} returned no result: ${JSON.stringify(msg)}`);
    return JSON.parse(text) as T;
  }

  close(): void {
    this.proc.kill();
  }
}

const apps: ElectronApplication[] = [];
const dirs: string[] = [];
const clients: McpClient[] = [];

test.afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const execLineText = (win: Page) => win.locator('.cm-debug-exec-line').first().textContent();
const activeRole = (win: Page) =>
  win.evaluate(() => {
    const el = document.activeElement;
    return `${el?.getAttribute('role') ?? el?.tagName}:${el?.textContent?.trim() ?? ''}`;
  });

test('gutter 断点 + agent 启动 → 停下自动定位(不抢焦点)→ F10 / F5 → 控制台输出 → ⇧F5 停止', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'dbg-ud-'));
  const ws = mkdtempSync(path.join(base, 'dbg-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'app.js'), PROGRAM);
  writeFileSync(path.join(ws, 'notes.txt'), 'notes\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });

  // 1. 打开 app.js,点第 2 行左侧的断点 gutter → 红点(无会话:用户断点)
  await openTreeItem(win, 'app.js');
  const line2 = win.locator('.cm-line').nth(1);
  await expect(line2).toHaveText('  const sum = a + b;');
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const lineBox = await line2.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);

  // 2. agent 启动会话(首次调用经授权弹窗)
  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  const launched = mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'app.js') });
  const grant = win.getByRole('button', { name: GRANT_SESSION });
  await expect(grant).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600); // 授权按钮防误触延迟
  await grant.click();
  const { session_id } = await launched;

  // 3. 用户在资源管理器里(单击 notes.txt:预览打开,焦点留在树里);agent 让程序跑起来
  await explorerTreeItem(win, 'notes.txt').click();
  await expect.poll(() => activeRole(win)).toMatch(/^treeitem:.*notes\.txt/);
  const stop1 = mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  expect((await stop1).reason).toBe('breakpoint');

  // 停下:调试视图自动出现,app.js 定位到第 2 行(执行行),焦点仍在资源管理器树里、没被编辑器抢走。app.js 成为活动编辑器,
  // 「跟随活动编辑器」把树的焦点项连同 DOM 焦点带到 app.js 行(同 VSCode explorerView.selectResource:列表 setFocus + setSelection,
  // 列表只有一个焦点状态、DOM 焦点仍在列表上;见 explorer-auto-reveal README)
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(1, { timeout: 15_000 });
  expect(await execLineText(win)).toBe('  const sum = a + b;');
  await expect(win.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toBeVisible();
  await expect
    .poll(() =>
      win.evaluate(() => {
        const el = document.activeElement;
        const row = el?.getAttribute('role') === 'treeitem' ? el.querySelector('[data-explorer-name]') : null;
        return row ? `explorer:${row.textContent}` : `${el?.getAttribute('role') ?? el?.tagName}`;
      }),
    )
    .toBe('explorer:app.js');

  // 4. F10 单步跳过 → 第 3 行;F5 继续 → 第二次调用再停在第 2 行
  await win.keyboard.press('F10');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  return sum;');
  await win.keyboard.press('F5');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const sum = a + b;');

  // 5. 控制台与 debug.read_output 都看到 console.log
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await expect(win.getByRole('log')).toContainText('before 1', { timeout: 15_000 });
  const out = await mcp.call<{ entries: Array<{ output: string }> }>('debug.read_output', { session_id });
  expect(out.entries.map((e) => e.output).join('')).toContain('before 1');

  // 6. ⇧F5 停止 → 会话结束,执行行清掉,'after' 从未打印
  await win.keyboard.press('Shift+F5');
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(0, { timeout: 15_000 });
  // 停止 = disconnect:会话拆除(debuggee 结束事件可能先到,list 短暂显示 terminated)
  await expect
    .poll(async () => (await mcp.call<{ sessions: unknown[] }>('debug.list_sessions', {})).sessions, { timeout: 15_000 })
    .toEqual([]);
  await expect(win.getByRole('log')).not.toContainText('after');
});

// 第 233 轮 B 组:调试变量树的方向键不看修饰键,⌥⌘← / ⌥⌘→ 被树截住(preventDefault + stopPropagation)→ 全局「上 / 下一个编辑器」
// 不执行。带 ⌘ / Ctrl / Alt 的方向键不归树。BDD: src/__tests__/keyboard-focus-parity/
test('停下后焦点在变量树节点上按 ⌥⌘← / ⌥⌘→:切编辑器(不被树吞掉),节点不展开 / 收起', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.skip(process.platform !== 'darwin', '⌥⌘← / ⌥⌘→ 是 mac 的上 / 下一个编辑器');
  test.setTimeout(120_000);
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'dbg-ud-'));
  const ws = mkdtempSync(path.join(base, 'dbg-ws-'));
  dirs.push(ud, ws);
  // 局部变量里有一个对象(可展开节点)
  writeFileSync(path.join(ws, 'app.js'), 'function add(a, b) {\n  const obj = { x: a };\n  return obj.x + b;\n}\nadd(2, 3);\n');
  writeFileSync(path.join(ws, 'notes.txt'), 'notes\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });

  await openTreeItem(win, 'notes.txt');
  await openTreeItem(win, 'app.js');
  const line2 = win.locator('.cm-line').nth(2);
  await expect(line2).toHaveText('  return obj.x + b;');
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const lineBox = await line2.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);

  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  const launched = mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'app.js') });
  const grant = win.getByRole('button', { name: GRANT_SESSION });
  await expect(grant).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600);
  await grant.click();
  const { session_id } = await launched;
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(1, { timeout: 15_000 });

  await win.getByRole('tab', { name: /^(变量|Variables|변수)$/ }).click();
  // 可展开节点(作用域):← / → 会收起 / 展开它,便于看出按键是否被树处理
  const item = win.locator('[role=tree]:not([data-explorer-file-tree]) [role=treeitem][aria-expanded]').first();
  await expect(item).toBeVisible({ timeout: 15_000 });
  // 变量行是手形光标(VSCode list.css `.monaco-list.mouse-support .monaco-list-row { cursor: pointer }`;第 244 轮 B 组)
  await expect(item.locator('> div').first()).toHaveCSS('cursor', 'pointer');
  const expanded = await item.getAttribute('aria-expanded');
  const activeEditor = () => win.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  await expect.poll(() => activeEditor()).toMatch(/app\.js$/);

  await item.focus();
  await win.keyboard.press('Meta+Alt+ArrowLeft');
  await expect.poll(() => activeEditor(), { timeout: 10_000 }).toMatch(/notes\.txt$/);
  expect(await item.getAttribute('aria-expanded')).toBe(expanded);

  await item.focus();
  await win.keyboard.press('Meta+Alt+ArrowRight');
  await expect.poll(() => activeEditor(), { timeout: 10_000 }).toMatch(/app\.js$/);
  expect(await item.getAttribute('aria-expanded')).toBe(expanded);
});

// 第 301 轮 B 组:VSCode 变量 / 调用栈是同屏窗格,切换、折叠再展开不动变量树。切页签再切回、活动栏收起再打开调试视图后,
// 同一停内的展开状态与焦点记忆(roving tabindex)仍在,当前页签也保留。
test('变量树展开 / 焦点记忆:切到调用栈再切回仍在;活动栏收起再打开调试视图回到「变量」页签且仍展开', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith('function add(a, b) {\n  const obj = { x: a };\n  return obj.x + b;\n}\nadd(2, 3);\n');
  await clickGutterAt(win, 2, '  return obj.x + b;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');

  const variablesTab = win.getByRole('tab', { name: /^(变量|Variables|변수)$/ });
  await variablesTab.click();
  const obj = win.getByRole('treeitem', { name: /^obj: / });
  await expect(obj).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
  await obj.click();
  const x = win.getByRole('treeitem', { name: /^x: 2$/ });
  await expect(x).toBeVisible({ timeout: 10_000 });
  await x.focus();
  await expect(x).toHaveAttribute('tabindex', '0');

  await win.getByRole('tab', { name: /^(调用栈|Call Stack|호출 스택)$/ }).click();
  await expect(obj).toHaveCount(0);
  await variablesTab.click();
  await expect(obj).toHaveAttribute('aria-expanded', 'true');
  await expect(x).toBeVisible();
  await expect(x).toHaveAttribute('tabindex', '0');

  const runDebug = win.locator('aside').first().getByRole('button', { name: /^(运行和调试|Run and Debug|실행 및 디버그)$/ });
  await expect(runDebug).toHaveAttribute('aria-pressed', 'true');
  await runDebug.click();
  await expect(variablesTab).toHaveCount(0, { timeout: 10_000 });
  await runDebug.click();
  await expect(variablesTab).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(obj).toHaveAttribute('aria-expanded', 'true');
  await expect(x).toHaveAttribute('tabindex', '0');
});

const LOOP_PROGRAM = [
  'function add(a, b) {',
  '  const sum = a + b;',
  '  return sum;',
  '}',
  'add(2, 3);',
  'const end = Date.now() + 60000;',
  'let n = 0;',
  'while (Date.now() < end) n++;',
  '',
].join('\n');

const PAUSE = /^(暂停|Pause|일시 중지)/;
const CONTINUE = /^(继续|Continue|계속)/;
const focusInfo = (win: Page) =>
  win.evaluate(() => {
    const el = document.activeElement;
    if (el === null || el === document.body) return 'body';
    if (el.closest('.xterm')) return 'terminal';
    const cm = el.closest('.cm-editor');
    return cm ? `editor:${cm.querySelector('.cm-line')?.textContent ?? ''}` : (el.tagName ?? '');
  });

test('agent 停下不盖住用户正在打字的编辑器 / 终端;用户自己暂停 → 焦点进停止位置编辑器', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'dbg-ud-'));
  const ws = mkdtempSync(path.join(base, 'dbg-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'app.js'), LOOP_PROGRAM);
  writeFileSync(path.join(ws, 'lib.js'), '// lib');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });

  // app.js 第 2 行设断点,然后在 lib.js 里打字(app.js 被换下)
  await openTreeItem(win, 'app.js');
  const line2 = win.locator('.cm-line').nth(1);
  await expect(line2).toHaveText('  const sum = a + b;');
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const lineBox = await line2.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
  await openTreeItem(win, 'lib.js');
  await expect(win.locator('.cm-line').first()).toHaveText('// lib');
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('End');
  await win.keyboard.type(' a');
  await expect(win.locator('.cm-line').first()).toHaveText('// lib a');

  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  const launched = mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'app.js') });
  const grant = win.getByRole('button', { name: GRANT_SESSION });
  await expect(grant).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600);
  await grant.click();
  const { session_id } = await launched;
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('End');

  // (a) agent 让程序撞上断点:lib.js 不被换下,焦点留在 lib.js,继续打字进 lib.js
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe(
    'breakpoint',
  );
  await expect(win.getByRole('button', { name: CONTINUE }).first()).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(500);
  expect(await focusInfo(win)).toBe('editor:// lib a');
  await win.keyboard.type('b');
  await expect(win.locator('.cm-line').first()).toHaveText('// lib ab');

  // (b) ⌘T 终端(与编辑器同一 dock 组)获焦;agent 单步停下:编辑器不盖住终端,焦点留在终端
  await win.keyboard.press('ControlOrMeta+t');
  await expect.poll(() => focusInfo(win), { timeout: 15_000 }).toBe('terminal');
  await mcp.call('debug.step_over', { session_id });
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  await win.waitForTimeout(500);
  expect(await focusInfo(win)).toBe('terminal');
  await expect(win.locator('.xterm').first()).toBeVisible();

  // (c) 用户自己操作:工具栏「继续」→ 程序进入循环;「暂停」→ 停下,焦点进停止位置(app.js)的编辑器
  await win.getByRole('button', { name: CONTINUE }).first().click();
  const pause = win.getByRole('button', { name: PAUSE }).first();
  await expect(pause).toBeEnabled({ timeout: 15_000 });
  await win.waitForTimeout(300);
  await pause.click();
  await expect.poll(() => focusInfo(win), { timeout: 15_000 }).toBe('editor:function add(a, b) {');
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(1);

  await win.keyboard.press('Shift+F5');
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(0, { timeout: 15_000 });
});

// 调试适配器被杀(BDD: src/__tests__/debug-adapter-crash/):会话结束、在途 wait_for_stop 明确失败、list 标 terminated、
// 窗口提示「调试适配器进程意外终止」,调试视图不再显示运行中的会话(「暂停」按钮消失)。
test('调试适配器进程被杀 → 会话结束并提示,在途 wait_for_stop 得到明确错误', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.skip(process.platform === 'win32', 'pgrep');
  test.setTimeout(120_000);
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'dbg-ud-'));
  const ws = mkdtempSync(path.join(base, 'dbg-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'app.js'), LOOP_PROGRAM);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);

  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  // 本用例不先做界面操作:窗口主框架尚未加载完时授权弹窗按设计直接拒绝(「…is reloading… retry in a few
  // seconds」),像真实 agent 一样只对这条错误重试。
  const launchWhenReady = async (): Promise<{ session_id: string }> => {
    for (const deadline = Date.now() + 15_000; ; ) {
      try {
        return await mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'app.js') });
      } catch (err) {
        if (Date.now() > deadline || !/is reloading and cannot show an authorization prompt/.test(String(err))) throw err;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  };
  const launched = launchWhenReady();
  const grant = win.getByRole('button', { name: GRANT_SESSION });
  await expect(grant).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600);
  await grant.click();
  const { session_id } = await launched;

  // 程序跑进 60s 循环(无断点):wait_for_stop 在途,调试视图显示运行中(「暂停」可用)
  // MCP 工具错误以 JSON-RPC error 返回(非 result.isError):取原始回复里的错误文本。
  const waiting = mcp
    .rpc('tools/call', { name: 'debug.wait_for_stop', arguments: { session_id, timeout_ms: 60_000 } })
    .then((msg) => JSON.stringify(msg));
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.debug'));
  await expect(win.getByRole('button', { name: PAUSE }).first()).toBeEnabled({ timeout: 15_000 });

  // 只杀本实例主进程派生的 adapter 子进程
  const mainPid = app.process().pid!;
  const adapterPids = execFileSync('pgrep', ['-P', String(mainPid), '-f', 'dapDebugServer'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map(Number);
  expect(adapterPids.length).toBe(1);
  process.kill(adapterPids[0]!, 'SIGKILL');

  expect(await waiting).toMatch(/debug adapter process has terminated unexpectedly/);
  const listed = await mcp.call<{ sessions: Array<{ session_id: string; state: string }> }>('debug.list_sessions', {});
  expect(listed.sessions.find((s) => s.session_id === session_id)?.state).toBe('terminated');
  await expect(
    win.getByText(/(Debug adapter process has terminated unexpectedly|调试适配器进程意外终止|디버그 어댑터 프로세스가 예기치 않게 종료)/).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(win.getByRole('button', { name: PAUSE })).toHaveCount(0, { timeout: 15_000 });
});

// 断点随文本移动 / 文件删除(BDD: src/__tests__/debug-user-controls/ README「4」)。
async function openWorkspaceWith(program: string): Promise<{ win: Page; ws: string; ud: string }> {
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'dbg-ud-'));
  const ws = mkdtempSync(path.join(base, 'dbg-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'app.js'), program);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  await openTreeItem(win, 'app.js');
  return { win, ws, ud };
}

async function clickGutterAt(win: Page, lineIndex: number, text: string): Promise<void> {
  const line = win.locator('.cm-line').nth(lineIndex);
  await expect(line).toHaveText(text);
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const lineBox = await line.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
}

/** 红点所在行的文本。 */
const markedLineText = (win: Page) =>
  win.evaluate(() => {
    const marker = document.querySelector('.cm-debug-breakpoint-marker')?.getBoundingClientRect();
    if (!marker) return null;
    const y = marker.top + marker.height / 2;
    return (
      [...document.querySelectorAll('.cm-line')].find((l) => {
        const box = l.getBoundingClientRect();
        return y >= box.top && y <= box.bottom;
      })?.textContent ?? null
    );
  });

async function agentLaunch(win: Page, ud: string, program: string): Promise<{ mcp: McpClient; session_id: string }> {
  const mcp = new McpClient(path.join(ud, 'mcp.sock'));
  clients.push(mcp);
  await mcp.init();
  const launched = mcp.call<{ session_id: string }>('debug.launch', { program });
  const grant = win.getByRole('button', { name: GRANT_SESSION });
  await expect(grant).toBeVisible({ timeout: 15_000 });
  await win.waitForTimeout(600); // 授权按钮防误触延迟
  await grant.click();
  return { mcp, session_id: (await launched).session_id };
}

test('文首插入 3 行并保存 → 断点随 add(2, 3); 移到第 9 行,launch 停在 add(2, 3);', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  await clickGutterAt(win, 5, 'add(2, 3);');

  await win.locator('.cm-line').first().click();
  await win.keyboard.press('Meta+ArrowUp');
  await win.keyboard.type('const x = 1;\nconst y = 2;\nconst z = 3;\n');
  await expect.poll(() => markedLineText(win)).toBe('add(2, 3);');
  await win.keyboard.press('Meta+s');
  await expect.poll(() => readFileSync(path.join(ws, 'app.js'), 'utf8').startsWith('const x = 1;')).toBe(true);

  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  const stop = await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  expect(stop.reason).toBe('breakpoint');
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(1, { timeout: 15_000 });
  expect(await execLineText(win)).toBe('add(2, 3);');
  await mcp.call('debug.disconnect', { session_id });
});

test('断点所在文件被外部删除后重建同名文件 → 断点不复活,launch 不再停下', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  await clickGutterAt(win, 1, '  const sum = a + b;');
  // 改一处(断点之后)让 tab 变脏:删除后 tab 留着并标「已删除」,据此知道删除事件已处理
  await win.locator('.cm-line').last().click();
  await win.keyboard.type('// edited');
  rmSync(path.join(ws, 'app.js'));
  await expect(editorTab(win, /app\.js/)).toContainText(/[(（](Deleted|已删除|삭제됨)[)）]/, { timeout: 15_000 });
  writeFileSync(path.join(ws, 'app.js'), PROGRAM);

  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  // 没有断点:程序跑完,wait_for_stop 以会话结束报错(MCP 工具错误以 JSON-RPC error 返回)
  const result = await mcp.rpc('tools/call', { name: 'debug.wait_for_stop', arguments: { session_id, timeout_ms: 30_000 } });
  expect(JSON.stringify(result)).not.toContain('"reason');
  expect(JSON.stringify(result)).toMatch(/error/i);
});

// 第 310 轮 B1:VSCode 编辑器左侧从外到内 glyph margin(断点)→ 行号 → 折叠(贴正文);此前断点列在折叠右侧紧贴正文。
test('gutter 顺序:断点列在行号左侧、折叠贴正文;点断点列切换断点,点行号选行不设断点', async () => {
  const { win } = await openWorkspaceWith(PROGRAM);
  await expect(win.locator('.cm-line').nth(1)).toHaveText('  const sum = a + b;');
  const order = await win.locator('.cm-gutters').first().evaluate((el) =>
    [...el.querySelectorAll(':scope > .cm-gutter')].map((g) => ({
      cls: ['cm-breakpoint-gutter', 'cm-lineNumbers', 'cm-foldGutter'].find((c) => g.classList.contains(c)) ?? g.className,
      x: g.getBoundingClientRect().x,
    })),
  );
  expect(order.map((g) => g.cls)).toEqual(['cm-breakpoint-gutter', 'cm-lineNumbers', 'cm-foldGutter']);
  expect(order[0]!.x).toBeLessThan(order[1]!.x);
  expect(order[1]!.x).toBeLessThan(order[2]!.x);

  await clickGutterAt(win, 1, '  const sum = a + b;');
  await expect.poll(() => markedLineText(win)).toBe('  const sum = a + b;');
  const line3 = await win.locator('.cm-line').nth(2).boundingBox();
  const numbers = await win.locator('.cm-lineNumbers').first().boundingBox();
  await win.mouse.click(numbers!.x + numbers!.width / 2, line3!.y + line3!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const line2 = await win.locator('.cm-line').nth(1).boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, line2!.y + line2!.height / 2);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(0);
});

// 第 293 轮 B 组:用户断点按工作区存储(VSCode debugStorage StorageScope.WORKSPACE),换文件夹后不再显示上一个文件夹的,切回恢复。
test('wsA 设断点 → 换到 wsB 后「打开文件…」打开 wsA 的 app.js 无红点;切回 wsA 红点恢复', async () => {
  test.setTimeout(90_000);
  const { win, ws } = await openWorkspaceWith(PROGRAM);
  const app = apps.at(-1)!;
  await clickGutterAt(win, 1, '  const sum = a + b;');
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const wsB = mkdtempSync(path.join(base, 'dbg-wsb-'));
  dirs.push(wsB);
  writeFileSync(path.join(wsB, 'other.js'), 'console.log(1);\n');
  const pick = (picked: string) =>
    app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
    }, picked);

  await pick(wsB);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
  await expect(explorerTreeItem(win, 'other.js')).toBeVisible({ timeout: 15_000 });
  await pick(path.join(ws, 'app.js'));
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFile'))).toBe(true);
  await expect(win.locator('.cm-line').nth(1)).toHaveText('  const sum = a + b;', { timeout: 15_000 });
  await win.waitForTimeout(500);
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(0);

  await pick(ws);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
  await openTreeItem(win, 'app.js');
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => markedLineText(win)).toBe('  const sum = a + b;');
});

// 第 295 轮 A1 复审:换文件夹后旧文件夹的会话仍在运行(gutter 增删不再同步给它)。此前只要有会话就只画会话断点:新文件夹里
// 点 gutter 不出红点、再点仍是新增(删不掉),断开旧会话后红点才冒出来。
test('wsA 停在断点 → 换到 wsB:点 gutter 出红点、再点删除;断开 wsA 的会话后红点不变', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  const app = apps.at(-1)!;
  await clickGutterAt(win, 1, '  const sum = a + b;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  const stop = await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  expect(stop.reason).toBe('breakpoint');

  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const wsB = mkdtempSync(path.join(base, 'dbg-wsb-'));
  dirs.push(wsB);
  writeFileSync(path.join(wsB, 'b.js'), 'function mul(a, b) {\n  const p = a * b;\n  return p;\n}\nmul(2, 3);\n');
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, wsB);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
  await openTreeItem(win, 'b.js');
  const editor = win.locator('.cm-editor', { has: win.locator('.cm-line', { hasText: 'function mul(a, b) {' }) });
  const line = editor.locator('.cm-line').nth(1);
  await expect(line).toHaveText('  const p = a * b;', { timeout: 15_000 });
  const markers = editor.locator('.cm-debug-breakpoint-marker');
  const click = async () => {
    const gutter = await editor.locator('.cm-breakpoint-gutter').boundingBox();
    const box = await line.boundingBox();
    await win.mouse.click(gutter!.x + gutter!.width / 2, box!.y + box!.height / 2);
  };
  await click();
  await expect(markers).toHaveCount(1, { timeout: 15_000 });
  await click();
  await expect(markers).toHaveCount(0, { timeout: 15_000 });
  await click();
  await expect(markers).toHaveCount(1, { timeout: 15_000 });

  await mcp.call('debug.disconnect', { session_id });
  await expect
    .poll(async () => JSON.stringify(await mcp.call('debug.list_sessions', {})), { timeout: 15_000 })
    .not.toContain(session_id);
  await win.waitForTimeout(500); // 等 renderer 收到会话结束
  await expect(markers).toHaveCount(1);
});

test('只改大小写的改名(app.js → App.js)→ 旧断点删除;在 App.js 上设再删后 launch 不再停下', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.skip(process.platform !== 'darwin', '大小写不敏感的文件系统(macOS 默认)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  await clickGutterAt(win, 1, '  const sum = a + b;');

  const row = explorerTreeItem(win, 'app.js');
  await row.click();
  await row.press('F2');
  const input = win.locator('[role=treeitem] input');
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.fill('App.js');
  await input.press('Enter');
  await expect.poll(() => readdirSync(ws)).toEqual(['App.js']);
  await expect(editorTab(win, /App\.js/)).toBeVisible({ timeout: 10_000 });
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(0);
  await win.waitForTimeout(1_500); // main 的目录监视处理改名(删掉旧拼写上的断点)

  // 在新拼写上设、再删
  await clickGutterAt(win, 1, '  const sum = a + b;');
  await win.locator('.cm-debug-breakpoint-marker').click();
  await expect(win.locator('.cm-debug-breakpoint-marker')).toHaveCount(0);

  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'App.js'));
  const result = await mcp.rpc('tools/call', { name: 'debug.wait_for_stop', arguments: { session_id, timeout_ms: 30_000 } });
  expect(JSON.stringify(result)).not.toContain('"reason');
  expect(JSON.stringify(result)).toMatch(/error/i);
});

const CRASH_PROGRAM = [
  'function add(a, b) {',
  '  const sum = a + b;',
  '  return sum;',
  '}',
  "console.log('hi2');",
  'add(2, 3);',
  "throw new Error('x2');",
  '',
].join('\n');
const UNVERIFIED = /^(Unverified Breakpoint|未验证的断点|확인되지 않은 중단점)$/;
const EVALUATE_INPUT = /^(Evaluate expression|表达式求值|식 평가)$/;
const BREAKPOINTS_TAB = /^(Breakpoints|断点|중단점)$/;

// BDD: src/__tests__/debug-user-controls/ README「2」、src/__tests__/51-debug-breakpoint-ui/ README「未验证的断点」。
test('未验证断点:本地化提示 + gutter 灰色空心;求值失败显示适配器的错误文案;程序崩溃的异常栈进调试控制台', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(CRASH_PROGRAM);
  await clickGutterAt(win, 1, '  const sum = a + b;');
  // 从未加载的文件上的断点:整个会话都未验证(js-debug 父连接回未本地化的键 breakpoint.provisionalBreakpoint)
  writeFileSync(path.join(ws, 'unused.js'), 'module.exports = 1;\n');
  await openTreeItem(win, 'unused.js');
  const unusedEditor = win.locator('.cm-editor', { has: win.locator('.cm-line', { hasText: 'module.exports = 1;' }) });
  const unusedLine = unusedEditor.locator('.cm-line').first();
  await expect(unusedLine).toBeVisible({ timeout: 10_000 });
  const gutter = await unusedEditor.locator('.cm-breakpoint-gutter').boundingBox();
  const lineBox = await unusedLine.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(unusedEditor.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);
  // 没有会话:用户断点是实心红点
  await expect(unusedEditor.locator('.cm-debug-breakpoint-unverified')).toHaveCount(0);

  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  const stop = await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  expect(stop.reason).toBe('breakpoint');
  // (焦点在 unused.js 编辑器里:agent 的停下不换下它,app.js 的执行行不一定可见,这里不查)

  // 1. 断点页:未验证的断点显示本地化提示,不显示原始键
  await win.getByRole('tab', { name: BREAKPOINTS_TAB }).click();
  await expect(win.getByText(UNVERIFIED)).toHaveCount(1, { timeout: 15_000 });
  await expect(win.getByText('breakpoint.provisionalBreakpoint')).toHaveCount(0);
  // 2. gutter:unused.js 上的断点是灰色空心(读屏「未验证的断点」),app.js 命中的断点仍是实心
  await editorTab(win, /unused\.js/).click();
  const hollow = unusedEditor.locator('.cm-debug-breakpoint-unverified');
  await expect(hollow).toHaveCount(1, { timeout: 15_000 });
  await expect(hollow).toHaveAttribute('aria-label', UNVERIFIED);

  // 3. 控制台求值失败:显示 adapter 的错误文案(body.error.format),不是「DAP request N failed」
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  await input.fill('nonexistent_var');
  await input.press('Enter');
  await expect(win.getByRole('log')).toContainText('nonexistent_var is not defined', { timeout: 15_000 });
  await expect(win.getByRole('log')).not.toContainText('DAP request');

  // 4. 继续 → 程序抛错崩溃:异常栈(child 结束之后才由父连接发出)也显示在保留的控制台里
  await mcp.call('debug.continue', { session_id });
  await expect(win.getByRole('log')).toContainText('Error: x2', { timeout: 15_000 });
  await expect(win.getByRole('log')).toContainText('hi2');
  await expect(win.getByText(/^(ended|已结束|종료됨)$/)).toBeVisible();
  const out = await mcp.call<{ entries: Array<{ output: string }> }>('debug.read_output', { session_id });
  expect(out.entries.map((e) => e.output).join('')).toContain('Error: x2');
  await mcp.call('debug.disconnect', { session_id });
});

// 第 125 轮 B 组审计:调试视图弹出到 popout 子窗 / 关子窗收回后,scrollTop 归零的 scroll 事件让控制台不再跟随新输出(同输出面板)。
const SCROLL_PROGRAM = [
  "for (let i = 0; i < 300; i++) console.log('dbg line ' + i);",
  'const mid = 1;',
  "for (let i = 300; i < 350; i++) console.log('dbg line ' + i);",
  'setTimeout(() => {}, 60000);',
  '',
].join('\n');

test('调试控制台在底部跟随时弹出到子窗 / 收回主窗 → 仍在底部,继续运行后的输出照常跟随', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(SCROLL_PROGRAM);
  const app = apps[apps.length - 1]!;
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await expect(win.getByRole('log')).toContainText('dbg line 299', { timeout: 15_000 });
  const gap = (page: Page) =>
    page.getByRole('log').evaluate((el) => {
      const max = el.scrollHeight - el.clientHeight;
      return { max, gap: Math.max(0, Math.round(max - el.scrollTop)) }; // scrollTop 可能带小数(-0 归 0)
    });
  await expect.poll(async () => (await gap(win)).gap).toBe(0);
  expect((await gap(win)).max).toBeGreaterThan(0);

  await win
    .getByRole('log')
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await expect(child.getByRole('log')).toBeVisible({ timeout: 10_000 });
  await child.waitForTimeout(300);
  expect((await gap(child)).gap).toBe(0);
  await app.evaluate(({ BrowserWindow }) => {
    const [main, ...rest] = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id);
    for (const w of rest) w.close();
    main?.focus();
  });
  await expect.poll(() => app.windows().length).toBe(1);
  await expect(win.getByRole('log')).toBeVisible();
  await win.waitForTimeout(300);
  expect((await gap(win)).gap).toBe(0);

  await mcp.call('debug.continue', { session_id });
  await expect(win.getByRole('log')).toContainText('dbg line 349', { timeout: 15_000 });
  await expect.poll(async () => (await gap(win)).gap).toBe(0);
  await mcp.call('debug.disconnect', { session_id });
});

const consoleGap = (page: Page) =>
  page.getByRole('log').evaluate((el) => Math.max(0, Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)));
const consoleFollows = (page: Page) => page.getByRole('log').evaluate((el) => el.hasAttribute('data-keep-scroll-bottom'));

// 第 318 轮 B 组:持续有输出时键盘 End 平滑滚到按键时的底部,途中新行加入,停下时离新底部还差几行 → 不恢复跟随。
// VSCode repl.ts onDidChangeContentHeight 按内容变化前的高度(previousTreeScrollHeight)判断最后一行是否可见。
const TICK_PROGRAM = [
  'let i = 0;',
  'const mid = 1;',
  "setInterval(() => console.log('tick ' + i++), 50);",
  '',
].join('\n');

test('调试控制台:每秒 20 行持续输出时上滚停止跟随,按 End 滚回底部 → 恢复跟随,之后的输出照常跟随', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 80', { timeout: 15_000 });

  for (let round = 0; round < 3; round++) {
    await log.hover();
    await win.mouse.wheel(0, -400);
    await expect.poll(() => consoleFollows(win)).toBe(false);
    await win.waitForTimeout(500);
    expect(await consoleGap(win)).toBeGreaterThan(100);
    await log.focus();
    await win.keyboard.press('End');
    await expect.poll(() => consoleFollows(win), { timeout: 3_000 }).toBe(true);
    await win.waitForTimeout(1_000);
    expect(await consoleGap(win)).toBeLessThanOrEqual(1);
  }
  await mcp.call('debug.disconnect', { session_id });
});

// 第 322 轮 A1:满 1000 行后每来一行从顶部丢一行(scrollHeight 不变)。浏览器滚动锚定在 End 平滑滚动途中不断回调 scrollTop,
// 停下时到不了底部、不恢复跟随;上滚 400px 也被拉到更远。关掉锚定、由控制台自己补偿丢行(用户滚动时不补偿)。
const FULL_TICK_PROGRAM = [
  'let i = 0;',
  'const mid = 1;',
  "for (let k = 0; k < 1100; k++) console.log('fill ' + k);",
  "setInterval(() => console.log('tick ' + i++), 50);",
  '',
].join('\n');

test('调试控制台:满 1000 行后每 50ms 一行,上滚 400px 不被拉远、内容不动,按 End 回到底部恢复跟随(五次)', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(FULL_TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 20', { timeout: 15_000 });
  await expect(log.locator(':scope > [data-category]')).toHaveCount(1000);
  // 视口顶部那行的文字
  const topText = () =>
    log.evaluate((el) => {
      const top = el.getBoundingClientRect().top + 9;
      return Array.from(el.querySelectorAll(':scope > [data-category]')).find((row) => row.getBoundingClientRect().bottom > top)
        ?.textContent;
    });

  for (let round = 0; round < 5; round++) {
    await log.hover();
    await win.mouse.wheel(0, -400);
    await expect.poll(() => consoleFollows(win)).toBe(false);
    await win.waitForTimeout(500);
    const gap = await consoleGap(win);
    expect(gap).toBeGreaterThan(100);
    expect(gap).toBeLessThan(600);
    const viewing = await topText();
    await win.waitForTimeout(500); // 期间丢了约 10 行
    expect(await topText()).toBe(viewing);
    await log.focus();
    await win.keyboard.press('End');
    await expect.poll(() => consoleFollows(win), { timeout: 3_000 }).toBe(true);
    await win.waitForTimeout(1_000);
    expect(await consoleGap(win)).toBeLessThanOrEqual(1);
  }
  await mcp.call('debug.disconnect', { session_id });
});

// 第 322 轮 A1:输出很快时 PageUp 的平滑滚动尚未出 scroll 事件新行就到了,被拉回底部、停不了跟随。同输出面板:上滚键立即停止跟随。
// 总行数留在 1000 以内(不触发顶部丢行,与上一用例分开)。
const FAST_TICK_PROGRAM = [
  'let i = 0;',
  'const mid = 1;',
  "for (let k = 0; k < 60; k++) console.log('fill ' + k);",
  "const timer = setInterval(() => { console.log('tick ' + i++); if (i >= 930) clearInterval(timer); }, 5);",
  '',
].join('\n');

test('调试控制台:每 5ms 一行时在输出区按 PageUp 立即停止跟随,不被拉回底部(五次)', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(FAST_TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 50', { timeout: 15_000 });
  await log.focus();

  for (let round = 0; round < 5; round++) {
    await win.keyboard.press('End');
    await expect.poll(() => consoleFollows(win), { timeout: 3_000 }).toBe(true);
    await win.waitForTimeout(300);
    await win.keyboard.press('PageUp');
    await expect.poll(() => consoleFollows(win), { timeout: 1_000 }).toBe(false);
    await win.waitForTimeout(500);
    expect(await consoleFollows(win)).toBe(false);
    expect(await consoleGap(win)).toBeGreaterThan(50);
  }
  await mcp.call('debug.disconnect', { session_id });
});

// 第 323 轮 A1:关掉滚动锚定后,不跟随时调窄控制台(折行变多)视口不再保持;再上滚后下一行输出按过时的参照行「补偿」,
// 视口跳走上万像素(1000 行以内并没有丢行)。
const LONG_LINES_PROGRAM = [
  'let i = 0;',
  'const mid = 1;',
  "for (let k = 0; k < 300; k++) console.log('long ' + k + ' ' + 'word '.repeat(40));",
  "const timer = setInterval(() => { console.log('tick ' + i++); if (i >= 100) clearInterval(timer); }, 3000);",
  '',
].join('\n');

test('调试控制台:不跟随时拖分隔条调窄 → 当下视口内容不动;再上滚后下一行输出视口不跳', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(LONG_LINES_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 1', { timeout: 15_000 });
  // 视口顶部那行的文字
  const topText = () =>
    log.evaluate((el) => {
      const top = el.getBoundingClientRect().top + 9;
      return Array.from(el.querySelectorAll(':scope > [data-category]')).find((row) => row.getBoundingClientRect().bottom > top)
        ?.textContent;
    });
  await log.hover();
  await win.mouse.wheel(0, -3000);
  await expect.poll(() => consoleFollows(win)).toBe(false);
  await win.waitForTimeout(800);
  // 刚来一行之后开始:拖分隔条、再上滚都落在两行输出之间(每 3 秒一行)
  const rows = log.locator(':scope > [data-category]');
  const count = await rows.count();
  await expect(rows).toHaveCount(count + 1, { timeout: 5_000 });

  // 与控制台左 / 右边缘相邻的竖向分隔条,往收窄控制台的方向拖 100px
  const drag = await log.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let best: { x: number; y: number; dx: number; dist: number } | null = null;
    for (const sash of Array.from(document.querySelectorAll<HTMLElement>('.dv-sash'))) {
      const r = sash.getBoundingClientRect();
      if (r.width === 0 || r.width > 12 || r.height < 100 || r.bottom < box.top || r.top > box.bottom) continue;
      const x = r.left + r.width / 2;
      for (const [edge, dx] of [[box.left, 100], [box.right, -100]] as const) {
        const dist = Math.abs(x - edge);
        if (dist < 40 && (!best || dist < best.dist)) best = { x, y: Math.max(r.top, box.top) + 40, dx, dist };
      }
    }
    return best;
  });
  expect(drag).not.toBeNull();
  const widthBefore = (await log.boundingBox())!.width;
  const viewing = await topText();
  await win.mouse.move(drag!.x, drag!.y);
  await win.mouse.down();
  await win.mouse.move(drag!.x + drag!.dx, drag!.y, { steps: 10 });
  await win.mouse.up();
  await expect.poll(async () => (await log.boundingBox())!.width).toBeLessThan(widthBefore - 50);
  expect(await topText()).toBe(viewing);
  expect(await consoleFollows(win)).toBe(false);

  await log.hover();
  await win.mouse.wheel(0, -300);
  await win.waitForTimeout(800);
  const top = await log.evaluate((el) => el.scrollTop);
  const after = await topText();
  await expect(rows).toHaveCount(count + 2, { timeout: 5_000 }); // 等下一行输出
  expect(Math.abs((await log.evaluate((el) => el.scrollTop)) - top)).toBeLessThanOrEqual(1);
  expect(await topText()).toBe(after);
  await mcp.call('debug.disconnect', { session_id });
});

// 视口顶部那行的文字
const consoleTopText = (log: Locator) =>
  log.evaluate((el) => {
    const top = el.getBoundingClientRect().top + 9;
    return Array.from(el.querySelectorAll(':scope > [data-category]')).find((row) => row.getBoundingClientRect().bottom > top)
      ?.textContent;
  });

// 第 324 轮 A1:关掉滚动锚定后,不跟随时 ⌘- 缩放(视口高度变、宽度几乎不变)浏览器自行改了 scrollTop,正在看的内容跳走约 60 行。
test('调试控制台:不跟随时焦点在输出区按 ⌘- / ⌘= 缩放 → 视口顶部那行不变', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(LONG_LINES_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 1', { timeout: 15_000 });
  await log.hover();
  await win.mouse.wheel(0, -3000);
  await expect.poll(() => consoleFollows(win)).toBe(false);
  await win.waitForTimeout(800);
  await log.focus();
  const viewing = await consoleTopText(log);
  expect(viewing).toMatch(/^long \d+ /);
  for (const key of ['Meta+Minus', 'Meta+Equal', 'Meta+Equal']) {
    const height = await log.evaluate((el) => el.clientHeight);
    await win.keyboard.press(key);
    await expect.poll(() => log.evaluate((el) => el.clientHeight)).not.toBe(height);
    await win.waitForTimeout(500);
    expect(await consoleTopText(log)).toBe(viewing);
    expect(await consoleFollows(win)).toBe(false);
  }
  await mcp.call('debug.disconnect', { session_id });
});

// 第 324 轮 A1:活动栏收起再展开「运行与调试」(控制台重挂)按像素 scrollTop 恢复,隐藏期间满 1000 行后顶部丢了行 → 内容错开。
test('调试控制台:满 1000 行不跟随时收起调试视图,期间继续输出,再展开 → 视口顶部那行不变', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(FULL_TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 20', { timeout: 15_000 });
  await expect(log.locator(':scope > [data-category]')).toHaveCount(1000);
  await log.hover();
  await win.mouse.wheel(0, -2000);
  await expect.poll(() => consoleFollows(win)).toBe(false);
  await win.waitForTimeout(500);
  const viewing = await consoleTopText(log);
  expect(viewing).toMatch(/^fill \d+$/);

  const runDebug = win.locator('aside').first().getByRole('button', { name: /^(运行和调试|Run and Debug|실행 및 디버그)$/ });
  await runDebug.click();
  await expect(log).toHaveCount(0, { timeout: 10_000 });
  await win.waitForTimeout(1_500); // 期间丢约 30 行
  await runDebug.click();
  await expect(log).toBeVisible({ timeout: 10_000 });
  expect(await consoleFollows(win)).toBe(false);
  expect(await consoleTopText(log)).toBe(viewing);
  await win.waitForTimeout(500); // 之后继续丢行仍保持
  expect(await consoleTopText(log)).toBe(viewing);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 325 轮 A1:同组切到「搜索」再切回(dockview 只卸下内容 DOM、组件不卸载)→ keepScrollWhileHidden 按像素写回,
// 其 scroll 事件按错开后的位置重记参照行 → 视口错开约 29 行且不恢复。
test('调试控制台:满 1000 行不跟随时同组切到「搜索」,期间继续输出,再切回 → 视口顶部那行不变', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(FULL_TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await mcp.call('debug.continue', { session_id });
  const log = win.getByRole('log');
  await expect(log).toContainText('tick 20', { timeout: 15_000 });
  await expect(log.locator(':scope > [data-category]')).toHaveCount(1000);
  await log.hover();
  await win.mouse.wheel(0, -2000);
  await expect.poll(() => consoleFollows(win)).toBe(false);
  await win.waitForTimeout(500);
  const viewing = await consoleTopText(log);
  expect(viewing).toMatch(/^fill \d+$/);

  const bar = win.locator('aside').first();
  await bar.getByRole('button', { name: /^(搜索|Search|검색)$/ }).click();
  await expect(log).toHaveCount(0, { timeout: 10_000 });
  await win.waitForTimeout(1_500); // 期间丢约 30 行
  await bar.getByRole('button', { name: /^(运行和调试|Run and Debug|실행 및 디버그)$/ }).click();
  await expect(log).toBeVisible({ timeout: 10_000 });
  expect(await consoleFollows(win)).toBe(false);
  await win.waitForTimeout(300); // 写回的 scroll 事件已派发
  expect(await consoleTopText(log)).toBe(viewing);
  await win.waitForTimeout(500); // 之后继续丢行仍保持
  expect(await consoleTopText(log)).toBe(viewing);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 318 轮 B 组:换会话后沿用上一会话「已停止跟随」与滚动位置 → 新会话输出不跟随。VSCode repl.ts selectSession 后 revealLastElement。
// 同一会话切页签仍保留滚动与跟随状态(第 301 轮 debugViewMemory)。
test('调试控制台:会话 A 上滚停止跟随(切页签再切回仍保留)→ 断开 A 启动 B → B 的输出跟随到末尾', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(SCROLL_PROGRAM);
  writeFileSync(
    path.join(ws, 'b.js'),
    "setTimeout(() => { for (let i = 0; i < 300; i++) console.log('b line ' + i); }, 800);\nsetTimeout(() => {}, 60000);\n",
  );
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id: a } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id: a, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const log = win.getByRole('log');
  await expect(log).toContainText('dbg line 299', { timeout: 15_000 });
  await expect.poll(() => consoleGap(win)).toBe(0);
  await log.hover();
  await win.mouse.wheel(0, -100_000);
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await consoleFollows(win)).toBe(false);

  // 同一会话切到调用栈再切回:仍在顶部、不跟随
  await win.getByRole('tab', { name: /^(调用栈|Call Stack|호출 스택)$/ }).click();
  await expect(log).toHaveCount(0);
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await expect(log).toContainText('dbg line 299');
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await consoleFollows(win)).toBe(false);

  await mcp.call('debug.disconnect', { session_id: a });
  const { session_id: b } = await mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'b.js') });
  await mcp.call('debug.continue', { session_id: b }); // 程序起跑推迟到第一个要求运行的调用
  await expect(log).toContainText('b line 299', { timeout: 15_000 });
  await win.waitForTimeout(2_000);
  expect(await consoleFollows(win)).toBe(true);
  expect(await consoleGap(win)).toBe(0);
  await mcp.call('debug.disconnect', { session_id: b });
});

// 第 319 轮 A1:两个会话时对较早的会话 A 单步,A 先 continued(无已停会话 → 临时显示最近的会话 B)再停下切回 A,
// 每步都被当成换会话拉到末尾。VSCode 单步期间焦点会话不变、不 reveal → 切回 A 恢复它的滚动位置与「不跟随」。
test('调试控制台:A 停在断点、B 持续输出,A 的控制台滚到顶 → 对 A 单步三次仍在顶部、不跟随', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(
    [
      "for (let i = 0; i < 300; i++) console.log('dbg line ' + i);",
      'const mid = 1;',
      'const s1 = 2;',
      'const s2 = 3;',
      'const s3 = 4;',
      'setTimeout(() => {}, 60000);',
      '',
    ].join('\n'),
  );
  writeFileSync(path.join(ws, 'b.js'), TICK_PROGRAM);
  await clickGutterAt(win, 1, 'const mid = 1;');
  const { mcp, session_id: a } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id: a, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const log = win.getByRole('log');
  await expect(log).toContainText('dbg line 299', { timeout: 15_000 });
  const { session_id: b } = await mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'b.js') });
  await mcp.call('debug.continue', { session_id: b }); // 程序起跑推迟到第一个要求运行的调用
  await expect(log).toContainText('dbg line 299'); // 仍显示停下的 A
  await log.hover();
  await win.mouse.wheel(0, -100_000);
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await consoleFollows(win)).toBe(false);

  for (const next of ['const s1 = 2;', 'const s2 = 3;', 'const s3 = 4;']) {
    await mcp.call('debug.step_over', { session_id: a });
    expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id: a, timeout_ms: 30_000 })).reason).toBe('step');
    await expect.poll(() => execLineText(win)).toBe(next);
    await expect(log).toContainText('dbg line 299');
    await win.waitForTimeout(300);
    expect(await log.evaluate((el) => el.scrollTop)).toBe(0);
    expect(await consoleFollows(win)).toBe(false);
  }
  await mcp.call('debug.disconnect', { session_id: b });
  await mcp.call('debug.disconnect', { session_id: a });
});

// 第 159 轮 B 组审计:调试控制台每个 DAP output 事件一行,process.stdout.write 分段写的同一行被拆成多行;空行不可见;⌘A 选中整个页面。
// VSCode replModel.ts appendOutputToRepl:上一条同类别且不以换行结尾 → 拼接。
const PARTIAL_PROGRAM = [
  'const w = (s) => process.stdout.write(s);',
  "w('AA');",
  "setTimeout(() => w('BB\\n'), 150);",
  "setTimeout(() => w('.'), 300);",
  "setTimeout(() => w('.'), 450);",
  "setTimeout(() => w('.'), 600);",
  "setTimeout(() => { w('\\n'); console.log(''); console.log('end'); }, 750);",
  'setTimeout(() => {',
  '  const done = 1;',
  '}, 1200);',
  'setTimeout(() => {}, 60000);',
  '',
].join('\n');

test('调试控制台拼接不完整行(分段写的同一行显示为一行)、空行可见;焦点在输出区时 ⌘A 只选中输出内容', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PARTIAL_PROGRAM);
  await clickGutterAt(win, 8, '  const done = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const log = win.getByRole('log');
  await expect(log).toContainText('end', { timeout: 15_000 });
  const stdout = log.locator('[data-category="stdout"]');
  await expect(stdout).toHaveText(['AABB', '...', '', 'end']);
  // 空行占一行高
  expect((await stdout.nth(2).boundingBox())!.height).toBeGreaterThan(8);
  // agent 侧 debug.read_output 仍是原始事件(不拼接)
  const out = await mcp.call<{ entries: Array<{ category: string; output: string }> }>('debug.read_output', { session_id });
  expect(out.entries.filter((e) => e.category === 'stdout').map((e) => e.output).join('')).toBe('AABB\n...\n\nend\n');

  await stdout.first().click();
  await win.keyboard.press('ControlOrMeta+a');
  const selection = await log.evaluate((el) => {
    const s = el.ownerDocument.getSelection()!;
    const range = s.rangeCount > 0 ? s.getRangeAt(0) : null;
    return { inside: range !== null && el.contains(range.commonAncestorContainer), text: s.toString() };
  });
  expect(selection.inside).toBe(true);
  expect(selection.text).toContain('AABB');
  expect(selection.text).toContain('end');
  // 求值输入框里 ⌘A 照常只选中输入框文本
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  await input.fill('1 + 2');
  await input.press('ControlOrMeta+a');
  expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 5]);
  // 第 294 轮:已输入内容时 ↑ / ↓ 不翻历史(草稿不被覆盖,VSCode repl.ts setHistoryNavigationEnablement);清空后照常翻
  await input.press('Enter');
  await expect(log).toContainText('3');
  await expect(input).toHaveValue('');
  await input.fill('draft');
  await input.press('ArrowUp');
  await input.press('ArrowDown');
  await expect(input).toHaveValue('draft');
  await input.fill('');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('1 + 2');
  await mcp.call('debug.disconnect', { session_id });
});

// 第 160 轮审计:`\r` 进度条永不换行 → 拼接后单行无限变长(25 秒 142 万字符,帧数跌到十分之一)。单行超过 64K 只保留尾部。
const PROGRESS_PROGRAM = [
  'const pad = "x".repeat(1000);',
  'let n = 0;',
  'const tick = () => {',
  '  const stop = 1;',
  '  const timer = setInterval(() => process.stdout.write(`${pad} ${n++}\\r`), 2);',
  '  setTimeout(() => { clearInterval(timer); process.stdout.write("done\\n"); }, 6000);',
  '};',
  'tick();',
  'setTimeout(() => {}, 60000);',
  '',
].join('\n');

test('调试控制台:`\\r` 进度条输出数秒后单行长度有界(行首 …),界面不卡', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRESS_PROGRAM);
  await clickGutterAt(win, 3, '  const stop = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const log = win.getByRole('log');
  await mcp.call('debug.continue', { session_id });
  await expect(log.locator('[data-category="stdout"]').first()).toContainText('xxx', { timeout: 15_000 });
  // 输出持续期间 4 秒内的帧数(正常约 240;修复前单行到百万字符级,每批输出重排整行)
  const frames = await win.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        const end = performance.now() + 4000;
        const step = (now: number) => {
          count += 1;
          if (now < end) requestAnimationFrame(step);
          else resolve(count);
        };
        requestAnimationFrame(step);
      }),
  );
  expect(frames).toBeGreaterThan(120);
  await expect(log).toContainText('done', { timeout: 15_000 });
  const texts = await log.locator('[data-category="stdout"]').allTextContents();
  expect(texts).toHaveLength(1);
  expect(texts[0]!.length).toBeLessThanOrEqual(64 * 1024);
  expect(texts[0]!.startsWith('…x')).toBe(true);
  expect(texts[0]!.endsWith('done')).toBe(true);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 161 轮 A1 #2:单条输出超过 16 KiB 时此前只留开头 —— 结尾换行丢了(下一条被拼进同一行 `…BBBTHIRD`),同一条里后面的行整行丢失。
// 「一条」= 一个 DAP output 事件:outputCapture 'std' 下 js-debug 读子进程 stdout 管道,读到多少发多少 —— 几次 console.log
// 可能被一次读到、合成一条(偶发,约 1/12 ~ 1/20,整段 4 万字节按行截断成 `B…` / `…` / `A…` / SECOND / end,THIRD 落在省略处)。
// B 行、THIRD 之后各停一次(debugger;),用例看到这一条显示出来再继续,保证它们各自成条。
const LONG_OUTPUT_PROGRAM = [
  'setTimeout(() => {',
  '  const go = 1;',
  "  console.log('B'.repeat(20000));",
  '  debugger;',
  "  console.log('THIRD');",
  '  debugger;',
  "  console.log('A'.repeat(20000) + '\\nSECOND');",
  "  console.log('end');",
  '}, 100);',
  'setTimeout(() => {}, 60000);',
  '',
].join('\n');

test('调试控制台:超过 16 KiB 的单条输出按行截断(截短处标 …),下一条另起一行,同一条里后面的行不丢;read_output 分段续读', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(LONG_OUTPUT_PROGRAM);
  await clickGutterAt(win, 1, '  const go = 1;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const log = win.getByRole('log');
  await mcp.call('debug.continue', { session_id });
  // 每条输出单独到达后再放程序写下一条(见 LONG_OUTPUT_PROGRAM 的 debugger;)
  const stdoutRow = (text: RegExp) => log.locator('[data-category="stdout"]').filter({ hasText: text });
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  await expect(stdoutRow(/^…B+\s*$/)).toHaveCount(1, { timeout: 15_000 });
  await mcp.call('debug.continue', { session_id });
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  await expect(stdoutRow(/^THIRD\s*$/)).toHaveCount(1, { timeout: 15_000 });
  await mcp.call('debug.continue', { session_id });
  await expect(log).toContainText('end', { timeout: 15_000 });
  const texts = (await log.locator('[data-category]').allTextContents())
    .map((t) => t.trimEnd())
    .filter((t) => /^(…B|A|THIRD|SECOND|end)/.test(t));
  expect(texts).toHaveLength(5);
  expect(texts[0]).toMatch(/^…B+$/); // 只有一行(末行):留结尾、行首 …(第 162 轮 A2 #2)
  expect(texts[1]).toBe('THIRD');
  expect(texts[2]).toMatch(/^A+…$/);
  expect(texts.slice(3)).toEqual(['SECOND', 'end']);
  // agent 侧 debug.read_output:同样按行截断、保留换行
  type ReadOut = { entries: Array<{ seq: number; output: string }>; next_seq: number; next_offset?: number; has_more: boolean };
  const out = await mcp.call<ReadOut>('debug.read_output', { session_id });
  const joined = out.entries.map((e) => e.output).join('');
  expect(joined).toMatch(/…B+\nTHIRD\nA+…\nSECOND\nend\n/);
  // max_bytes 小于单条:传 since_offset(首次 0)分段读完该条(next_offset → since_offset),拼回同一内容(第 162 轮 A2 #1:
  // 此前剩余部分永远读不到);读完后不再给 next_offset(第 163 轮 A1 #3)
  const big = out.entries.find((e) => e.output.startsWith('…B'))!;
  let cursor: { seq: number; offset: number } = { seq: big.seq, offset: 0 };
  let pieces = '';
  for (let guard = 0; guard < 20 && cursor.seq === big.seq; guard += 1) {
    const page = await mcp.call<ReadOut>('debug.read_output', {
      session_id,
      since_seq: cursor.seq,
      since_offset: cursor.offset,
      max_bytes: 4096,
    });
    expect(page.has_more).toBe(true);
    pieces += page.entries.filter((e) => e.seq === big.seq).map((e) => e.output).join('');
    cursor = { seq: page.next_seq, offset: page.next_offset ?? 0 };
  }
  expect(cursor.seq).toBe(big.seq + 1);
  expect(pieces).toBe(big.output);
  // 不传 since_offset(旧调用方):截短以 … 结尾并越过该条,不原地重复(第 163 轮 A1 #4)
  const legacy = await mcp.call<ReadOut>('debug.read_output', { session_id, since_seq: big.seq, max_bytes: 4096 });
  expect(legacy.next_seq).toBe(big.seq + 1);
  expect(legacy.next_offset).toBeUndefined();
  expect(legacy.entries[0]!.output).toMatch(/^…B+…$/);
  await mcp.call('debug.disconnect', { session_id });
});

// BDD popout-picker 第 5 条 / 本目录 README 第 3 条:用户自己的调试操作引起的停下照 VSCode 切窗口 —— 编辑器在另一窗口时激活该窗口
//(debugSession handleStop → focusStackFrame → activateGroup);本应用没有窗口获焦时强制激活主窗(debug.focusWindowOnBreak 默认 true,
// FocusMode.Force)。agent 驱动的停下不激活任何窗口。
test('调试视图在子窗、子窗获焦:F10 停下 → 主窗编辑器获焦并激活主窗;应用被隐藏时单步停下 → 抢到前台激活主窗;agent 停下不激活', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  const app = apps[apps.length - 1]!;
  await clickGutterAt(win, 1, '  const sum = a + b;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const sum = a + b;');

  // 调试视图弹出到子窗;关焦点模拟,系统焦点给子窗
  await win
    .getByRole('tab', { name: DEBUG_CONSOLE_TAB })
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await expect(child.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toBeVisible({ timeout: 10_000 });
  for (const page of [win, child]) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
  });
  const popoutFocused = await expectOsFocus(app, () => isPageWindowFocused(app, child));
  // 记录应用的窗口激活(BrowserWindow#focus)与抢前台(app.focus:只记录不执行,不从别的应用抢走系统焦点)
  const calls = await recordWindowFocusCalls(app);
  await app.evaluate(({ app: electronApp }) => {
    const g = globalThis as unknown as { __e2eAppFocus?: unknown[] };
    g.__e2eAppFocus = [];
    electronApp.focus = (options?: unknown) => void g.__e2eAppFocus!.push(options ?? null);
  });
  const appFocusCalls = () => app.evaluate(() => (globalThis as unknown as { __e2eAppFocus: unknown[] }).__e2eAppFocus);
  const mainCalls = async () => (await calls()).filter((url) => !url.includes('popout=1'));

  // agent 单步停下:不激活任何窗口
  await mcp.call('debug.step_over', { session_id });
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  return sum;');
  await win.waitForTimeout(500);
  expect(await calls()).toEqual([]);
  expect(await appFocusCalls()).toEqual([]);

  // 1. 子窗里按 F10(用户单步)→ 停下:主窗编辑器获焦,主窗被激活。只在子窗真有系统焦点时可验证:应用不在前台时主窗页面经 CDP
  // 收到过点击,document.hasFocus() 恒为 true,产品据此认为主窗已获焦、不激活(见 helpers/os-focus isPageWindowFocused)
  await child.keyboard.press('F10');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).not.toBe('  return sum;');
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') != null), { timeout: 10_000 }).toBe(true);
  if (popoutFocused) await expect.poll(mainCalls, { timeout: 10_000 }).not.toEqual([]);
  else markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证子窗 F10 停下激活主窗');

  // 2. 应用被隐藏(用户切到别的应用)时用户单步 → 停下后抢到前台(macOS:先 show,再 app.focus({ steal: true }))并激活主窗。
  // 同样要应用本在前台:否则 hide 不触发主窗失焦,document.hasFocus() 仍为 true
  if (process.platform === 'darwin' && !popoutFocused) markFocusUnverified('应用拿不到系统焦点(别的应用在前台),未验证隐藏后单步停下抢到前台');
  if (process.platform === 'darwin' && popoutFocused) {
    const before = await execLineText(win);
    await recordWindowFocusCalls(app);
    await app.evaluate(() => void ((globalThis as unknown as { __e2eAppFocus: unknown[] }).__e2eAppFocus = []));
    await app.evaluate(({ app: electronApp }) => electronApp.hide());
    await expect.poll(() => app.evaluate(({ app: electronApp }) => electronApp.isHidden())).toBe(true);
    await expect.poll(() => win.evaluate(() => document.hasFocus())).toBe(false);
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.debug.stepOver'));
    await expect.poll(() => execLineText(win), { timeout: 15_000 }).not.toBe(before);
    await expect.poll(appFocusCalls, { timeout: 10_000 }).toEqual([{ steal: true }]);
    await expect.poll(mainCalls, { timeout: 10_000 }).not.toEqual([]);
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isHidden())).toBe(false);
  }
  await mcp.call('debug.disconnect', { session_id });
});

// 第 285 轮 B 组:main 曾在 popout 子窗 before-input-event 吞掉带任何修饰键的 F5(防刷新)→ 子窗里 F5 继续、⇧F5 停止失效。
// Playwright 按键经 CDP 合成、绕过 before-input-event,这里用 webContents.sendInputEvent 发原生键。
test('调试视图在子窗:子窗里原生 F10 / F5 / ⇧F5 单步、继续、停止', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  const app = apps[apps.length - 1]!;
  await clickGutterAt(win, 1, '  const sum = a + b;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const sum = a + b;');
  await win
    .getByRole('tab', { name: DEBUG_CONSOLE_TAB })
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await expect(child.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toBeVisible({ timeout: 10_000 });
  const nativeKey = (keyCode: string, modifiers: readonly string[] = []) =>
    app.evaluate(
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
  // 子窗的调试控制台获焦(F10 停下后焦点会去主窗编辑器,每次按键前重新聚焦子窗)
  await child.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();

  await nativeKey('F10');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  return sum;');
  await nativeKey('F5');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const sum = a + b;');
  await nativeKey('F5', ['shift']);
  await expect(win.locator('.cm-debug-exec-line')).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(async () => (await mcp.call<{ sessions: unknown[] }>('debug.list_sessions', {})).sessions, { timeout: 15_000 })
    .toEqual([]);
});

// 本目录 README 第 2 条:agent 停下「不盖住焦点所在的面板」按获焦窗口(主窗或 popout 子窗)的焦点判断。此前只读主窗 document.activeElement:
// 用户在子窗编辑器里打字时主窗焦点残留在 body → 判为「焦点不在任何面板」→ 停止位置以预览打开进子窗正在打字的组,还把焦点交给它,
// 后续按键落进停止位置文件。
test('子窗编辑器里打字时 agent 单步停下:停止位置不盖住子窗正在打字的编辑器,焦点与输入留在原处', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  const app = apps[apps.length - 1]!;
  writeFileSync(path.join(ws, 'lib.js'), '// lib');
  await clickGutterAt(win, 1, '  const sum = a + b;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const sum = a + b;');

  // lib.js 打开进同一编辑器组,把该组移到新窗口;在子窗的 lib.js 里打字(子窗获焦,主窗焦点在 body)
  await openTreeItem(win, 'lib.js');
  await expect(win.locator('.cm-line').first()).toHaveText('// lib');
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.locator('.cm-line').first()).toHaveText('// lib', { timeout: 10_000 });
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
  });
  await child.locator('.cm-content').first().click();
  await child.keyboard.press('End');
  await child.keyboard.type(' a');
  await expect(child.locator('.cm-line').first()).toHaveText('// lib a');
  expect(await win.evaluate(() => document.activeElement === document.body)).toBe(true);

  // agent 单步停下:子窗的 lib.js 不被换下,焦点留在 lib.js,继续打字进 lib.js
  await mcp.call('debug.step_over', { session_id });
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  await win.waitForTimeout(800);
  expect(await focusInfo(child)).toBe('editor:// lib a');
  await child.keyboard.type('b');
  await expect(child.locator('.cm-line').first()).toHaveText('// lib ab');
  await mcp.call('debug.disconnect', { session_id });
});

// 第 180 轮 B 组:js-debug 的 child 在初始化阶段与之后的 setBreakpoints 各用一份 id 计数器,会话中新加的断点(第 8 行空行 → 第 9 行)
// 拿到第 6 行断点的 id,changed 事件落到第 6 行的记录 → 第 6 行从 gutter / 断点页消失且点不掉,继续时仍停在第 6 行。
const ID_REUSE_PROGRAM = [
  'function make() {',
  '  const big = 1;',
  '  const obj = { a: 1 };',
  '  const x = 2;',
  '  const y = 3;',
  '  return { big, obj };',
  '}',
  '',
  'make();',
  'make();',
  'make();',
  "console.log('done');",
  'setTimeout(() => {}, 100);',
  '',
].join('\n');

/** 有红点的各行文本(自上而下;停在断点行时是箭头里嵌红点的组合标记)。 */
const markedLineTexts = (win: Page) =>
  win.evaluate(() =>
    [...document.querySelectorAll('.cm-debug-breakpoint-marker, .cm-debug-exec-on-breakpoint')].map((marker) => {
      const box = marker.getBoundingClientRect();
      const y = box.top + box.height / 2;
      return (
        [...document.querySelectorAll('.cm-line')].find((l) => {
          const r = l.getBoundingClientRect();
          return y >= r.top && y <= r.bottom;
        })?.textContent ?? null
      );
    }),
  );

async function clickGutterLine(win: Page, lineIndex: number): Promise<void> {
  const gutter = await win.locator('.cm-breakpoint-gutter').first().boundingBox();
  const lineBox = await win.locator('.cm-line').nth(lineIndex).boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
}

test('会话中删掉再加断点(adapter 重用断点 id)→ 其它断点仍显示在原行、可删除', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(ID_REUSE_PROGRAM);
  for (const index of [8, 5, 7]) await clickGutterLine(win, index);
  await expect.poll(() => markedLineTexts(win)).toEqual(['  return { big, obj };', '', 'make();']);
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  const stop1 = await mcp.call<{ reason: string; stop_seq: number }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  expect(stop1.reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('make();');
  await expect.poll(() => markedLineTexts(win), { timeout: 15_000 }).toEqual(['  return { big, obj };', 'make();']);

  await clickGutterLine(win, 8); // 删第 9 行(连同校正到第 9 行的第 8 行)
  await expect.poll(() => markedLineTexts(win), { timeout: 15_000 }).toEqual(['  return { big, obj };']);
  await clickGutterLine(win, 7); // 第 8 行空行 → 校正到第 9 行
  await win.waitForTimeout(1500); // 等 adapter 的 breakpoint changed 事件
  await expect.poll(() => markedLineTexts(win), { timeout: 15_000 }).toEqual(['  return { big, obj };', 'make();']);
  await win.getByRole('tab', { name: BREAKPOINTS_TAB }).click();
  await expect(win.locator('button[title$="app.js:6"]')).toHaveCount(1);
  await expect(win.locator('button[title$="app.js:9"]')).toHaveCount(1);

  // 继续 → 停在第 6 行;第 6 行的断点点得掉
  await win.keyboard.press('F5');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  return { big, obj };');
  await clickGutterLine(win, 5);
  await expect.poll(() => markedLineTexts(win), { timeout: 15_000 }).toEqual(['make();']);
  await expect(win.locator('button[title$="app.js:6"]')).toHaveCount(0);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 180 轮 B 组:暂停播报此前写在调试视图的会话头里 —— 视图随首次停下才打开(挂载时把当前停点当已播)、关闭后不再挂载,
// 这两种停下都不播。改为常驻订阅 store(VSCode focusStackFrame 每停一次 aria.alert,与视图无关),并播「调试已开始 / 已停止」。
test('读屏播报:视图未打开时启动并停下 → 播「调试已开始」与暂停位置;关闭调试视图后单步 → 仍播;停止 → 播「调试已停止」', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  await clickGutterAt(win, 1, '  const sum = a + b;');
  await expect(win.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toHaveCount(0); // 调试视图没打开
  // 记下写进全局播报区的每一条
  await win.evaluate(() => {
    const spoken: string[] = [];
    (globalThis as unknown as { __spoken: string[] }).__spoken = spoken;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          const el = node instanceof Element ? node : node.parentElement;
          if (el?.closest('[data-live-announcer]') && node.textContent) spoken.push(node.textContent);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const spoken = () => win.evaluate(() => (globalThis as unknown as { __spoken: string[] }).__spoken);

  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  await expect.poll(spoken, { timeout: 15_000 }).toContainEqual(
    expect.stringMatching(/^(Debugging started\.|已开始调试。|디버그가 시작되었습니다\.)$/),
  );
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(spoken, { timeout: 15_000 }).toContainEqual(
    expect.stringMatching(/^(Paused on breakpoint at app\.js:2|已暂停：断点，app\.js:2|일시 중지됨: 중단점, app\.js:2)$/),
  );
  expect((await spoken()).filter((text) => /app\.js:2/.test(text))).toHaveLength(1); // 视图打开后不重复播

  // 关闭调试视图 → 单步停下仍播
  await expect(win.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toBeVisible({ timeout: 15_000 });
  await win.getByRole('button', { name: /^(关闭 调试|Close Debug|디버그 닫기)$/ }).click();
  await expect(win.getByRole('tab', { name: DEBUG_CONSOLE_TAB })).toHaveCount(0);
  await mcp.call('debug.step_over', { session_id });
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  await expect.poll(spoken, { timeout: 15_000 }).toContainEqual(expect.stringMatching(/app\.js:3$/));

  await mcp.call('debug.disconnect', { session_id });
  await expect.poll(spoken, { timeout: 15_000 }).toContainEqual(
    expect.stringMatching(/^(Debugging stopped\.|已停止调试。|디버그가 중지되었습니다\.)$/),
  );
});

// 第 245 轮(同资源管理器 f433a56c):变量树 / 控制台结果树每层缩进 12px,40 层嵌套时行被缩进撑宽(实测 scrollWidth 517 >
// clientWidth 256)撑出滚动区横向滚动;树容器横向裁切(VSCode horizontalScrolling 默认 false)后不再有横向滚动。
test('变量树 / 调试控制台结果树:深层嵌套键盘展开到最深节点,滚动区无横向滚动(scrollWidth ≤ clientWidth、scrollLeft 0)', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(180_000);
  const { win, ws, ud } = await openWorkspaceWith(
    "function run() {\n  let deep = { leaf: 'the-deepest-leaf-value-is-rather-long' };\n  for (let i = 0; i < 40; i++) deep = { child: deep };\n  return deep;\n}\nrun();\n",
  );
  await clickGutterAt(win, 3, '  return deep;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  await mcp.call('debug.wait_for_stop', { session_id, timeout_ms: 30_000 });
  /** 焦点节点层级,及其最近的滚动区(.wm-scroll-area)横向尺寸。 */
  const measure = () =>
    win.evaluate(() => {
      const item = document.activeElement as HTMLElement;
      const box = item.closest<HTMLElement>('.wm-scroll-area')!;
      return {
        level: Number(item.getAttribute('aria-level')),
        overflow: box.scrollWidth - box.clientWidth,
        scrollLeft: box.scrollLeft,
      };
    });
  const expectNoHorizontalScroll = async (level: number) => {
    const m = await measure();
    expect(m.level).toBe(level);
    expect(m.overflow).toBeLessThanOrEqual(0);
    expect(m.scrollLeft).toBe(0);
  };
  const dive = async () => {
    for (let i = 0; i < 42; i++) {
      await win.keyboard.press('ArrowRight');
      await win.waitForTimeout(60);
      await win.keyboard.press('ArrowRight');
      await win.waitForTimeout(60);
    }
  };
  await win.getByRole('tab', { name: /^(变量|Variables|변수)$/ }).click();
  const deep = win.locator('[role=treeitem][aria-label^="deep:"]');
  await expect(deep).toBeVisible({ timeout: 15_000 });
  await deep.focus();
  await dive();
  await expectNoHorizontalScroll(42);
  await win.keyboard.press('Home');
  await expectNoHorizontalScroll(1);
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  await input.fill('deep');
  await input.press('Enter');
  const result = win.getByRole('log').locator('[role=treeitem][aria-level="1"]').last();
  await expect(result).toBeVisible({ timeout: 15_000 });
  await result.focus();
  await dive();
  await expectNoHorizontalScroll(42);
  await win.keyboard.press('Home');
  await expectNoHorizontalScroll(1);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 245 轮 B 组:变量树 / 调试控制台结果树键盘移动后滚动是最小 reveal(VSCode list.reveal:出视口贴边、可见不滚),只按焦点
// 节点自身那一行算。此前原生 focus 滚动:↓ 越过下沿跳到居中(一次 228px);↑ 到已可见的节点也滚;← / Home 到展开的
// 大节点时它(含子节点)比视口高 → 不滚,焦点行留在视口外。
const BIG_PROGRAM = [
  'function run() {',
  '  const big = {};',
  "  for (let i = 0; i < 60; i++) big['k' + i] = i;",
  '  return big;',
  '}',
  'run();',
  '',
].join('\n');

test('变量树 / 调试控制台结果树:↓ 逐行越过下沿每次只滚约一行,可见时 ↑ 不滚,← / Home 回到展开的大节点时它的行可见', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(180_000);
  const { win, ws, ud } = await openWorkspaceWith(BIG_PROGRAM);
  await clickGutterAt(win, 3, '  return big;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');

  /** 焦点节点自身那一行相对最近滚动容器视口的位置,及容器 scrollTop。 */
  const probe = () =>
    win.evaluate(() => {
      const item = document.activeElement as HTMLElement;
      const row = (item.firstElementChild as HTMLElement | null) ?? item;
      let box: HTMLElement | null = item.parentElement;
      while (box && !(getComputedStyle(box).overflowY === 'auto' && box.scrollHeight > box.clientHeight)) {
        box = box.parentElement;
      }
      const view = box!.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      return {
        label: item.getAttribute('aria-label') ?? '',
        scrollTop: box!.scrollTop,
        rowTop: r.top - (view.top + box!.clientTop),
        rowBottom: r.bottom - (view.top + box!.clientTop),
        viewHeight: box!.clientHeight,
        rowHeight: r.height,
      };
    });
  /** 从当前焦点逐个 ↓ 到 last 节点:每次滚动不超过约一行,焦点行始终完整可见。 */
  async function walkDown(last: RegExp, maxSteps: number): Promise<void> {
    let scrolled = 0;
    for (let i = 0; i < maxSteps; i++) {
      const before = await probe();
      if (last.test(before.label)) break;
      await win.keyboard.press('ArrowDown');
      const after = await probe();
      expect(after.label).not.toBe(before.label);
      const delta = after.scrollTop - before.scrollTop;
      expect(delta).toBeGreaterThanOrEqual(0);
      expect(delta).toBeLessThanOrEqual(after.rowHeight + 4);
      if (delta > 0) scrolled++;
      expect(after.rowTop).toBeGreaterThanOrEqual(-1);
      expect(after.rowBottom).toBeLessThanOrEqual(after.viewHeight + 1);
    }
    expect(scrolled).toBeGreaterThan(5); // 确实越过了下沿多次
    expect(last.test((await probe()).label)).toBe(true);
  }

  // 1. 变量页:展开 big,↓ 走到 k59
  await win.getByRole('tab', { name: /^(变量|Variables|변수)$/ }).click();
  const big = win.locator('[role=treeitem][aria-label^="big:"]');
  await expect(big).toBeVisible({ timeout: 15_000 });
  await big.focus();
  await win.keyboard.press('ArrowRight');
  await expect(win.locator('[role=treeitem][aria-label="k59: 59"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(win.locator('[role=treeitem][aria-label="k0: 0"] > div').first()).toHaveCSS('cursor', 'pointer');
  await walkDown(/^k59: 59$/, 80);
  // 已可见的节点:↑ 不滚
  const atBottom = await probe();
  await win.keyboard.press('ArrowUp');
  expect((await probe()).scrollTop).toBe(atBottom.scrollTop);
  // ← 回到父节点 big:它的行(不含子节点)滚到可见、贴上沿
  await win.keyboard.press('ArrowLeft');
  const parent = await probe();
  expect(parent.label).toMatch(/^big:/);
  expect(parent.rowTop).toBeGreaterThanOrEqual(-1);
  expect(parent.rowBottom).toBeLessThanOrEqual(parent.viewHeight + 1);
  // End → Home:首节点行可见
  await win.keyboard.press('End');
  await win.keyboard.press('Home');
  const home = await probe();
  expect(home.rowTop).toBeGreaterThanOrEqual(-1);
  expect(home.rowBottom).toBeLessThanOrEqual(home.viewHeight + 1);

  // 2. 调试控制台:求值 big,展开结果,↓ 走到 k59(控制台跟随底部时键盘 reveal 不被拉回底部)
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  await input.fill('big');
  await input.press('Enter');
  const result = win.getByRole('log').locator('[role=treeitem][aria-level="1"]').last();
  await expect(result).toBeVisible({ timeout: 15_000 });
  await result.focus();
  await win.keyboard.press('ArrowRight');
  await expect(win.getByRole('log').locator('[role=treeitem][aria-label="k59: 59"]')).toHaveCount(1, { timeout: 15_000 });
  // 第 245 轮 A1:REPL 树(VSCode mouseSupport: false)只有可展开项手形,叶子行箭头;变量视图的叶子行仍是手形
  await expect(result.locator('> div').first()).toHaveCSS('cursor', 'pointer');
  await expect(win.getByRole('log').locator('[role=treeitem][aria-label="k0: 0"] > div').first()).toHaveCSS('cursor', 'default');
  await walkDown(/^k59: 59$/, 80);
  await win.keyboard.press('Home');
  const top = await probe();
  expect(top.rowTop).toBeGreaterThanOrEqual(-1);
  expect(top.rowBottom).toBeLessThanOrEqual(top.viewHeight + 1);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 281 轮 B 组:① 控制台求值改了变量后变量页仍显示旧值(VSCode addReplExpression 求值后 updateViews 重新取变量);
// ② 单击调用栈帧 / 断点以常驻 tab 打开且焦点进编辑器(VSCode 单击 / 空格预览、焦点留下,双击 / Enter 常驻并聚焦)。
// 注:V8 暂停时局部作用域里栈分配的基本类型变量是快照(`x = 42` 后重新取作用域 / 变量仍报 1,VSCode 发同样的 DAP 请求同样如此),
// 这里改对象属性(堆上的值,重新取即见新值)。
// BDD: src/__tests__/debug-user-controls/ README「2」、src/__tests__/51-debug-breakpoint-ui/ README
test('调用栈帧单击 / 空格预览打开且焦点留在调试视图,双击常驻并聚焦编辑器;控制台 o.n = 42 后变量页显示新值', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith('function f(x) {\n  const o = { n: x };\n  return o.n * 2;\n}\nmodule.exports = { f };\n');
  writeFileSync(path.join(ws, 'main.js'), "const { f } = require('./app');\nf(1);\n");
  await clickGutterAt(win, 2, '  return o.n * 2;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'main.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  return o.n * 2;');

  // ② 调用栈:main.js 的帧(调用方,尚未打开)
  await win.getByRole('tab', { name: /^(调用堆栈|调用栈|Call Stack|호출 스택)$/ }).click();
  const frame = win.getByRole('button', { name: /main\.js:2/ }).first();
  await frame.click();
  await expect(editorTab(win, 'main.js')).toBeVisible({ timeout: 10_000 });
  await expect(editorTab(win, 'main.js').locator('[data-preview="true"]')).toHaveCount(1);
  await expect(frame).toBeFocused();
  // 空格:仍预览、焦点不动(不触发按钮原生激活 → 常驻并聚焦编辑器)
  await win.keyboard.press(' ');
  await win.waitForTimeout(500);
  await expect(editorTab(win, 'main.js').locator('[data-preview="true"]')).toHaveCount(1);
  await expect(frame).toBeFocused();
  // 双击 → 常驻并聚焦编辑器
  await frame.dblclick();
  await expect(editorTab(win, 'main.js').locator('[data-preview="true"]')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => win.evaluate(() => document.activeElement?.closest('.cm-editor') !== null)).toBe(true);

  // ① 变量页 x: 1 → 控制台 x = 42 → 变量页 x: 42
  const variablesTab = win.getByRole('tab', { name: /^(变量|Variables|변수)$/ });
  await variablesTab.click();
  await expect(win.locator('[role=treeitem][aria-label="o: {n: 1}"]')).toHaveCount(1, { timeout: 15_000 });
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  await input.fill('o.n = 42');
  await input.press('Enter');
  await expect(win.getByRole('log').locator('[data-category=result]')).toHaveText(['42'], { timeout: 15_000 });
  await variablesTab.click();
  await expect(win.locator('[role=treeitem][aria-label="o: {n: 42}"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(win.locator('[role=treeitem][aria-label="o: {n: 1}"]')).toHaveCount(0);
  await mcp.call('debug.disconnect', { session_id });
});

// 第 282 轮 A1:求值后重取变量丢了对象子变量的缓存,而展开状态在节点里 —— 求值返回前展开的 `o` 之后一直「Loading」。
// VSCode updateViews 保留展开状态并重新取已展开节点的子项。BDD: src/__tests__/debug-user-controls/ README
test('求值返回前展开的对象变量,返回后显示子变量', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith('function f(x) {\n  const o = { n: x };\n  return o.n * 2;\n}\nf(1);\n');
  await clickGutterAt(win, 2, '  return o.n * 2;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');

  const variablesTab = win.getByRole('tab', { name: /^(变量|Variables|변수)$/ });
  await variablesTab.click();
  const o = win.locator('[role=treeitem][aria-label="o: {n: 1}"]');
  await expect(o).toHaveCount(1, { timeout: 15_000 });
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  const input = win.getByRole('textbox', { name: EVALUATE_INPUT });
  // 耗时约 3 秒的求值:返回前切到变量页展开 o,留在变量页等求值返回
  await input.fill('(() => { const t = Date.now(); while (Date.now() - t < 3000); return 7; })()');
  await input.press('Enter');
  await variablesTab.click();
  await o.click();
  await expect(o).toHaveAttribute('aria-expanded', 'true');
  await win.waitForTimeout(6_000);
  await expect(o.locator('[role=treeitem][aria-label="n: 1"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(o).not.toHaveAttribute('aria-busy', 'true');
  await win.getByRole('tab', { name: DEBUG_CONSOLE_TAB }).click();
  await expect(win.getByRole('log').locator('[data-category=result]')).toHaveText(['7'], { timeout: 15_000 });
  await mcp.call('debug.disconnect', { session_id });
});

// 第 281 轮 B 组 ③:两个会话同时停下时非当前会话的停止行没有黄底。VSCode callStackEditorContribution 给所有会话已停下线程的
// 顶帧整行高亮,gutter 箭头只给聚焦的会话。BDD: src/__tests__/51-debug-breakpoint-ui/ README
test('两个会话同时停下:非当前会话的停止行也整行高亮(无 gutter 箭头),它继续运行后高亮清掉', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(PROGRAM);
  await clickGutterAt(win, 1, '  const sum = a + b;');
  writeFileSync(path.join(ws, 'b.js'), 'function mul(a, b) {\n  const p = a * b;\n  return p;\n}\nmul(2, 3);\n');
  await openTreeItem(win, 'b.js');
  const bEditor = win.locator('.cm-editor', { has: win.locator('.cm-line', { hasText: 'const p = a * b;' }) });
  const bLine = bEditor.locator('.cm-line').nth(2);
  await expect(bLine).toHaveText('  return p;');
  const gutter = await bEditor.locator('.cm-breakpoint-gutter').boundingBox();
  const lineBox = await bLine.boundingBox();
  await win.mouse.click(gutter!.x + gutter!.width / 2, lineBox!.y + lineBox!.height / 2);
  await expect(bEditor.locator('.cm-debug-breakpoint-marker')).toHaveCount(1);

  const { mcp, session_id: s1 } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id: s1, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  const { session_id: s2 } = await mcp.call<{ session_id: string }>('debug.launch', { program: path.join(ws, 'b.js') });
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id: s2, timeout_ms: 30_000 })).reason).toBe('breakpoint');

  // 当前会话 = 最近停下的 b.js:箭头 + 黄底
  await editorTab(win, 'b.js').click();
  await expect(bEditor.locator('.cm-debug-exec-line')).toHaveText(['  return p;'], { timeout: 15_000 });
  await expect(bEditor.locator('.cm-debug-exec-marker')).toHaveCount(1);
  // app.js(第一个会话停在这里):黄底,无箭头
  await editorTab(win, 'app.js').click();
  const appEditor = win.locator('.cm-editor', { has: win.locator('.cm-line', { hasText: 'function add(a, b) {' }) });
  await expect(appEditor.locator('.cm-debug-exec-line')).toHaveText(['  const sum = a + b;'], { timeout: 15_000 });
  await expect(appEditor.locator('.cm-debug-exec-marker')).toHaveCount(0);

  // 第一个会话结束 → 它的停止行高亮清掉
  await mcp.call('debug.disconnect', { session_id: s1 });
  await expect(appEditor.locator('.cm-debug-exec-line')).toHaveCount(0, { timeout: 15_000 });
  await mcp.call('debug.disconnect', { session_id: s2 });
});

// 第 349 轮 B 组:js-debug 的异步分隔帧(`await` / `Timeout`,DAP presentationHint 'label'、无源码、行 0)此前显示成
// 「未知:0」+ #id 徽章的普通帧卡片。VSCode callStackView `.stack-frame.label`:居中斜体分隔文字,不显示文件名与行号。
// BDD: src/__tests__/51-debug-breakpoint-ui/ README「标签帧」
test('异步分隔标签帧(await / Timeout)显示为分隔行:无「未知:0」、无徽章、不可聚焦;debug.stack 带 presentation_hint', async () => {
  test.skip(!existsSync(ADAPTER), 'js-debug adapter not fetched (node scripts/fetch-debug-adapter.mjs)');
  test.setTimeout(120_000);
  const { win, ws, ud } = await openWorkspaceWith(
    [
      'async function inner(v) {',
      '  await null;',
      '  const o = { n: v, arr: [1, 2, 3] };',
      '  const x = o.n;',
      '  return x;',
      '}',
      'async function outer() {',
      '  const r = await inner(1);',
      '  return r;',
      '}',
      'setTimeout(() => { outer(); }, 10);',
      '',
    ].join('\n'),
  );
  await clickGutterAt(win, 3, '  const x = o.n;');
  const { mcp, session_id } = await agentLaunch(win, ud, path.join(ws, 'app.js'));
  expect((await mcp.call<{ reason: string }>('debug.wait_for_stop', { session_id, timeout_ms: 30_000 })).reason).toBe('breakpoint');
  await expect.poll(() => execLineText(win), { timeout: 15_000 }).toBe('  const x = o.n;');

  // MCP 同一数据:标签帧带可选的 presentation_hint
  const stack = await mcp.call<{ frames: Array<{ name: string; presentation_hint?: string }> }>('debug.stack', { session_id });
  const labels = stack.frames.filter((f) => f.presentation_hint === 'label').map((f) => f.name);
  expect(labels).toEqual(expect.arrayContaining(['await']));

  await win.getByRole('tab', { name: /^(调用堆栈|调用栈|Call Stack|호출 스택)$/ }).click();
  const separators = win.locator('[data-stack-frame-label]');
  await expect(separators.first()).toBeVisible({ timeout: 15_000 });
  await expect(separators).toHaveText(labels);
  for (const name of labels) await expect(win.getByRole('separator', { name })).toHaveCount(1);
  // 不再有「未知:0」;标签行不在 Tab 序列,里面没有按钮
  await expect(win.getByText(/^(未知|unknown|알 수 없음):0$/i)).toHaveCount(0);
  await expect(separators.locator('button, [tabindex]')).toHaveCount(0);
  expect(await separators.evaluateAll((els) => els.some((el) => el.hasAttribute('tabindex') || el.closest('.wm-card') !== null))).toBe(false);
  // 普通帧仍是按钮:inner(app.js:4)与 outer(app.js:8)
  await expect(win.getByRole('button', { name: /app\.js:4/ }).first()).toBeVisible();
  await expect(win.getByRole('button', { name: /app\.js:8/ }).first()).toBeVisible();
  await mcp.call('debug.disconnect', { session_id });
});
