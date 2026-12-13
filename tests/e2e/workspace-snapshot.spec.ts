// 按文件夹的会话快照(VSCode workspace storage):关掉文件夹的窗口后再打开它 / 同一窗口切走再切回,编辑器 tab 与侧栏回来。
// BDD: src/__tests__/workspace-snapshot/
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  EXPLORER_HIDE,
  EXPLORER_SHOW,
  explorerMoreActionsButton,
  explorerRow,
  explorerSidebar,
  openTreeItem,
} from './helpers/explorer';
import {
  DOCK_POPOUT,
  EDITOR_MODE_EDIT,
  EDITOR_MODE_SOURCE,
  EDITOR_TABS,
  editorModeButton,
  editorTab,
  openWorkspaceFile,
} from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady } from './helpers/app-ready';
import { readPersistedExplorer } from './helpers/persisted-explorer';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

interface DiskWindow {
  windowSeq: number;
  workspace: { root: string | null };
  layoutUi?: { sidebarOpen: boolean };
  editor?: { openFilePaths: string[] };
}
interface Disk {
  windows: DiskWindow[];
  workspaceSnapshots?: { workspace: { root: string }; editor?: { openFilePaths: string[] } }[];
}

function readDisk(ud: string): Disk | null {
  try {
    return readPersistedExplorer(ud) as Disk;
  } catch {
    return null;
  }
}

async function openFolderInNewWindow(app: ElectronApplication, dir: string): Promise<Page> {
  const next = app.waitForEvent('window');
  // e2e 下应用菜单被禁用,走 macOS open-file(拖文件夹到 Dock)入口:与「在新窗口打开文件夹」同一 openWorkspaceWindowWith。
  await app.evaluate(({ app: electronApp }, p) => {
    electronApp.emit('open-file', { preventDefault: () => undefined }, p);
  }, dir);
  const page = await next;
  await page.waitForLoadState('domcontentloaded');
  await waitForAppReady(page);
  return page;
}

test('复现 a:ws2 窗口开着 w1.ts、侧栏隐藏 → 关掉窗口 → 再打开 ws2,tab 与侧栏状态回来', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('wssnap-ud-');
  const ws1 = tempDir('wssnap-ws1-');
  const ws2 = tempDir('wssnap-ws2-');
  writeFileSync(path.join(ws1, 'marker.txt'), 'x\n');
  writeFileSync(path.join(ws2, 'w1.ts'), 'export const w1 = 1;\n');
  seedExplorerJson(ud, { root: ws1 });
  const app = await launchContinuo(ud);
  apps.push(app);
  const main = await app.firstWindow();
  await expect(explorerSidebar(main)).toContainText('marker.txt', { timeout: 15_000 });

  const first = await openFolderInNewWindow(app, ws2);
  const seq = new URL(first.url()).searchParams.get('windowSeq');
  await openWorkspaceFile(first, ['w1.ts']);
  await first.getByRole('button', EXPLORER_HIDE).click();
  await expect
    .poll(() => {
      const w = readDisk(ud)?.windows.find((x) => String(x.windowSeq) === seq);
      return [w?.editor?.openFilePaths.some((p) => p.endsWith('w1.ts')), w?.layoutUi?.sidebarOpen];
    }, { timeout: 10_000 })
    .toEqual([true, false]);

  // 关掉这个窗口(走关窗 flush)
  await app.evaluate(({ BrowserWindow }, s) => {
    BrowserWindow.getAllWindows()
      .find((w) => new URL(w.webContents.getURL()).searchParams.get('windowSeq') === s)!
      .close();
  }, seq!);
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(1);
  await expect
    .poll(() => readDisk(ud)?.workspaceSnapshots?.some((s) => s.editor?.openFilePaths.some((p) => p.endsWith('w1.ts'))), {
      timeout: 10_000,
    })
    .toBe(true);

  const reopened = await openFolderInNewWindow(app, ws2);
  expect(new URL(reopened.url()).searchParams.get('windowSeq')).not.toBe(seq);
  await expect(editorTab(reopened, 'w1.ts')).toBeVisible({ timeout: 15_000 });
  await expect(reopened.getByRole('button', EXPLORER_SHOW)).toBeVisible();
});

// VSCode:辅助窗口随工作区恢复。快照带 dock 布局(含 popout 组),重开该文件夹时子窗随布局恢复。
test('ws2 窗口有弹出的子窗 → 关掉 → 再打开 ws2,子窗随布局恢复', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('wssnap-ud-');
  const ws1 = tempDir('wssnap-ws1-');
  const ws2 = tempDir('wssnap-ws2-');
  writeFileSync(path.join(ws1, 'marker.txt'), 'x\n');
  writeFileSync(path.join(ws2, 'w1.ts'), 'export const w1 = 1;\n');
  seedExplorerJson(ud, { root: ws1 });
  const app = await launchContinuo(ud);
  apps.push(app);
  const main = await app.firstWindow();
  await expect(explorerSidebar(main)).toContainText('marker.txt', { timeout: 15_000 });

  const first = await openFolderInNewWindow(app, ws2);
  const seq = new URL(first.url()).searchParams.get('windowSeq');
  await openWorkspaceFile(first, ['w1.ts']);
  await first.getByRole('button', { name: DOCK_POPOUT }).first().click();
  await expect.poll(() => app.windows().length, { timeout: 10_000 }).toBe(3);
  await expect
    .poll(() => {
      const w = readDisk(ud)?.windows.find((x) => String(x.windowSeq) === seq) as { layout?: { popoutGroups?: unknown[] } };
      return w?.layout?.popoutGroups?.length ?? 0;
    }, { timeout: 10_000 })
    .toBe(1);

  await app.evaluate(({ BrowserWindow }, s) => {
    BrowserWindow.getAllWindows()
      .find((w) => new URL(w.webContents.getURL()).searchParams.get('windowSeq') === s)!
      .close();
  }, seq!);
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(1);

  const reopened = await openFolderInNewWindow(app, ws2);
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(3);
  const child = app.windows().find((w) => w !== main && w !== reopened)!;
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  await expect(editorTab(child, 'w1.ts')).toBeVisible({ timeout: 10_000 });
});

test('复现 b:同一窗口 ws2(w2.ts)→ 切到 ws3 → 切回 ws2,w2.ts 回来', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('wssnap-ud-');
  const ws2 = tempDir('wssnap-ws2-');
  const ws3 = tempDir('wssnap-ws3-');
  writeFileSync(path.join(ws2, 'w2.ts'), 'export const w2 = 2;\n');
  writeFileSync(path.join(ws3, 'only-in-ws3.txt'), '3\n');
  seedExplorerJson(ud, { root: ws2, recentRoots: [ws2, ws3] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['w2.ts']);
  await expect(editorTab(win, 'w2.ts')).toBeVisible({ timeout: 10_000 });

  const switchTo = async (dir: string): Promise<void> => {
    await explorerMoreActionsButton(win).click();
    await win.getByRole('menuitem', { name: path.basename(dir), exact: false }).click();
  };

  await switchTo(ws3);
  await expect(explorerSidebar(win)).toContainText('only-in-ws3.txt', { timeout: 10_000 });
  await expect(editorTab(win, 'w2.ts')).toHaveCount(0);

  await switchTo(ws2);
  await expect(explorerSidebar(win)).not.toContainText('only-in-ws3.txt', { timeout: 10_000 });
  await expect(editorTab(win, 'w2.ts')).toBeVisible({ timeout: 10_000 });
});

// 快照省略的搜索输入 / Markdown 模式是默认值:切回 ws3 时回到默认,不带入 ws2 的搜索词与模式,也不写进 ws3 的快照。
test('同一窗口 ws3 → ws2(搜索 ws2word、模式改编辑)→ 切回 ws3:搜索框空、模式源码,ws3 快照不含 ws2 的搜索词', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ui682-ud-');
  const ws2 = tempDir('ui682-ws2-');
  const ws3 = tempDir('ui682-ws3-');
  writeFileSync(path.join(ws2, 'w2.md'), '# ws2\n');
  writeFileSync(path.join(ws3, 'w3.md'), '# ws3\n');
  seedExplorerJson(ud, { root: ws3, recentRoots: [ws3, ws2] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['w3.md']);
  await expect(editorTab(win, 'w3.md')).toBeVisible({ timeout: 10_000 });

  const switchTo = async (dir: string): Promise<void> => {
    await win.keyboard.press('ControlOrMeta+Shift+E');
    await explorerMoreActionsButton(win).click();
    await win.getByRole('menuitem', { name: path.basename(dir), exact: false }).click();
  };
  const query = win.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });

  await switchTo(ws2);
  await expect(explorerSidebar(win)).toContainText('w2.md', { timeout: 10_000 });
  await openWorkspaceFile(win, ['w2.md']);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  await expect(editorModeButton(win, EDITOR_MODE_EDIT)).toHaveAttribute('aria-checked', 'true');
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(query).toBeFocused({ timeout: 10_000 });
  await query.fill('ws2word');
  await query.press('Enter');

  await switchTo(ws3);
  await expect(explorerSidebar(win)).toContainText('w3.md', { timeout: 10_000 });
  await expect(editorTab(win, 'w3.md')).toBeVisible({ timeout: 10_000 });
  await expect(editorModeButton(win, EDITOR_MODE_SOURCE)).toHaveAttribute('aria-checked', 'true');
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(query).toBeFocused({ timeout: 10_000 });
  await expect(query).toHaveValue('');

  await switchTo(ws2);
  await expect(explorerSidebar(win)).toContainText('w2.md', { timeout: 10_000 });
  await expect
    .poll(() => {
      const s = readDisk(ud)?.workspaceSnapshots?.find((x) => x.workspace.root.endsWith(path.basename(ws3)));
      return s === undefined ? null : JSON.stringify(s);
    }, { timeout: 10_000 })
    .toMatch(/w3\.md/);
  const ws3Snap = JSON.stringify(readDisk(ud)?.workspaceSnapshots?.find((x) => x.workspace.root.endsWith(path.basename(ws3))));
  expect(ws3Snap).not.toContain('ws2word');
  expect(ws3Snap).not.toContain('"mode"');
});

// VSCode workspace storage 只记属于该文件夹的编辑器:同一窗口切走时保留的未保存 tab(别的文件夹的文件)不能记进当前文件夹的
// 快照。此前 ws1 的 file-1.ts 随 ws3 的快照进了「在新窗口打开 ws3」的窗口(标题「file-1.ts · ws3」,同一文件两个窗口同时打开)。
test('复现 c:ws1 的未保存 tab 带到 ws3 → 切回 ws1 保存 → 新窗口打开 ws3,只恢复 ws3 自己的 tab', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ui98b-ud-');
  const ws1 = tempDir('ui98b-ws1-');
  const ws3 = tempDir('ui98b-ws3-');
  writeFileSync(path.join(ws1, 'file-1.ts'), 'export const one = 1;\n');
  writeFileSync(path.join(ws3, 'b3.ts'), 'export const b3 = 3;\n');
  seedExplorerJson(ud, { root: ws1, recentRoots: [ws1, ws3] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['file-1.ts']);
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('// dirty\n');

  const switchTo = async (dir: string): Promise<void> => {
    await explorerMoreActionsButton(win).click();
    await win.getByRole('menuitem', { name: path.basename(dir), exact: false }).click();
  };

  await switchTo(ws3);
  await expect(explorerSidebar(win)).toContainText('b3.ts', { timeout: 10_000 });
  await expect(editorTab(win, 'file-1.ts')).toBeVisible(); // 未保存的 tab 按设计保留
  await openWorkspaceFile(win, ['b3.ts']);

  await switchTo(ws1);
  await expect(explorerSidebar(win)).not.toContainText('b3.ts', { timeout: 10_000 });
  await editorTab(win, 'file-1.ts').click();
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+S');
  await expect.poll(() => readFileSync(path.join(ws1, 'file-1.ts'), 'utf8'), { timeout: 10_000 }).toContain('// dirty');

  // 盘上 ws3 的快照只有 ws3 自己的文件
  await expect
    .poll(() => {
      const s = readDisk(ud)?.workspaceSnapshots?.find((x) => x.workspace.root.endsWith(path.basename(ws3)));
      return s?.editor?.openFilePaths.map((p) => path.basename(p));
    }, { timeout: 10_000 })
    .toEqual(['b3.ts']);

  const other = await openFolderInNewWindow(app, ws3);
  await expect(editorTab(other, 'b3.ts')).toBeVisible({ timeout: 15_000 });
  await expect(editorTab(other, 'file-1.ts')).toHaveCount(0);
  expect(await other.title()).not.toContain('file-1.ts');
});

// 同一文件夹换写法打开(软链 → 真实路径;默认 TMPDIR 下根本身还是 /var 别名):快照按旧写法存的路径改写为新写法。
// 此前恢复出的 tab 全是 link/...,双击资源管理器里的 a.txt 又开第二个 tab,展开 / 选中对不上。
test('第 228 轮:以软链打开文件夹、开文件后切到真实路径 → tab 按真实路径恢复,双击同一文件不出第二个 tab,展开 / 选中恢复', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ui747-ud-');
  const base = tempDir('ui747-alias-');
  const real = path.join(base, 'real-ws');
  const link = path.join(base, 'link-ws');
  mkdirSync(path.join(real, 'sub'), { recursive: true });
  writeFileSync(path.join(real, 'a.txt'), 'a\n');
  writeFileSync(path.join(real, 'sub', 'b.txt'), 'b\n');
  symlinkSync(real, link);
  seedExplorerJson(ud, { root: link, recentRoots: [link, real] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['sub', 'b.txt']);
  await openWorkspaceFile(win, ['a.txt']);
  const tabs = (name: string) =>
    win.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').filter({ hasText: name });

  await explorerMoreActionsButton(win).click();
  await win.getByRole('menuitem', { name: 'real-ws', exact: false }).click();
  await expect
    .poll(() => {
      const w = readDisk(ud)?.windows[0];
      return [w?.workspace.root, ...(w?.editor?.openFilePaths ?? [])];
    }, { timeout: 10_000 })
    .toEqual([real, path.join(real, 'sub', 'b.txt'), path.join(real, 'a.txt')]);
  await expect(tabs('a.txt')).toHaveCount(1);
  await expect(tabs('b.txt')).toHaveCount(1);
  // 展开恢复、活动文件在树里选中
  await expect(explorerRow(win, 'b.txt')).toBeVisible({ timeout: 10_000 });
  await expect(explorerRow(win, 'a.txt')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });

  await openTreeItem(win, /^a\.txt$/);
  await openTreeItem(win, /^b\.txt$/);
  await expect(tabs('b.txt')).toHaveAttribute('aria-selected', 'true');
  await expect(tabs('a.txt')).toHaveCount(1);
  await expect(tabs('b.txt')).toHaveCount(1);
});

// 切换时未保存的 tab 按设计保留,但范围按字面判断:旧写法(link-ws/a.txt)的未保存 tab 被当作根外保留,快照又按新写法恢复出
// real-ws/a.txt → 同一文件两个 tab。修复后旧写法的 tab 改写为新写法(未保存内容随 tab 走),保存写入同一文件。
test('第 229 轮:以软链打开、a.txt 未保存 → 打开最近切到真实路径 → a.txt 只有一个 tab、未保存内容保留,保存写入该文件', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ui750-ud-');
  const base = tempDir('ui750-alias-');
  const real = path.join(base, 'real-ws');
  const link = path.join(base, 'link-ws');
  mkdirSync(real, { recursive: true });
  writeFileSync(path.join(real, 'a.txt'), 'a\n');
  writeFileSync(path.join(real, 'c.txt'), 'c\n');
  symlinkSync(real, link);
  seedExplorerJson(ud, { root: link, recentRoots: [link, real] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['c.txt']);
  await openWorkspaceFile(win, ['a.txt']);
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('dirty-ui750\n');
  const tabs = (name: string) =>
    win.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').filter({ hasText: name });

  await explorerMoreActionsButton(win).click();
  await win.getByRole('menuitem', { name: 'real-ws', exact: false }).click();
  await expect
    .poll(() => {
      const w = readDisk(ud)?.windows[0];
      return [w?.workspace.root, ...(w?.editor?.openFilePaths ?? []).sort()];
    }, { timeout: 10_000 })
    .toEqual([real, path.join(real, 'a.txt'), path.join(real, 'c.txt')]);
  await expect(tabs('c.txt')).toHaveCount(1);
  await expect(tabs('a.txt')).toHaveCount(1);

  await tabs('a.txt').click();
  await expect(win.locator('.cm-content').first()).toContainText('dirty-ui750');
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+S');
  await expect.poll(() => readFileSync(path.join(real, 'a.txt'), 'utf8'), { timeout: 10_000 }).toContain('dirty-ui750');
  await expect(tabs('a.txt')).toHaveCount(1);
});

// 多组时快照重建组对象漏掉 previewPath:切走再切回,第二组的预览 tab 变成常驻。
// 第 230 轮:切走时两组都变空、多余的组面板被收掉,切回时没有面板的组曾被并入活动组(两组合成一组)→ 补建该组面板。
test('第 229 / 230 轮:两个编辑器组、第二组预览 c.ts → 切到别的文件夹再切回 → 两组恢复,c.ts 仍在第二组且是预览', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ui750-ud-');
  const ws2 = tempDir('ui750-ws2-');
  const ws3 = tempDir('ui750-ws3-');
  writeFileSync(path.join(ws2, 'a.ts'), '// a\n');
  writeFileSync(path.join(ws2, 'c.ts'), '// c\n');
  writeFileSync(path.join(ws3, 'only-in-ws3.txt'), '3\n');
  seedExplorerJson(ud, { root: ws2, recentRoots: [ws2, ws3] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await openWorkspaceFile(win, ['a.ts']);
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.splitEditor'));
  const tablists = win.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tablists).toHaveCount(2, { timeout: 10_000 });
  await explorerRow(win, 'c.ts').click(); // 单击 = 预览,打开在活动组(第二组)
  const cTab = tablists.nth(1).getByRole('tab').filter({ hasText: 'c.ts' });
  const isPreview = () => cTab.evaluate((el) => el.querySelector('[data-preview="true"]') !== null);
  await expect(cTab).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(isPreview).toBe(true);

  const switchTo = async (dir: string): Promise<void> => {
    await explorerMoreActionsButton(win).click();
    await win.getByRole('menuitem', { name: path.basename(dir), exact: false }).click();
  };
  await switchTo(ws3);
  await expect(explorerSidebar(win)).toContainText('only-in-ws3.txt', { timeout: 10_000 });
  await expect(cTab).toHaveCount(0);
  // 两组都变空:多余的组面板被收掉(等关闭动画结束、dock 组真正移除)
  await expect(tablists).toHaveCount(0);
  await expect(win.locator('.dv-groupview')).toHaveCount(1, { timeout: 10_000 });
  await switchTo(ws2);
  await expect(explorerSidebar(win)).not.toContainText('only-in-ws3.txt', { timeout: 10_000 });
  await expect(tablists).toHaveCount(2, { timeout: 10_000 });
  const names = (i: number) => tablists.nth(i).getByRole('tab').evaluateAll((els) => els.map((el) => /\b[ac]\.ts\b/.exec(el.textContent ?? '')?.[0]));
  await expect.poll(() => names(0)).toEqual(['a.ts']);
  await expect.poll(() => names(1)).toEqual(['a.ts', 'c.ts']);
  await expect(cTab).toHaveCount(1);
  await expect.poll(isPreview).toBe(true);
});

// 第 343 轮 B 组:单组恢复只往后补、已打开的不挪 → 切走时保留的未保存 b.txt 切回后排到最前([b,c,a]),之后快照沿用错误顺序。
test('第 343 轮:[c,b,a] 仅 b 未保存 → ⌃R 切走再切回 / 关闭文件夹再从最近打开重开 → 顺序仍是 [c,b,a]', async () => {
  test.setTimeout(150_000);
  const ud = tempDir('ui1109-ud-');
  const wsX = tempDir('ui1109-wsX-');
  const wsY = tempDir('ui1109-wsY-');
  for (const n of ['a', 'b', 'c']) writeFileSync(path.join(wsX, `${n}.txt`), `${n}\n`);
  writeFileSync(path.join(wsY, 'only-in-y.txt'), 'y\n');
  seedExplorerJson(ud, { root: wsX, recentRoots: [wsX, wsY] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  for (const n of ['c', 'b', 'a']) await openWorkspaceFile(win, [`${n}.txt`]);
  const tabs = win.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  const order = () => tabs.evaluateAll((els) => els.map((el) => /\b[abc]\.txt\b/.exec(el.textContent ?? '')?.[0] ?? null));
  await expect.poll(order, { timeout: 10_000 }).toEqual(['c.txt', 'b.txt', 'a.txt']);
  await tabs.filter({ hasText: 'b.txt' }).click();
  await win.locator('.cm-content').first().click();
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('dirty-ui1109\n');

  const openRecent = async (dir: string, marker: string): Promise<void> => {
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.openRecent'));
    const input = win.getByRole('combobox');
    await expect(input).toBeVisible({ timeout: 5_000 });
    await input.fill(path.basename(dir));
    await expect(win.getByRole('option')).toHaveCount(1, { timeout: 5_000 });
    await win.keyboard.press('Enter');
    await expect(explorerSidebar(win)).toContainText(marker, { timeout: 10_000 });
  };

  await openRecent(wsY, 'only-in-y.txt');
  await expect.poll(order, { timeout: 10_000 }).toEqual(['b.txt']); // 未保存的 tab 按设计保留
  await openRecent(wsX, 'c.txt');
  await expect.poll(order, { timeout: 10_000 }).toEqual(['c.txt', 'b.txt', 'a.txt']);
  await expect(win.locator('.cm-content').first()).toBeVisible();

  // 关闭文件夹 → 从最近打开重开
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.closeFolder'))).toBe(true);
  await expect.poll(order, { timeout: 10_000 }).toEqual(['b.txt']);
  await openRecent(wsX, 'c.txt');
  await expect.poll(order, { timeout: 10_000 }).toEqual(['c.txt', 'b.txt', 'a.txt']);
  // 未保存内容保留,快照也按此顺序写回
  await tabs.filter({ hasText: 'b.txt' }).click();
  await expect(win.locator('.cm-content').first()).toContainText('dirty-ui1109');
  await expect
    .poll(() => readDisk(ud)?.windows[0]?.editor?.openFilePaths.map((p) => path.basename(p)), { timeout: 10_000 })
    .toEqual(['c.txt', 'b.txt', 'a.txt']);
});
