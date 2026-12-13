// 外链确认 + 受信任的域(BDD: src/__tests__/external-link-trusted-domains/)、终端 OSC 8 链接(terminal-url-click)、
// 文件名可见化(file-name-invisible-chars)。
// 绝不真的打开浏览器:main 的 shell.openExternal / openPath 换成只记录的替身,dialog.showMessageBox 换成按序应答的替身。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_PREVIEW, TERMINAL_INPUT, TERMINAL_PANEL_TAB, editorModeButton, openWorkspaceFile } from './helpers/editor';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

interface Probe {
  opened: string[];
  boxes: { message: string; detail: string; buttons: string[] }[];
}

/** 安装替身;responses = 之后各个对话框依次给的按钮下标(用完后一律「取消」= cancelId)。 */
async function stubShell(app: ElectronApplication, responses: number[] = []): Promise<void> {
  await app.evaluate(({ shell, dialog }, queue) => {
    const g = globalThis as unknown as { __probe: Probe; __responses: number[] };
    g.__probe = { opened: [], boxes: [] };
    g.__responses = queue;
    shell.openExternal = (async (u: string) => {
      g.__probe.opened.push(String(u));
    }) as typeof shell.openExternal;
    shell.openPath = (async (p: string) => {
      g.__probe.opened.push(`openPath:${p}`);
      return '';
    }) as typeof shell.openPath;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = args[args.length - 1] as { message: string; detail: string; buttons: string[]; cancelId?: number };
      g.__probe.boxes.push({ message: o.message, detail: o.detail, buttons: o.buttons });
      return { response: g.__responses.shift() ?? o.cancelId ?? 0, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
  }, responses);
}
const setResponses = (app: ElectronApplication, r: number[]) =>
  app.evaluate((_e, q) => {
    (globalThis as unknown as { __responses: number[] }).__responses = q;
  }, r);
const probe = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __probe: Probe }).__probe);

async function openPreview(window: Page, workspaceRoot: string, name: string, content: string) {
  writeFileSync(path.join(workspaceRoot, name), content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator('main .milkdown a').first()).toBeVisible({ timeout: 10_000 });
}

test('Markdown 预览:悬停显示真实地址;单击不受信外链先确认(完整地址),取消不打开、打开才打开', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await stubShell(electronApp, [3]);
  const evil = 'https://evil.example/login?next=%2Fhome#x';
  await openPreview(window, workspaceRoot, 'links.md', `[https://good.example](${evil})\n`);
  const link = window.locator('main .milkdown a').first();
  await link.hover();
  // title 挂在 ProseMirror 之外的外层容器上:取链接最近的带 title 的祖先
  await expect.poll(() => link.evaluate((a) => a.closest('[title]')?.getAttribute('title') ?? null)).toBe(evil);

  await link.click();
  await expect.poll(async () => (await probe(electronApp)).boxes.length).toBe(1);
  const box = (await probe(electronApp)).boxes[0]!;
  expect(box.detail).toBe(evil);
  expect(box.message).toMatch(/Continuo/);
  expect(box.buttons).toHaveLength(4);
  expect((await probe(electronApp)).opened).toEqual([]);

  await setResponses(electronApp, [0]);
  await link.click();
  await expect.poll(async () => (await probe(electronApp)).opened).toEqual([evil]);
});

test('配置受信任的域 → 信任域名及其所有子域:写入 trusted-domains.json,之后同域不再询问;设置页列出该项', async ({
  electronApp,
  window,
  workspaceRoot,
  userDataDir,
}) => {
  await stubShell(electronApp, [2, 1]);
  await openPreview(
    window,
    workspaceRoot,
    'trust.md',
    '[a](https://docs.trusted.example/a)\n\n[b](https://www.trusted.example/b)\n\n[repo](https://github.com/philip1974/Continuo/issues)\n',
  );
  const links = window.locator('main .milkdown a');
  await links.nth(0).click();
  await expect.poll(async () => (await probe(electronApp)).opened).toEqual(['https://docs.trusted.example/a']);
  expect(JSON.parse(readFileSync(path.join(userDataDir, 'trusted-domains.json'), 'utf8'))).toEqual({
    version: 1,
    domains: ['*.trusted.example'],
  });
  await links.nth(1).click();
  await links.nth(2).click(); // 默认受信:本应用仓库
  await expect.poll(async () => (await probe(electronApp)).opened).toHaveLength(3);
  expect((await probe(electronApp)).boxes).toHaveLength(2);

  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.manageTrustedDomain'))).toBe(true);
  const row = window.locator('[data-setting-row="workbench.trustedDomains"]');
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row.getByText('*.trusted.example')).toBeVisible();
  await expect(row.getByText('https://github.com/philip1974/Continuo')).toBeVisible();
});

// 非默认端口:「信任 <域名:端口> 及其所有子域」写入带端口的模式(VSCode 按 authority),本次打开、同端口其它子域不再询问。
test('配置受信任的域 → 信任带非默认端口的域名及其所有子域:本次打开,之后同端口子域不再询问', async ({
  electronApp,
  window,
  workspaceRoot,
  userDataDir,
}) => {
  await stubShell(electronApp, [2, 1]);
  await openPreview(window, workspaceRoot, 'port.md', '[a](https://docs.port.example:8443/a)\n\n[b](https://www.port.example:8443/b)\n');
  const links = window.locator('main .milkdown a');
  await links.nth(0).click();
  await expect.poll(async () => (await probe(electronApp)).opened).toEqual(['https://docs.port.example:8443/a']);
  expect((await probe(electronApp)).boxes[1]!.buttons[1]).toContain('port.example:8443');
  expect(JSON.parse(readFileSync(path.join(userDataDir, 'trusted-domains.json'), 'utf8')).domains).toEqual(['*.port.example:8443']);
  await links.nth(1).click();
  await expect.poll(async () => (await probe(electronApp)).opened).toHaveLength(2);
  expect((await probe(electronApp)).boxes).toHaveLength(2);
});

const BLOCKED_TOAST = /(出于安全原因未打开此链接|this link was not opened|링크를 열지 않았습니다)/;
const TOO_LONG_TOAST = /(2048)/;

test('Markdown 预览:超过 2048 字符的链接点了给出「链接过长」提示,不打开', async ({ electronApp, window, workspaceRoot }) => {
  await stubShell(electronApp, []);
  await openPreview(window, workspaceRoot, 'long.md', `[long](https://long.example/${'a'.repeat(2100)})\n`);
  await window.locator('main .milkdown a').first().click();
  await expect(window.locator('.toast[data-level="warning"]', { hasText: TOO_LONG_TOAST })).toBeVisible({ timeout: 10_000 });
  expect((await probe(electronApp)).opened).toEqual([]);
  expect((await probe(electronApp)).boxes).toEqual([]);
});

/** 新建终端并输出一个 OSC 8 链接(显示文字 OSCLINKTEXT),返回链接文字所在的屏幕坐标。 */
async function printOscLink(window: Page, uri: string): Promise<{ x: number; y: number }> {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  const input = window.getByRole('textbox', { name: TERMINAL_INPUT });
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.focus();
  const text = () => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');
  await expect.poll(text, { timeout: 15_000 }).not.toBe('');
  // stty size:pty 的行数(同 terminal-links-title-keys)。不数 `.xterm-rows` 子元素 —— WebGL 渲染器下 DOM 行容器为空
  await window.keyboard.type(`clear; stty size; printf '\\033]8;;${uri}\\033\\\\OSCLINKTEXT\\033]8;;\\033\\\\\\n'`);
  await window.keyboard.press('Enter');
  await expect.poll(async () => (await text()).split('\n').some((l) => l === 'OSCLINKTEXT'), { timeout: 10_000 }).toBe(true);
  const size = [...(await text()).matchAll(/^(\d+) (\d+)$/gm)].pop();
  expect(size, 'stty size 输出').toBeTruthy();
  const rows = Number(size![1]);
  // 缓冲区行号 → 视口行号(clear 按 scrollOnEraseInDisplay 把原内容推进回滚,视口不在第 0 行)
  const viewportY = (await window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalViewport()))?.viewportY ?? 0;
  const row = (await text()).split('\n').indexOf('OSCLINKTEXT') - viewportY;
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]');
  const screen = (await host.locator('.xterm-screen').boundingBox())!;
  const lineH = screen.height / rows;
  const at = { x: screen.x + 30, y: screen.y + (row + 0.5) * lineH };
  await window.mouse.move(at.x, at.y + 1);
  await window.mouse.move(at.x, at.y);
  await expect(host).toHaveAttribute('title', new RegExp(`^${uri.replace(/[.]/g, '\\.')}\\n`), { timeout: 5_000 });
  return at;
}

async function modClick(window: Page, at: { x: number; y: number }): Promise<void> {
  await window.keyboard.down(MOD);
  await window.mouse.click(at.x, at.y);
  await window.keyboard.up(MOD);
}

test('终端 OSC 8 超链接:悬停显示真实地址,普通单击不打开,⌘ / Ctrl+单击经确认后打开', async ({ electronApp, window }) => {
  await stubShell(electronApp, []);
  const uri = 'https://osc.example/real';
  const at = await printOscLink(window, uri);

  await window.mouse.click(at.x, at.y);
  await window.waitForTimeout(300);
  expect((await probe(electronApp)).boxes).toEqual([]);

  await setResponses(electronApp, [0]);
  await modClick(window, at);
  await expect.poll(async () => (await probe(electronApp)).opened).toEqual([uri]);
  expect((await probe(electronApp)).boxes.map((b) => b.detail)).toEqual([uri]);
});

// scheme 不允许:与 Markdown 同一本地化提示(warn),不是 main 的内部英文报错;不弹确认框、不打开。
test('终端 OSC 8 ftp 链接 ⌘ / Ctrl+单击:提示「出于安全原因未打开此链接:ftp」,不打开', async ({ electronApp, window }) => {
  await stubShell(electronApp, []);
  const at = await printOscLink(window, 'ftp://osc.example/file');
  await modClick(window, at);
  await expect(window.locator('.toast[data-level="warning"]', { hasText: BLOCKED_TOAST }).filter({ hasText: 'ftp' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(window.locator('.toast', { hasText: /scheme not allowed|shell\.openExternal/ })).toHaveCount(0);
  expect((await probe(electronApp)).opened).toEqual([]);
  expect((await probe(electronApp)).boxes).toEqual([]);
});

test('资源管理器与 tab:文件名里的 RLO 可见化', async ({ window, workspaceRoot }) => {
  const name = 'invoice‮txt.md';
  writeFileSync(path.join(workspaceRoot, name), 'x\n');
  const shown = 'invoice�txt.md';
  const row = window.getByRole('treeitem').filter({ hasText: shown });
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.click();
  await expect(window.getByRole('tab').filter({ hasText: shown }).first()).toBeVisible({ timeout: 10_000 });
});

test('代码编辑器:双向控制字符显示为占位符,混进标识符的西里尔字母加框(BDD: editor-unicode-highlight)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'trojan.ts'), 'const isAdmin = false; /*‪ } ⁨ if (isAdmin) */\nconst pаssword = 1;\n');
  await openWorkspaceFile(window, ['src', 'trojan.ts']);
  const content = window.locator('main .cm-content');
  await expect(content).toBeVisible({ timeout: 10_000 });
  await expect(content.locator('.cm-specialChar')).toHaveCount(2);
  await expect(content.locator('.cm-ambiguousChar')).toHaveText(['а']);
});
