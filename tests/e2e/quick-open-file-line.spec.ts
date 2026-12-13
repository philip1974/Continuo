// ⌘P 输入 `文件名:行号`(VSCode Quick Open 同):剥掉行号匹配文件,打开后光标在该行;后退一次回到来处。
// BDD: src/__tests__/quick-open-file-line/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { test, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { QUICK_OPEN_SEARCH } from './helpers/palette';

const isMac = process.platform === 'darwin';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui102b-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui102b-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'const a = 1;\n');
  writeFileSync(path.join(ws, 'long.ts'), Array.from({ length: 400 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n'));
  writeFileSync(path.join(ws, 'gbk.txt'), iconv.encode('第一行\n第二行\n第三行\n', 'gbk'));
  writeFileSync(path.join(ws, 'bin.dat'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02]));
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, /^a\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('const a = 1;', { timeout: 10_000 });
  await win.locator('.cm-content').click();
  return win;
}

test('`long.ts:200` 列出 long.ts,回车打开并跳到第 200 行(在视野内),焦点在编辑器;后退一次回到 a.ts', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toBeVisible();
  await win.keyboard.type('long.ts:200');
  await expect(win.getByRole('option')).toHaveCount(1);
  await expect(win.getByRole('option').first()).toContainText('long.ts');
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  const active = win.locator('.cm-activeLine');
  await expect(active).toHaveText('const line200 = 200;', { timeout: 10_000 });
  await expect(active).toBeInViewport();
  await expect(win.locator('.cm-content')).toBeActiveElement();
  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const a = 1;');
  await expect(win.locator('.cm-content')).not.toContainText('const line200');
});

test('`long.ts(120,7)`:跳到第 120 行第 7 列', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type('long.ts(120,7)');
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Enter');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line120 = 120;', { timeout: 10_000 });
  await win.keyboard.type('X');
  await expect(win.locator('.cm-activeLine')).toHaveText('const Xline120 = 120;');
});

/** ⌘N 新建无标题-1 并输入 u1…u6,再切回 a.ts;返回按界面语言的显示名。 */
async function untitledInHistory(win: Page): Promise<string> {
  await win.keyboard.press('ControlOrMeta+n');
  await expect
    .poll(() => win.evaluate(() => document.activeElement?.closest('.cm-content')?.getAttribute('aria-label') ?? ''))
    .toMatch(/^(Untitled-1|无标题-1|제목 없음-1)/);
  await win.keyboard.type('u1\nu2\nu3\nu4\nu5\nu6');
  await openTreeItem(win, /^a\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('const a = 1;');
  const lang = await win.evaluate(() => document.documentElement.lang);
  return lang.startsWith('zh') ? '无标题-1' : lang.startsWith('ko') ? '제목 없음-1' : 'Untitled-1';
}

/** 焦点所在编辑器的文件名(可访问名称逗号前的部分,后面是「编辑器 / 编辑器组 N」)与光标所在行的文本。 */
const focusedEditorLine = (win: Page) =>
  win.evaluate(() => {
    const editor = document.activeElement?.closest('.cm-editor');
    const label = editor?.querySelector('.cm-content')?.getAttribute('aria-label') ?? '';
    return `${label.split(',')[0]}|${editor?.querySelector('.cm-activeLine')?.textContent ?? ''}`;
  });

test('编辑器历史里的无标题编辑器 `无标题-1:3` → 切到该 tab 并跳到第 3 行(焦点在它);越界夹到末行;不报「打开失败」', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const name = await untitledInHistory(win);
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  for (const [query, line] of [[`${name}:3`, 'u3'], [`${name}:99`, 'u6']] as const) {
    await win.keyboard.press('ControlOrMeta+p');
    await expect(input).toBeVisible();
    await win.keyboard.type(query);
    await expect(win.getByRole('option')).toHaveCount(1);
    await win.keyboard.press('Enter');
    await expect(input).toBeHidden();
    await expect.poll(() => focusedEditorLine(win), { timeout: 10_000 }).toBe(`${name}|${line}`);
    await openTreeItem(win, /^a\.ts$/);
    await expect(win.locator('.cm-content')).toContainText('const a = 1;');
  }
  await expect(win.getByText(/(打开失败|Failed to open|열기 실패)/)).toHaveCount(0);
});

test('⌥Enter 带行号在侧边打开无标题编辑器 → 侧边组里定位到该行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const name = await untitledInHistory(win);
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type(`${name}:2`);
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Alt+Enter');
  await expect.poll(() => focusedEditorLine(win), { timeout: 10_000 }).toBe(`${name}|u2`);
  await expect(win.locator('.cm-editor')).toHaveCount(2);
});

test('行号越界 `long.ts:9999`(共 400 行)→ 夹到最后一行(VSCode 同;同 ⌃G 转到行)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type('long.ts:9999');
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Enter');
  const active = win.locator('.cm-activeLine');
  await expect(active).toHaveText('const line400 = 400;', { timeout: 10_000 });
  await expect(active).toBeInViewport();
  await expect(win.locator('.cm-content')).toBeActiveElement();
});

// 带行号打开非 UTF-8 / 二进制文件与不带行号(资源管理器 / ⌘P)同一套处理:此前 openFileInEditor 把 FS_UNKNOWN_ENCODING /
// FS_NOT_UTF8 / FS_FILE_TOO_LARGE 都改成 EXCEPTION → 不弹编码选择器,toast 显示主进程英文原文「file is binary: /…」。
test('`gbk.txt:2`(GBK)→ 弹编码选择器,选 GBK 后打开并定位到第 2 行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type('gbk.txt:2');
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Enter');
  const gbk = win.locator('.wm-modal-content [data-encoding-pick="gbk"]');
  await expect(gbk).toBeVisible({ timeout: 10_000 });
  await gbk.click();
  await expect(win.locator('.cm-activeLine')).toHaveText('第二行', { timeout: 10_000 });
  await expect(win.locator('.cm-content')).toBeActiveElement();
  await expect(win.locator('footer [data-statusbar-encoding]')).toHaveText('GBK');
  await expect(win.getByText(/(打开失败|Failed to open|열기 실패)/)).toHaveCount(0);
});

test('`bin.dat:1`(二进制)→ 提示按界面语言的「二进制或非 UTF-8」原因,不露主进程原文', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type('bin.dat:1');
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Enter');
  await expect(win.locator('.toast').filter({ hasText: /(文件是二进制或非 UTF-8 编码|File is binary or not UTF-8|바이너리이거나 UTF-8)/ })).toBeVisible({
    timeout: 10_000,
  });
  await expect(win.getByText(/file is binary:/)).toHaveCount(0);
});
