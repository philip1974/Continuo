// 启动时上次的工作区根不可用(改名移走 / 原路径换成同名文件)→ 编辑器会话不被清空写回;根回来后重启 tab 照常恢复。
// 多窗口时只有根不可用的那个窗口保留旧会话,别的窗口照常。恢复的展开状态里已不存在的文件夹,之后外部新建同名文件夹不自动展开。
// BDD: src/__tests__/editor-session-restore/README.md「启动时工作区根不可用」、src/__tests__/explorer-tree/README.md「恢复的展开状态」
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_TABS, openWorkspaceFile } from './helpers/editor';
import { explorerMoreActionsButton, explorerRow, explorerSidebar } from './helpers/explorer';
import { SETTINGS } from './helpers/settings';
import { readPersistedExplorer } from './helpers/persisted-explorer';

let base = '';
let userData = '';
const apps: ElectronApplication[] = [];

test.beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'sru-'));
  userData = path.join(base, 'ud');
  mkdirSync(userData);
});

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  rmSync(base, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await launchContinuo(userData);
  apps.push(app);
  const main = await app.firstWindow();
  await expect(main.getByRole('button', { name: SETTINGS })).toBeVisible({ timeout: 15_000 });
  await waitForTestHooks(main);
  return { app, main };
}

async function quit(app: ElectronApplication): Promise<void> {
  await closeDiscardingUnsaved(app);
  apps.splice(apps.indexOf(app), 1);
}

const tabs = (page: Page) => page.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');

interface PersistedWindow {
  windowSeq: number;
  workspace: { root: string | null };
  explorer: { expandedPaths: string[] };
  editor?: { openFilePaths: string[]; activePath: string | null };
}
const persistedWindows = () => (readPersistedExplorer(userData) as { windows: PersistedWindow[] }).windows;

function makeWorkspace(name: string, files: readonly string[]): string {
  const ws = path.join(base, name);
  mkdirSync(path.join(ws, 'src'), { recursive: true });
  for (const f of files) writeFileSync(path.join(ws, f), `export const x = '${f}';\n`);
  return ws;
}

for (const how of ['改名移走', '原路径换成同名文件'] as const) {
  test(`根${how}期间启动再退出 → 会话不被清空;根回来后重启 a.ts、b.ts 恢复`, async () => {
    test.setTimeout(150_000);
    const ws = makeWorkspace('proj', ['a.ts', 'b.ts']);
    seedExplorerJson(userData, { root: ws, expandedPaths: [ws, path.join(ws, 'src')] });
    let { app, main } = await launch();
    await openWorkspaceFile(main, ['a.ts']);
    await openWorkspaceFile(main, ['b.ts']);
    await expect(tabs(main)).toHaveCount(2);
    await expect.poll(() => persistedWindows()[0]?.editor?.openFilePaths, { timeout: 10_000 }).toEqual([
      path.join(ws, 'a.ts'),
      path.join(ws, 'b.ts'),
    ]);
    await quit(app);

    const moved = path.join(base, 'proj-moved');
    renameSync(ws, moved);
    if (how === '原路径换成同名文件') writeFileSync(ws, 'not a folder\n');
    ({ app, main } = await launch());
    await main.waitForTimeout(3_000);
    await expect(tabs(main)).toHaveCount(0);
    await quit(app);
    const held = persistedWindows()[0]!;
    expect(held.workspace.root).toBe(ws);
    expect(held.editor?.openFilePaths).toEqual([path.join(ws, 'a.ts'), path.join(ws, 'b.ts')]);
    expect(held.editor?.activePath).toBe(path.join(ws, 'b.ts'));
    expect(held.explorer.expandedPaths).toContain(path.join(ws, 'src'));

    if (how === '原路径换成同名文件') rmSync(ws);
    renameSync(moved, ws);
    ({ app, main } = await launch());
    await expect(tabs(main)).toHaveCount(2, { timeout: 15_000 });
    await expect(tabs(main).nth(0)).toContainText('a.ts');
    await expect(tabs(main).nth(1)).toContainText('b.ts');
    await expect(main.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab', { selected: true })).toContainText('b.ts');
  });
}

test('两个窗口,只有主窗的根不可用 → 主窗会话保留、另一窗照常;根回来后两窗 tab 都恢复', async () => {
  test.setTimeout(180_000);
  const wsA = makeWorkspace('alpha', ['a.ts']);
  const wsB = makeWorkspace('bravo', ['b.ts']);
  seedExplorerJson(userData, { root: wsA });
  let { app, main } = await launch();
  await openWorkspaceFile(main, ['a.ts']);
  await app.evaluate(({ app: electronApp }, p) => {
    electronApp.emit('open-file', { preventDefault: () => undefined }, p);
  }, wsB);
  await expect.poll(() => app.windows().length, { timeout: 10_000 }).toBe(2);
  let second = app.windows().find((w) => w !== main)!;
  await expect(explorerSidebar(second)).toContainText('b.ts', { timeout: 15_000 });
  await openWorkspaceFile(second, ['b.ts']);
  const seqB = Number(new URL(second.url()).searchParams.get('windowSeq'));
  await expect.poll(() => persistedWindows().find((w) => w.windowSeq === seqB)?.editor?.openFilePaths, { timeout: 10_000 })
    .toEqual([path.join(wsB, 'b.ts')]);
  await expect.poll(() => persistedWindows().find((w) => w.windowSeq === 0)?.editor?.openFilePaths, { timeout: 10_000 })
    .toEqual([path.join(wsA, 'a.ts')]);
  await quit(app);

  const moved = path.join(base, 'alpha-moved');
  renameSync(wsA, moved);
  ({ app, main } = await launch());
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  second = app.windows().find((w) => w !== main)!;
  await expect(tabs(second)).toHaveCount(1, { timeout: 15_000 });
  await main.waitForTimeout(3_000);
  await expect(tabs(main)).toHaveCount(0);
  await quit(app);
  const mid = persistedWindows();
  expect(mid.find((w) => w.windowSeq === 0)?.editor?.openFilePaths).toEqual([path.join(wsA, 'a.ts')]);
  expect(mid.find((w) => w.windowSeq === seqB)?.editor?.openFilePaths).toEqual([path.join(wsB, 'b.ts')]);

  renameSync(moved, wsA);
  ({ app, main } = await launch());
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  second = app.windows().find((w) => w !== main)!;
  await expect(tabs(main)).toHaveCount(1, { timeout: 15_000 });
  await expect(tabs(main).first()).toContainText('a.ts');
  await expect(tabs(second)).toHaveCount(1, { timeout: 15_000 });
  await expect(tabs(second).first()).toContainText('b.ts');
});

test('恢复的展开状态里已不存在的文件夹:启动后外部新建同名文件夹 → 按默认折叠,不自动展开', async () => {
  test.setTimeout(90_000);
  const ws = makeWorkspace('proj', ['a.ts']);
  writeFileSync(path.join(ws, 'src', 'inside.ts'), '\n');
  seedExplorerJson(userData, { root: ws, expandedPaths: [ws, path.join(ws, 'src'), path.join(ws, 'gone')] });
  const { main } = await launch();
  await expect(explorerRow(main, 'inside.ts')).toBeVisible({ timeout: 15_000 }); // 仍存在的照常展开
  mkdirSync(path.join(ws, 'gone'));
  writeFileSync(path.join(ws, 'gone', 'x.ts'), '\n');
  await expect(explorerRow(main, 'gone')).toBeVisible({ timeout: 15_000 });
  await expect(explorerRow(main, 'gone')).toHaveAttribute('aria-expanded', 'false');
  await main.waitForTimeout(1_000);
  await expect(explorerRow(main, 'x.ts')).toHaveCount(0);
});

test('同一窗口切回有快照的文件夹:快照里展开的文件夹已被移走 → 之后外部新建同名文件夹不自动展开,展开项移出持久化', async () => {
  test.setTimeout(90_000);
  const one = makeWorkspace('sw-one', ['a.ts']);
  const two = makeWorkspace('sw-two', ['marker-two.ts']);
  const sub = path.join(one, 'sub');
  mkdirSync(sub);
  writeFileSync(path.join(sub, 'inner.ts'), '\n');
  seedExplorerJson(userData, { root: one, recentRoots: [one, two], expandedPaths: [one, sub] });
  const { main } = await launch();
  await expect(explorerRow(main, 'inner.ts')).toBeVisible({ timeout: 15_000 });
  const switchTo = async (dir: string): Promise<void> => {
    await explorerMoreActionsButton(main).click();
    await main.getByRole('menuitem', { name: path.basename(dir), exact: false }).click();
  };
  await switchTo(two);
  await expect(explorerRow(main, 'marker-two.ts')).toBeVisible({ timeout: 15_000 });
  rmSync(sub, { recursive: true });
  await switchTo(one);
  await expect(explorerRow(main, 'a.ts')).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => {
      const w = persistedWindows()[0];
      return [w?.workspace.root, w?.explorer.expandedPaths.includes(one), w?.explorer.expandedPaths.includes(sub)];
    }, { timeout: 10_000 })
    .toEqual([one, true, false]);
  mkdirSync(sub);
  writeFileSync(path.join(sub, 'later.ts'), '\n');
  await expect(explorerRow(main, 'sub')).toBeVisible({ timeout: 15_000 });
  await expect(explorerRow(main, 'sub')).toHaveAttribute('aria-expanded', 'false');
  await main.waitForTimeout(1_000);
  await expect(explorerRow(main, 'later.ts')).toHaveCount(0);
  expect(persistedWindows()[0]?.explorer.expandedPaths).not.toContain(sub);
});
