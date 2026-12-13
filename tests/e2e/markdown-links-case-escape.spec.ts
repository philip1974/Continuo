// 笔记链接复审(第八十三轮):大小写与磁盘不同的链接复用已开标签(macOS)、源码模式 ⌘ 单击带转义的链接目标、`[x](<` ⌃Space 只有
// 路径与标题、输入法组字后补全列表恢复、切换工作区后 Markdown 索引释放旧根的 watcher、⌘P `#符号 路径` 过滤。
// BDD: src/__tests__/markdown-link-resolve/、markdown-anchor-links/、markdown-path-completion/、markdown-workspace-index/、
// markdown-workspace-symbols/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { EDITOR_MODE_SOURCE, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { expandTreeItem, explorerTreeItem } from './helpers/explorer';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

function writeVault(root: string): void {
  const w = (rel: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  w('index.md', '# 索引\n\n## 待办\n');
  w('projects/alpha.md', '# Alpha\n\n## 重复\n\nA\n');
  w('projects/beta.md', '# Beta\n\n## 重复\n\nB\n');
  w('notes/note-001.md', '# Note 1\n');
  w('中文笔记/读书笔记.md', '# 读书笔记\n');
  w('a(b.md', '# paren\n');
  w('a<b>.md', '# angle\n');
}

async function launch(): Promise<{ app: ElectronApplication; win: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui262-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui262-ws-'));
  dirs.push(ud, ws);
  writeVault(ws);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  return { app, win, ws };
}

/** 打开 index.md 的源码模式,光标移到文末新的一行。 */
async function openIndexSource(win: Page): Promise<void> {
  await openWorkspaceFile(win, ['index.md']);
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await expect(win.locator('main .cm-content')).toBeVisible();
  await win.locator('main .cm-content').click();
  await win.keyboard.press(`${MOD}+End`);
  await win.keyboard.press('Enter');
}

/** 源码视图里文字 text 第二个字符处的坐标(按文档位置取,不受高亮分段影响)。 */
async function textPoint(win: Page, text: string): Promise<{ x: number; y: number }> {
  const p = await win.locator('main .cm-content').first().evaluate((content, needle) => {
    type View = {
      state: { doc: { toString(): string } };
      coordsAtPos(pos: number): { left: number; right: number; top: number; bottom: number } | null;
    };
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const i = view.state.doc.toString().indexOf(needle);
    const c = i < 0 ? null : view.coordsAtPos(i + 1);
    return c && { x: c.left + 2, y: (c.top + c.bottom) / 2 };
  }, text);
  if (!p) throw new Error(`text not found: ${text}`);
  return p;
}

async function cmdClick(win: Page, text: string): Promise<void> {
  const { x, y } = await textPoint(win, text);
  await win.keyboard.down(MOD);
  await win.mouse.click(x, y);
  await win.keyboard.up(MOD);
}

const tabNames = (win: Page) =>
  win.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent?.trim() ?? '').filter((t) => t.endsWith('.md')));
const activeTitle = (win: Page) => win.locator('header').first();
const completionItems = (win: Page) => win.locator('.cm-tooltip-autocomplete li');

test('macOS:`[K](projects/ALPHA.md)` / `[K](Notes/NOTE-001)` 复用已开标签,资源管理器选中磁盘上的文件', async () => {
  test.skip(process.platform !== 'darwin', '大小写不敏感的默认文件系统');
  const { win } = await launch();
  await openWorkspaceFile(win, ['projects', 'alpha.md']);
  await openWorkspaceFile(win, ['notes', 'note-001.md']);
  await openIndexSource(win);
  await win.keyboard.insertText('[K](projects/ALPHA.md) [N](Notes/NOTE-001)');
  await win.keyboard.press('Escape');
  const before = await tabNames(win);

  await cmdClick(win, 'ALPHA.md');
  await expect(activeTitle(win)).toContainText('alpha.md');
  expect(await tabNames(win)).toEqual(before);
  await expect(explorerTreeItem(win, /^alpha\.md$/)).toHaveAttribute('aria-selected', 'true');

  await win.locator('[role=tab]', { hasText: 'index.md' }).first().click();
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await cmdClick(win, 'NOTE-001');
  await expect(activeTitle(win)).toContainText('note-001.md');
  expect(await tabNames(win)).toEqual(before);
  await expect(explorerTreeItem(win, /^note-001\.md$/)).toHaveAttribute('aria-selected', 'true');
});

test('源码模式 ⌘ 单击带转义的目标:`./a\\(b.md`、`<./a\\<b\\>.md>` 打开对应文件', async () => {
  const { win } = await launch();
  await openIndexSource(win);
  await win.keyboard.insertText('[p](./a\\(b.md) [q](<./a\\<b\\>.md>)');
  await win.keyboard.press('Escape');
  await cmdClick(win, './a\\(');
  await expect(activeTitle(win)).toContainText('a(b.md');

  await win.locator('[role=tab]', { hasText: 'index.md' }).first().click();
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await cmdClick(win, '[q]'); // 链接文字上(lezer 认不出这个链接,按行文字兜底)
  await expect(activeTitle(win)).toContainText('a<b>.md');
});

test('`[x](<` ⌃Space 只有路径与标题(没有 HTML 标签)', async () => {
  const { win } = await launch();
  await openIndexSource(win);
  await win.keyboard.insertText('[x](<');
  await win.keyboard.press('Control+Space');
  await expect(completionItems(win).filter({ hasText: 'notes/' })).toHaveCount(1);
  const items = await completionItems(win).allTextContents();
  expect(items.length).toBeGreaterThan(0);
  for (const label of items) expect(label).toMatch(/^#|\/$|\.md$/);
});

test('补全列表开着时输入法组字:组字结束后列表恢复(按组字结果过滤)', async () => {
  const { win } = await launch();
  await openIndexSource(win);
  await win.keyboard.type('[y](./');
  await expect(completionItems(win).filter({ hasText: '中文笔记/' })).toHaveCount(1);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
  // 组字中停一会儿(选候选字):组字中的拼音不匹配任何项,列表随之作废
  await expect(completionItems(win)).toHaveCount(0);
  await win.waitForTimeout(300);
  await cdp.send('Input.insertText', { text: '中' });
  await expect(completionItems(win)).toHaveText(['中文笔记/']);
  await expect(win.locator('main .cm-activeLine')).toHaveText('[y](./中)');
});

test('切换工作区后 Markdown 索引释放旧根的 watcher;关闭文件夹同理', async () => {
  const { app, win, ws } = await launch();
  const ws2 = mkdtempSync(path.join(tmpdir(), 'ui262-ws2-'));
  dirs.push(ws2);
  writeFileSync(path.join(ws2, 'two.md'), '# Two\n');
  const watched = (p: string) =>
    app.evaluate((_e, dir) => (globalThis as { __continuoDirWatched?: (d: string) => boolean }).__continuoDirWatched?.(dir) ?? null, p);

  // 用一次补全建索引(为工作区根申请 watcher)
  await openIndexSource(win);
  await win.keyboard.type('[a](./');
  await expect(completionItems(win).filter({ hasText: 'notes/' })).toHaveCount(1);
  await win.keyboard.press('Escape');
  expect(await watched(ws)).toBe(true);

  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, ws2);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
  await expect(explorerTreeItem(win, /^two\.md$/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => watched(ws)).toBe(false);

  // 新工作区里再用一次,然后关闭文件夹
  await openWorkspaceFile(win, ['two.md']);
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await win.locator('main .cm-content').click();
  await win.keyboard.press(`${MOD}+End`);
  await win.keyboard.press('Enter');
  await win.keyboard.type('[b](./');
  await expect(completionItems(win).filter({ hasText: 'two.md' })).toHaveCount(1);
  await win.keyboard.press('Escape');
  expect(await watched(ws2)).toBe(true);
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.closeFolder'))).toBe(true);
  await expect.poll(() => watched(ws2)).toBe(false);
});

test('⌘P `#重复 alpha`:第一段匹配标题、其余匹配文件路径', async () => {
  const { win } = await launch();
  await expandTreeItem(win, /^projects$/);
  await win.keyboard.press(`${MOD}+P`);
  const dialog = win.locator('[role="dialog"]');
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await win.keyboard.type('#重复');
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await win.keyboard.type(' alpha');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await expect(dialog.getByRole('option')).toContainText('## 重复');
  await expect(dialog.getByRole('option')).toContainText('projects/alpha.md');
});
