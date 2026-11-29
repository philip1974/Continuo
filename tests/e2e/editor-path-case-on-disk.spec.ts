// 第八十四轮审计 A 组(macOS 大小写不敏感卷):工作区根的写法与磁盘不同时资源管理器改名后标签跟随(不变成「已删除」);外部只改了
// 大小写后双击磁盘拼写的文件 → 复用已开的脏标签(不多开);区分大小写的卷上只差大小写的两个文件各开各的。
// BDD: src/__tests__/markdown-link-resolve/(link-case-on-disk.spec.ts)
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { EDITOR_TABS, openWorkspaceFile } from './helpers/editor';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';

// 每个用例启动一次应用、结束时关闭(高负载机器上关闭可能较慢)
test.beforeEach(() => {
  test.setTimeout(90_000);
});

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DELETED = /[(（](Deleted|已删除|삭제됨)[)）]/;

async function launch(root: string): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui264-ud-'));
  dirs.push(ud);
  seedExplorerJson(ud, { root });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  return win;
}

const tabs = (win: Page) => win.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
const activeTab = (win: Page) => win.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
const docText = (win: Page) =>
  win.locator('main .cm-content').first().evaluate((el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());

async function typeAtStart(win: Page, text: string): Promise<void> {
  await win.locator('main .cm-content').first().click();
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+Home' : 'Control+Home');
  await win.keyboard.type(text);
}

test.describe('macOS 大小写不敏感卷', () => {
  test.skip(process.platform !== 'darwin', 'macOS only');

  test('工作区根以与磁盘不同的大小写打开:资源管理器改名后标签跟随,不显示已删除,保存写到新名字', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'ui264-ws-'));
    dirs.push(base);
    mkdirSync(path.join(base, 'Proj'));
    writeFileSync(path.join(base, 'Proj', 'a.md'), '# A\n');
    test.skip(!existsSync(path.join(base, 'proj')), 'case-sensitive tmp volume');
    // 根按小写打开(磁盘上是 Proj)
    const root = path.join(base, 'proj');
    const win = await launch(root);
    await openWorkspaceFile(win, ['a.md']);
    await expect.poll(() => activeTab(win)).toBe(path.join(root, 'a.md'));
    // Markdown 默认编辑模式;切到源码模式以便键入
    await win.locator('main').getByRole('radio', { name: /^(源码|Source|소스)$/ }).first().click();
    await typeAtStart(win, 'X');
    const row = explorerTreeItem(win, /^a\.md$/);
    await row.click();
    await row.press('F2');
    const input = win.locator('input:focus');
    await expect(input).toBeVisible({ timeout: 5_000 });
    await input.press('ControlOrMeta+KeyA');
    await input.fill('b.md');
    await input.press('Enter');
    await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'b.md'));
    await expect(tabs(win)).toHaveCount(1);
    const tab = tabs(win).first();
    await expect(tab).toContainText('b.md');
    // 外部同步的确认(防抖 + 复查)之后仍不是已删除
    await win.waitForTimeout(2_000);
    await expect(tab).not.toContainText(DELETED);
    await win.keyboard.press('ControlOrMeta+KeyS');
    await expect.poll(() => readFileSync(path.join(base, 'Proj', 'b.md'), 'utf8'), { timeout: 10_000 }).toBe('X# A\n');
    expect(existsSync(path.join(base, 'Proj', 'a.md'))).toBe(false);
    await win.screenshot({ path: test.info().outputPath('root-case-rename-follows.png') });
  });

  test('外部只改大小写(a.txt → A.txt)后双击 A.txt:复用已开的脏标签,不多开,未保存的修改保留', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui264-ws-'));
    dirs.push(root);
    writeFileSync(path.join(root, 'a.txt'), 'disk\n');
    writeFileSync(path.join(root, 'other.txt'), 'o\n');
    test.skip(!existsSync(path.join(root, 'A.TXT')), 'case-sensitive tmp volume');
    const win = await launch(root);
    await openWorkspaceFile(win, ['a.txt']);
    await typeAtStart(win, 'mine ');
    await expect.poll(() => docText(win)).toBe('mine disk\n');
    renameSync(path.join(root, 'a.txt'), path.join(root, 'A.txt'));
    await expect(explorerTreeItem(win, /^A\.txt$/)).toBeVisible({ timeout: 15_000 });
    await openTreeItem(win, /^A\.txt$/);
    await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'A.txt'));
    await expect(tabs(win)).toHaveCount(1);
    await expect(tabs(win).first()).toContainText('A.txt');
    expect(await docText(win)).toBe('mine disk\n');
    await win.screenshot({ path: test.info().outputPath('external-case-rename-reuse.png') });
  });
});

// 区分大小写的卷(hdiutil 建的 APFS Case-sensitive 映像,路径经 CASE_SENSITIVE_VOLUME 传入;没有就跳过)
test('区分大小写的卷上 a.txt 与 A.txt 是两个文件:各开各的标签,内容各自', async () => {
  const volume = process.env.CASE_SENSITIVE_VOLUME;
  test.skip(volume === undefined || !existsSync(volume), 'needs CASE_SENSITIVE_VOLUME');
  const root = mkdtempSync(path.join(volume!, 'ws-'));
  dirs.push(root);
  writeFileSync(path.join(root, 'a.txt'), 'lower\n');
  writeFileSync(path.join(root, 'A.txt'), 'UPPER\n');
  const win = await launch(root);
  await openTreeItem(win, /^a\.txt$/);
  await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'a.txt'));
  await openTreeItem(win, /^A\.txt$/);
  await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'A.txt'));
  await expect(tabs(win)).toHaveCount(2);
  expect(await docText(win)).toBe('UPPER\n');
  await tabs(win).filter({ hasText: /^a\.txt/ }).first().click();
  await expect.poll(() => docText(win)).toBe('lower\n');
});

// 第八十五轮审计 A 组:互为硬链接(dev + ino 相同)的 a.txt / A.txt 此前被合并成一个标签、来回改名
test('区分大小写的卷上 a.txt 与 A.txt 互为硬链接:两个标签各自独立,来回切换不改名', async () => {
  const volume = process.env.CASE_SENSITIVE_VOLUME;
  test.skip(volume === undefined || !existsSync(volume), 'needs CASE_SENSITIVE_VOLUME');
  const root = mkdtempSync(path.join(volume!, 'ws-'));
  dirs.push(root);
  writeFileSync(path.join(root, 'a.txt'), 'same\n');
  linkSync(path.join(root, 'a.txt'), path.join(root, 'A.txt'));
  const win = await launch(root);
  await openTreeItem(win, /^a\.txt$/);
  await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'a.txt'));
  await typeAtStart(win, 'mine ');
  await openTreeItem(win, /^A\.txt$/);
  await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'A.txt'));
  await expect(tabs(win)).toHaveCount(2);
  expect(await docText(win)).toBe('same\n');
  await openTreeItem(win, /^a\.txt$/);
  await expect.poll(() => activeTab(win), { timeout: 10_000 }).toBe(path.join(root, 'a.txt'));
  await expect(tabs(win)).toHaveCount(2);
  expect(await docText(win)).toBe('mine same\n');
  await expect(tabs(win).filter({ hasText: /^a\.txt/ })).toHaveCount(1);
  await expect(tabs(win).filter({ hasText: /^A\.txt/ })).toHaveCount(1);
  await win.screenshot({ path: test.info().outputPath('case-sensitive-hardlink-two-tabs.png') });
});
