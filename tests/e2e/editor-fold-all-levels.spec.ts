// 全部折叠(VSCode editor.foldAll):折叠所有层级 —— 展开外层类后,里面的方法仍是折着的;全部展开去掉所有层级。
// BDD: src/__tests__/editor-text-commands/(第 5 条)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { editorTab } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { COMMAND_LIST, commandPaletteInput } from './helpers/palette';

const isMac = process.platform === 'darwin';
const UNFOLD = isMac ? 'Meta+Alt+BracketRight' : 'Control+Shift+BracketRight';
const SRC = [
  'class A {',
  '  m1() {',
  '    return 1;',
  '  }',
  '  m2() {',
  '    if (x) {',
  '      y();',
  '    }',
  '  }',
  '}',
  'const z = 1;',
].join('\n');

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(extraFiles: Readonly<Record<string, string>> = {}): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'fold-all-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'fold-all-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), SRC);
  for (const [name, text] of Object.entries(extraFiles)) writeFileSync(path.join(ws, name), text);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, /^a\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('const z = 1;', { timeout: 10_000 });
  await win.locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+Home');
  return win;
}

const lines = (win: Page): Promise<string[]> => win.locator('.cm-content .cm-line').allTextContents();

async function runFromPalette(win: Page, query: string, title: RegExp): Promise<void> {
  await win.keyboard.press('ControlOrMeta+Shift+p');
  const input = commandPaletteInput(win);
  await expect(input).toBeVisible();
  await input.fill(query);
  await expect(win.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').first()).toContainText(title);
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
}

test('全部折叠后展开类:类里的方法仍折叠;全部展开恢复所有层级', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await runFromPalette(win, 'Fold All', /^(全部折叠|Fold All|모두 접기)/);
  await expect.poll(() => lines(win)).toEqual(['class A {…}', 'const z = 1;']);
  // 光标在类首行 → 展开类:里面两个方法仍是折着的(此前只折最外层,方法全展开)
  await win.keyboard.press(UNFOLD);
  await expect.poll(() => lines(win)).toEqual(['class A {', '  m1() {…}', '  m2() {…}', '}', 'const z = 1;']);
  await runFromPalette(win, 'Unfold All', /^(全部展开|Unfold All|모두 펼치기)/);
  await expect.poll(() => lines(win)).toEqual(SRC.split('\n'));
});

// 第八十八轮审计 A:大文件全部折叠要分片续解析,期间切走 tab(视图销毁)→ 此前这次全部折叠被静默丢弃;切回来应已全部折叠
test('大文件全部折叠中切到别的 tab 再切回来 → 已全部折叠', async () => {
  test.setTimeout(90_000);
  let big = '';
  for (let i = 0; i < 800; i++) big += `function f${i}(a) {\n${'  a = a + 1; // ............................................\n'.repeat(20)}}\n`;
  const win = await launch({ 'big.ts': big });
  await waitForTestHooks(win);
  await openTreeItem(win, /^big\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('function f0(a) {', { timeout: 10_000 });
  await win.locator('.cm-content').click();
  // 全部折叠后立即(同一任务里、第一片续解析之前)切到 a.ts:经命令面板执行时,等面板收起期间解析可能已跑完
  const switched = await win.evaluate(async () => {
    await globalThis.__continuoTest!.executeCommand('editor.foldAll');
    const tab = [...document.querySelectorAll<HTMLElement>('[role=tab]')].find((el) => el.textContent?.startsWith('a.ts'));
    tab?.click();
    return tab !== undefined;
  });
  expect(switched).toBe(true);
  await expect(win.locator('.cm-content')).toContainText('const z = 1;');
  await win.waitForTimeout(3000);
  await editorTab(win, 'big.ts').click();
  await expect.poll(async () => (await lines(win)).slice(0, 3), { timeout: 15_000 }).toEqual([
    'function f0(a) {…}',
    'function f1(a) {…}',
    'function f2(a) {…}',
  ]);
});
