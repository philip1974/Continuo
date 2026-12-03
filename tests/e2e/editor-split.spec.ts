// 编辑器拆分(多编辑器组,对齐 VSCode editor groups):⌘\ 拆分后两组显示同一文件、一处编辑另一处同步、⌘1 / ⌘2 切组、
// Explorer 打开文件落到活动组、关掉组内最后一个文件关闭该组、重启恢复两组。BDD: src/__tests__/editor-groups/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { EDITOR_MODE_EDIT, EDITOR_MODE_SOURCE, EDITOR_TABS, editorModeButton } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const groups = (win: Page): Locator => win.locator('[data-editor-panel-root]');
const group = (win: Page, i: number): Locator => groups(win).nth(i);
const tabTitles = (g: Locator): Promise<string[]> =>
  g
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('title') ?? '').replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop() ?? ''));

/** 焦点所在的编辑器组(按 DOM 顺序的下标;不在任何组里 → -1)。 */
const focusedGroupIndex = (win: Page): Promise<number> =>
  win.evaluate(() => {
    const roots = [...document.querySelectorAll('[data-editor-panel-root]')];
    const root = document.activeElement?.closest('[data-editor-panel-root]');
    return root ? roots.indexOf(root) : -1;
  });

async function launch(ud: string): Promise<Page> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return win;
}

/** 临时 user-data-dir + 工作区(a.ts / b.ts);app 关闭后在 afterEach 里删除。返回 user-data-dir。 */
function workspace(): string {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui48s-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui48s-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(ws, 'b.ts'), 'export const b = 2;\n');
  writeFileSync(path.join(ws, 'README.md'), '# Title\n\nbody\n');
  writeFileSync(path.join(ws, 'eol.ts'), 'ab\ncd\n');
  seedExplorerJson(ud, { root: ws });
  return ud;
}

async function openAndSplit(win: Page): Promise<void> {
  await openTreeItem(win, /^a\.ts$/);
  const cm = group(win, 0).locator('.cm-content');
  await expect(cm).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm.click();
  await expect(cm).toBeFocused();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
}

test('⌘\\ 拆分:两组显示同一文件,一处编辑另一处同步;⌘1 / ⌘2 切组;Explorer 打开落到活动组;关空组', async () => {
  test.setTimeout(90_000);
  const win = await launch(workspace());
  await openAndSplit(win);
  // 两组都显示 a.ts,新组(右侧)获焦
  for (const i of [0, 1]) {
    expect(await tabTitles(group(win, i))).toEqual(['a.ts']);
    await expect(group(win, i).locator('.cm-content')).toContainText('export const a = 1;');
  }
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);

  // 在右组输入 → 左组实时同步(共享文档,两边都显示未保存)
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('// typed in group 2');
  await expect(group(win, 0).locator('.cm-content')).toContainText('// typed in group 2');

  // ⌘1 / ⌘2 切组
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await win.keyboard.type('/* g1 */');
  await expect(group(win, 1).locator('.cm-content')).toContainText('/* g1 */');
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);

  // Explorer 打开 b.ts → 落到活动组(右组),左组不变
  await openTreeItem(win, /^b\.ts$/);
  await expect.poll(() => tabTitles(group(win, 1))).toEqual(['a.ts', 'b.ts']);
  expect(await tabTitles(group(win, 0))).toEqual(['a.ts']);

  // 关掉右组的两个文件:a.ts 仍在左组打开(脏也不弹确认),b.ts 干净 → 右组随最后一个文件关闭
  await win.keyboard.press('ControlOrMeta+w');
  await expect.poll(() => tabTitles(group(win, 1))).toEqual(['a.ts']);
  await win.keyboard.press('ControlOrMeta+w');
  await expect(win.getByRole('dialog')).toHaveCount(0);
  await expect(groups(win)).toHaveCount(1, { timeout: 10_000 });
  expect(await tabTitles(group(win, 0))).toEqual(['a.ts']);
  await expect(group(win, 0).locator('.cm-content')).toContainText('// typed in group 2');
});

// 第一百九十三轮 B 组 #1:两组看同一文件,组 2 有选区;组 1 更改行尾序列后切回组 2,状态栏「已选择 N」按新行尾重算(CRLF 换行算 2;
// VSCode 激活编辑器即 updateStatusBar)。此前组 2 只差行尾、不派发事务,仍显示旧数。BDD: src/__tests__/statusbar-editor-selection/
test('两组同一文件:组 1 改 CRLF 后回到组 2,「已选择 N」按 CRLF 计', async () => {
  test.setTimeout(60_000);
  const win = await launch(workspace());
  const footer = win.locator('footer');
  const selection = footer.locator('[data-statusbar-selection]');
  const selected = (n: number) => new RegExp(`(\\(${n} selected\\)|已选择${n}|\\(${n} 선택됨\\))`);
  await openTreeItem(win, /^eol\.ts$/);
  const cm = group(win, 0).locator('.cm-content');
  await expect(cm).toContainText('cd', { timeout: 10_000 });
  await cm.click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+a');
  await expect(selection).toHaveText(selected(6));
  // 组 1 改成 CRLF
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await footer.locator('[data-statusbar-eol]').click();
  await win.locator('.wm-modal-content [data-encoding-pick="CRLF"]').click();
  await expect(footer.locator('[data-statusbar-eol]')).toHaveText('CRLF');
  // 回到组 2:选区仍是全文,换行按 CRLF 计 → 8
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await expect(selection).toHaveText(selected(8));
});

// 第八十九轮审计 B 组 #2:同一文件两组,撤销 / 重做按组独立 —— 另一组同步来的修改不进本组撤销栈,本组 ⌘Z 只撤本组的输入,
// 不会把另一组刚撤掉的修改加回来(VSCode 两组共享 text model 的撤销栈;Continuo 每组独立,但撤销 ≠ 别组的重做)。
test('两组编辑同一文件:左组 ⌘Z 撤左组的 A、右组 ⌘Z 撤右组的 B,右组再 ⌘Z 不把 A 加回来;⌘⇧Z 各自重做', async () => {
  test.setTimeout(90_000);
  const win = await launch(workspace());
  await openAndSplit(win);
  const base = 'export const a = 1;\n';
  const docOf = (i: number) =>
    group(win, i)
      .locator('.cm-content')
      .evaluate((el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());
  const both = async (text: string) => {
    await expect.poll(() => docOf(0)).toBe(text);
    await expect.poll(() => docOf(1)).toBe(text);
  };
  const redo = process.platform === 'win32' ? 'Control+y' : 'ControlOrMeta+Shift+z';
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.type('A');
  await both(`A${base}`);
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.type('B');
  await both(`A${base}B`);

  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await win.keyboard.press('ControlOrMeta+z');
  await both(`${base}B`);
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+z');
  await both(base);
  // 右组没有更早的本组输入:再撤什么也不变(修复前这里会把左组撤掉的 A / B 交替加回来)
  await win.keyboard.press('ControlOrMeta+z');
  await win.waitForTimeout(300);
  await both(base);
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await win.keyboard.press(redo);
  await both(`A${base}`);
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press(redo);
  await both(`A${base}B`);
});

// 第九十轮审计 A #1:同一文件两组,外部改盘自动重载 / 还原文件后两组各 ⌘Z —— 此前重载进了两组的撤销栈,一组撤掉后另一组再撤
// 把原文插入第二遍(`alpha` → `alphalpha`、还原后 `XXalpha`;Markdown 源码模式同样)。现只进活动组的撤销栈,另一组清空撤销历史。
for (const file of ['a.ts', 'README.md'] as const) {
  test(`两组打开 ${file}:外部重载 / 还原后两组各 ⌘Z 不重复插入,活动组 ⌘Z 找回重载前的内容`, async () => {
    test.setTimeout(90_000);
    const ud = workspace();
    const ws = (JSON.parse(readFileSync(path.join(ud, 'explorer.json'), 'utf8')) as { workspace: { root: string } }).workspace.root;
    const win = await launch(ud);
    await waitForTestHooks(win);
    await openTreeItem(win, new RegExp(`^${file.replace('.', '\\.')}$`));
    if (file === 'README.md') await editorModeButton(win, EDITOR_MODE_SOURCE).click();
    const cm0 = group(win, 0).locator('.cm-content');
    await expect(cm0).toBeVisible({ timeout: 10_000 });
    await cm0.click();
    await win.keyboard.press('ControlOrMeta+Backslash');
    await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
    await expect(group(win, 1).locator('.cm-content')).toBeVisible({ timeout: 10_000 });
    const docOf = (i: number) =>
      group(win, i)
        .locator('.cm-content')
        .evaluate((el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());
    const both = async (text: string) => {
      await expect.poll(() => docOf(0), { timeout: 10_000 }).toBe(text);
      await expect.poll(() => docOf(1), { timeout: 10_000 }).toBe(text);
    };
    const original = await docOf(0);
    const undoIn = async (i: number) => {
      await win.keyboard.press(`ControlOrMeta+${i + 1}`);
      await expect.poll(() => focusedGroupIndex(win)).toBe(i);
      await win.keyboard.press('ControlOrMeta+z');
      await win.waitForTimeout(300);
    };

    // 外部改盘(干净文件自动重载):活动组(右)撤回原文,左组撤什么也不变
    writeFileSync(path.join(ws, file), 'alpha\n');
    await both('alpha\n');
    await undoIn(1);
    await both(original);
    await undoIn(0);
    await both(original);
    await undoIn(1);
    await both(original);

    // 还原:左组开头键入 XX,还原(左组发起)→ 磁盘内容;右组 ⌘Z 不再插回 XX,左组 ⌘Z 找回 XX
    await win.keyboard.press('ControlOrMeta+1');
    await expect.poll(() => focusedGroupIndex(win)).toBe(0);
    await win.keyboard.press('ControlOrMeta+Home');
    await win.keyboard.type('XX');
    await both(`XX${original}`);
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.revert'));
    await both('alpha\n');
    await undoIn(1);
    await both('alpha\n');
    await undoIn(0);
    await both(`XX${original}`);
  });
}

// dock 标题「编辑器 N」按组位置编号(同 ⌘1/2/3),不按组 id:关掉中间组再拆分时新组复用 id `editor:2`、位置却在第三
test('关掉中间组再拆分 → dock 标题按位置重新编号「编辑器 | 编辑器 2 | 编辑器 3」,⌘2 聚焦「编辑器 2」', async () => {
  test.setTimeout(90_000);
  const win = await launch(workspace());
  await openAndSplit(win);
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(3, { timeout: 10_000 });
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+w');
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(3, { timeout: 10_000 });
  const dockTitles = () =>
    win
      .locator('.dv-tab [role=tab]')
      .evaluateAll((els) =>
        els.map((el) => el.textContent?.match(/(编辑器|Editor|편집기)( \d+)?/)?.[0] ?? '').filter(Boolean),
      );
  // 左→右(DOM 顺序):编辑器 | 编辑器 2 | 编辑器 3(数字后缀与 locale 无关)
  await expect
    .poll(async () => (await dockTitles()).map((t) => t.match(/ (\d+)$/)?.[1] ?? '1'))
    .toEqual(['1', '2', '3']);
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
});

test('重启恢复两个编辑器组(各自的文件与活动组)', async () => {
  test.setTimeout(90_000);
  const ud = workspace();
  const win1 = await launch(ud);
  await openAndSplit(win1);
  await openTreeItem(win1, /^b\.ts$/);
  await expect.poll(() => tabTitles(group(win1, 1))).toEqual(['a.ts', 'b.ts']);
  await closeDiscardingUnsaved(apps.pop()!);

  const win2 = await launch(ud);
  await expect(groups(win2)).toHaveCount(2, { timeout: 15_000 });
  await expect.poll(() => tabTitles(group(win2, 0))).toEqual(['a.ts']);
  await expect.poll(() => tabTitles(group(win2, 1))).toEqual(['a.ts', 'b.ts']);
  await expect(group(win2, 1).locator('.cm-content')).toContainText('export const b = 2;');
  // 活动组 = 右组:标题栏显示它的活动文件
  await expect(win2.locator('header').first()).toContainText('b.ts');
});

test('tab 右键「向下拆分」:新组在下方,显示该文件,新组的编辑器获焦(同 ⌘\\,菜单关闭不把焦点拉回原 tab)', async () => {
  const win = await launch(workspace());
  await openTreeItem(win, /^a\.ts$/);
  await expect(group(win, 0).locator('.cm-content')).toContainText('export const a = 1;', { timeout: 10_000 });
  await group(win, 0).getByRole('tab', { name: /a\.ts/ }).click({ button: 'right' });
  await win.getByRole('menuitem', { name: /^(向下拆分|Split Down|아래쪽으로 분할)$/ }).click();
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
  expect(await tabTitles(group(win, 1))).toEqual(['a.ts']);
  const [top, bottom] = await Promise.all([group(win, 0).boundingBox(), group(win, 1).boundingBox()]);
  expect(bottom!.y).toBeGreaterThan(top!.y + top!.height / 2);
  await expect(group(win, 1).locator('.cm-content')).toBeFocused({ timeout: 5_000 });
  await win.waitForTimeout(300); // 焦点稳定:菜单关闭后的还原不再迟到抢回
  await expect(group(win, 1).locator('.cm-content')).toBeFocused();
  const strip = (i: number): Locator => group(win, i).getByRole('tablist', { name: EDITOR_TABS });
  await expect(strip(0)).toHaveAttribute('data-unfocused', 'true');
  await expect(strip(1)).not.toHaveAttribute('data-unfocused', 'true');
});

// 同一 Markdown 两组都用富文本「编辑」:另一组的编辑增量套进本组(不重挂载),本组光标保持、撤销只撤本组输入;
// 非活动组的活动 tab 为 unfocused 样式。
test('Markdown 两组都编辑:另一组输入后回到本组,光标仍在原处;非活动组 tab 栏 unfocused', async () => {
  test.setTimeout(90_000);
  const win = await launch(workspace());
  await openTreeItem(win, /^README\.md$/);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const pm = (i: number): Locator => group(win, i).locator('.milkdown .ProseMirror');
  await expect(pm(0).locator('h1')).toContainText('Title', { timeout: 10_000 });
  await pm(0).locator('p').first().click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
  await expect(pm(1).locator('h1')).toContainText('Title', { timeout: 10_000 });
  const strip = (i: number): Locator => group(win, i).getByRole('tablist', { name: EDITOR_TABS });
  await expect(strip(0)).toHaveAttribute('data-unfocused', 'true');
  await expect(strip(1)).not.toHaveAttribute('data-unfocused', 'true');

  // 组 1:段落末尾输入 A
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await expect(strip(1)).toHaveAttribute('data-unfocused', 'true');
  await pm(0).locator('p').first().click();
  await win.keyboard.press('End');
  await win.keyboard.type('A');
  await expect(pm(1).locator('p').first()).toHaveText('bodyA', { timeout: 10_000 });
  // 组 2:标题末尾输入 R
  await win.keyboard.press('ControlOrMeta+2');
  await expect.poll(() => focusedGroupIndex(win)).toBe(1);
  await pm(1).locator('h1').click();
  await win.keyboard.press('End');
  await win.keyboard.type('R');
  await expect(pm(0).locator('h1')).toHaveText('TitleR', { timeout: 10_000 });
  // 回组 1 输入 B:落在 A 之后(不是文档开头)
  await win.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedGroupIndex(win)).toBe(0);
  await win.keyboard.type('B');
  await expect(pm(0).locator('p').first()).toHaveText('bodyAB');
  await expect(pm(0).locator('h1')).toHaveText('TitleR');
  // 组 1 的撤销栈保留:撤销只撤本组输入,另一组的 R 不受影响
  await win.keyboard.press('ControlOrMeta+z');
  await expect(pm(0).locator('p').first()).not.toHaveText('bodyAB');
  await expect(pm(0).locator('h1')).toHaveText('TitleR');
});
