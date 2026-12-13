// 转到行 / 列(VSCode workbench.action.gotoLine):⌃G 打开 Quick Open 预填 `:`,键入行号回车跳过去(不写进正文);Esc 回到原位;
// ⌘P 里键入 `:N:C` 同样跳转。BDD: src/__tests__/editor-goto-line/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { QUICK_OPEN_SEARCH } from './helpers/palette';
import { waitForTestHooks } from './helpers/app-ready';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// 第 10–30 行是一个可折叠的函数(折叠用例);其余行 `const lineN = N;`
const LINES = Array.from({ length: 400 }, (_, i) =>
  i + 1 === 10 ? 'function f() {' : i + 1 === 30 ? '}' : i + 1 > 10 && i + 1 < 30 ? `  const line${i + 1} = ${i + 1};` : `const line${i + 1} = ${i + 1};`,
);
const FOLD = process.platform === 'darwin' ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft';

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui98a-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui98a-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'big.ts'), LINES.join('\n'));
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  // 关掉 Playwright 的焦点模拟:按真实焦点断言
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, /^big\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;', { timeout: 10_000 });
  await win.locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+Home');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
  return win;
}

test('⌃G → 输入 300 回车:光标落到第 300 行,行号不写进正文,焦点回到编辑器', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('Control+g');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toBeVisible();
  await expect(input).toHaveValue(':');
  await win.keyboard.type('300');
  await expect(input).toHaveValue(':300');
  // 实时预览:该行整行高亮并滚到可见,光标不动(VSCode 同)
  await expect(win.locator('.cm-rangeHighlight')).toHaveText('const line300 = 300;');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
  await win.keyboard.press('Enter');
  await expect(win.locator('.cm-rangeHighlight')).toHaveCount(0);
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-activeLine')).toHaveText('const line300 = 300;');
  await expect(win.locator('.cm-content')).toBeActiveElement();
  // 第一行没有被插入 300
  await win.keyboard.press('ControlOrMeta+Home');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
});

test('⌃G 预览后 Esc:高亮清掉,光标仍在打开前的位置', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('Control+g');
  await win.keyboard.type('200');
  await expect(win.locator('.cm-rangeHighlight')).toHaveText('const line200 = 200;');
  await win.keyboard.press('Escape');
  await expect(win.getByRole('combobox', { name: QUICK_OPEN_SEARCH })).toBeHidden();
  await expect(win.locator('.cm-rangeHighlight')).toHaveCount(0);
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
});

// 第 181 轮 B1:此前预览把光标移到目标行 → 光标进折叠区即展开折叠(逐键输入经过的中间行号也会),Esc / Enter 都不恢复
async function foldLine10(win: Page): Promise<void> {
  for (let i = 0; i < 9; i++) await win.keyboard.press('ArrowDown');
  await expect(win.locator('.cm-activeLine')).toContainText('function f() {');
  await win.keyboard.press(FOLD);
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
}

test('折叠 10–30 行,⌃G 输入 20 再 Esc:折叠仍在、光标不动', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await foldLine10(win);
  await win.keyboard.press('Control+g');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await win.keyboard.type('20');
  await expect(win.getByRole('option')).toContainText('20');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await win.keyboard.press('Escape');
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect(win.locator('.cm-activeLine')).toContainText('function f() {');
});

test('折叠 10–30 行,⌃G 逐键输入 150(经过 15)回车:第 10 行折叠仍在、光标在第 150 行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await foldLine10(win);
  await win.keyboard.press('Control+g');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await win.keyboard.type('15');
  await expect(input).toHaveValue(':15');
  await expect(win.getByRole('option')).toContainText('15');
  await win.keyboard.type('0');
  await expect(win.locator('.cm-rangeHighlight')).toHaveText('const line150 = 150;');
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-activeLine')).toHaveText('const line150 = 150;');
  // 第 10 行在视口外不渲染:回到文首(第 1 行不在折叠里,不展开)再看折叠占位
  await win.keyboard.press('ControlOrMeta+Home');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
});

// 第 269 轮 A1:终端与编辑器同 dock 组、终端在前(编辑器 DOM 被摘下)→ 与 ⇧⌘O 同一规则照常作用于活动编辑器,Enter 先露出编辑器组;
// 此前提示「请先打开文本编辑器」、输入行号无反应
test('终端挡住编辑器组:转到行输入 20 回车 → 露出编辑器,光标落到第 20 行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await waitForTestHooks(win);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.locator('[role=tab][data-panel-id^="terminal-"]').first()).toBeVisible({ timeout: 15_000 });
  await expect(win.locator('.cm-content')).toHaveCount(0); // 终端与编辑器同 dock 组,编辑器被挡住
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.gotoLine'))).toBe(true);
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toHaveValue(':');
  await win.keyboard.type('20');
  await expect(win.getByRole('option')).toContainText('20');
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-content')).toBeVisible();
  await expect(win.locator('.cm-activeLine')).toContainText('const line20 = 20;');
});

test('⌘P 里键入 `:50:7` 回车 → 第 50 行第 7 列;越界行号夹到最后一行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toBeVisible();
  await win.keyboard.type(':50:7');
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-activeLine')).toHaveText('const line50 = 50;');
  // 第 7 列:光标前是「const 」
  await win.keyboard.type('X');
  await expect(win.locator('.cm-activeLine')).toHaveText('const Xline50 = 50;');

  await win.keyboard.press('Control+g');
  await win.keyboard.type('99999');
  await win.keyboard.press('Enter');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line400 = 400;');
});
