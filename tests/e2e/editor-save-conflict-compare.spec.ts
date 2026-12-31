// 保存冲突 →「比较」→ 差异 tab(左磁盘 / 右你的版本)→ 接受我的版本 / 使用磁盘版本;Markdown 按源码比较,
// 差异期间磁盘再次变化左侧更新。单元规范见 src/__tests__/editor-save-conflict-compare/。
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  DOCK_POPOUT,
  EDITOR_DONT_SAVE,
  EDITOR_MODE_SOURCE,
  EDITOR_UNSAVED_CHANGES_SELECTOR,
  editorModeButton,
  editorTab,
  openWorkspaceFile,
} from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';
import { QUICK_OPEN_SEARCH } from './helpers/palette';

const COMPARE = /^(比较|Compare|비교)$/;
const ACCEPT = /^(接受我的版本（覆盖磁盘）|Accept My Version \(Overwrite on Disk\)|내 버전 적용\(디스크 덮어쓰기\))$/;
const USE_DISK = /^(使用磁盘版本（放弃我的更改）|Use Disk Version \(Discard My Changes\)|디스크 버전 사용\(내 변경 내용 취소\))$/;

const diffPanel = (window: Page) => window.locator('[data-conflict-diff-panel]');
const diskSide = (window: Page) => diffPanel(window).locator('.cm-merge-a .cm-content');
const mineSide = (window: Page) => diffPanel(window).locator('.cm-merge-b .cm-content');

/** 改脏 → 外部改盘 → ⌘S → 冲突框 →「比较」。 */
async function conflictThenCompare(window: Page, file: string, theirs: string): Promise<void> {
  await writeFile(file, theirs);
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: COMPARE }).click();
  await expect(dialog).toBeHidden();
  await expect(diffPanel(window)).toBeVisible({ timeout: 10_000 });
}

async function dirtyATs(window: Page): Promise<void> {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// mine\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });
}

const THEIRS = 'export const theirs = 1;\n';

test('冲突 → 比较:差异内容正确 → 接受我的版本(覆盖磁盘)', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);

  await expect(diskSide(window)).toContainText('export const theirs = 1;');
  await expect(diskSide(window)).not.toContainText('// mine');
  await expect(mineSide(window)).toContainText('export const a = 1;');
  await expect(mineSide(window)).toContainText('// mine');
  // 差异高亮(逐行 + 行内)
  await expect(diffPanel(window).locator('.cm-changedLine').first()).toBeVisible();
  // dock tab 标题
  await expect(window.getByText(/a\.ts（在磁盘上）↔ a\.ts（你的版本）|a\.ts \(on Disk\) ↔ a\.ts \(Your Version\)|a\.ts\(디스크\) ↔ a\.ts\(내 버전\)/).first()).toBeVisible();

  await diffPanel(window).getByRole('button', { name: ACCEPT }).click();
  await expect(diffPanel(window)).toHaveCount(0, { timeout: 5_000 });
  await expect(async () => {
    const disk = await readFile(file, 'utf8');
    expect(disk).toContain('export const a = 1;');
    expect(disk).toContain('// mine');
  }).toPass({ timeout: 5_000 });
  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('// mine');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);
});

// 第 207 轮 B 组:两侧是完整文本编辑器(VSCode 差异编辑器):这些键经命令注册表分发,作用于获焦的一侧;只读的左侧不改文档。
test('差异两侧的文本命令:右侧 ⌘F 查找、⌘/ 注释、⌥↓ 移行、⌘D 选词;左侧 ⌘F 可用、⌘/ 不改文档', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);
  const mineLines = diffPanel(window).locator('.cm-merge-b .cm-line');
  await expect(mineLines.nth(0)).toHaveText('export const a = 1;');
  await expect(mineLines.nth(1)).toHaveText('// mine');

  // 右侧(你的版本)
  await mineLines.nth(0).click();
  await window.keyboard.press('ControlOrMeta+f');
  await expect(diffPanel(window).locator('.cm-merge-b .cm-search')).toBeVisible();
  await expect(diffPanel(window).locator('.cm-merge-a .cm-search')).toHaveCount(0);
  await window.keyboard.press('Escape');
  await expect(diffPanel(window).locator('.cm-merge-b .cm-search')).toHaveCount(0);
  await mineLines.nth(0).click();
  await window.keyboard.press('ControlOrMeta+/');
  await expect(mineLines.nth(0)).toHaveText('// export const a = 1;');
  await window.keyboard.press('Alt+ArrowDown');
  await expect(mineLines.nth(0)).toHaveText('// mine');
  await expect(mineLines.nth(1)).toHaveText('// export const a = 1;');
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('End');
  await window.keyboard.press('ControlOrMeta+d');
  await window.keyboard.type('yours');
  await expect(mineLines.nth(0)).toHaveText('// yours');

  // 左侧(磁盘版本,只读)
  const diskLines = diffPanel(window).locator('.cm-merge-a .cm-line');
  await diskLines.nth(0).click();
  await window.keyboard.press('ControlOrMeta+f');
  await expect(diffPanel(window).locator('.cm-merge-a .cm-search')).toBeVisible();
  await window.keyboard.press('Escape');
  await diskLines.nth(0).click();
  await window.keyboard.press('ControlOrMeta+/');
  await window.keyboard.press('Alt+ArrowDown');
  await expect(diskLines.nth(0)).toHaveText('export const theirs = 1;');
  await expect(diskLines).toHaveCount(2);
  // 左侧的按键也不作用于右侧
  await expect(mineLines.nth(0)).toHaveText('// yours');

  // 第二百六十轮 B 组:「替换」(⌥⌘F / Ctrl+H)只读左侧不执行、不打开查找面板(VSCode StartFindReplaceAction 只读时返回 false);
  // 右侧照常打开(空选区聚焦查找框,再按进替换框:VSCode StartFindReplaceAction)
  const replaceKey = process.platform === 'darwin' ? 'Meta+Alt+f' : 'Control+h';
  await diskLines.nth(0).click();
  await window.keyboard.press(replaceKey);
  await expect(diffPanel(window).locator('.cm-merge-a .cm-search')).toHaveCount(0);
  await mineLines.nth(0).click();
  await window.keyboard.press(replaceKey);
  await expect(diffPanel(window).locator('.cm-merge-b .cm-search [name="search"]')).toBeFocused();
  await window.keyboard.press(replaceKey);
  await expect(diffPanel(window).locator('.cm-merge-b .cm-search input[name="replace"]')).toBeFocused();
  await expect(diffPanel(window).locator('.cm-merge-a .cm-search')).toHaveCount(0);
});

// 第 208 轮 A1:⌃G 转到行与文本命令同一规则,作用于打开前获焦的一侧(VSCode 差异编辑器同),左侧只读也可跳转。
test('差异两侧 ⌃G 转到行:右侧 3 回车 → 右侧光标到第 3 行、选择器关闭、焦点回右侧;左侧(只读)同样可跳转', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, 'export const t1 = 1;\nexport const t2 = 2;\nexport const t3 = 3;\n');
  const quickOpen = window.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  const mineLines = diffPanel(window).locator('.cm-merge-b .cm-line');
  await expect(mineLines).toHaveCount(3);

  await mineLines.nth(0).click();
  await window.keyboard.press('Control+g');
  await expect(quickOpen).toHaveValue(':');
  await window.keyboard.type('3');
  await window.keyboard.press('Enter');
  await expect(quickOpen).toBeHidden();
  await expect(mineSide(window)).toBeFocused();
  // 焦点立即还原,跳转在异步加载后完成:光标到第 3 行后再输入
  await expect(mineLines.nth(2)).toHaveClass(/cm-activeLine/);
  await window.keyboard.type('Z');
  await expect(mineLines.nth(2)).toHaveText('Z');

  await diffPanel(window).locator('.cm-merge-a .cm-line').nth(0).click();
  await window.keyboard.press('Control+g');
  await window.keyboard.type('3');
  await window.keyboard.press('Enter');
  await expect(quickOpen).toBeHidden();
  await expect(diffPanel(window).locator('.cm-merge-a .cm-activeLine')).toHaveText('export const t3 = 3;');
  await expect(diskSide(window)).toBeFocused();
});

// 第 285 轮 A1:差异 tab 被同 dock 组的终端挡住(焦点在终端)→ 转到行仍作用于「你的版本」,Enter 先露出差异 tab(VSCode 焦点在终端时
// 转到行作用于差异编辑器修改侧;同被终端挡住的普通编辑器,第 269 轮);此前提示「请先打开文本编辑器」
test('终端挡住差异 tab:转到行输入 2 回车 → 露出差异 tab,你的版本光标落到第 2 行', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, 'export const t1 = 1;\nexport const t2 = 2;\nexport const t3 = 3;\n');
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.locator('[role=tab][data-panel-id^="terminal-"]').first()).toBeVisible({ timeout: 15_000 });
  await expect(diffPanel(window)).toHaveCount(0); // 终端与差异 tab 同 dock 组,差异 tab 被挡住
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.gotoLine'))).toBe(true);
  const quickOpen = window.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(quickOpen).toHaveValue(':');
  await window.keyboard.type('2');
  await expect(window.getByRole('option')).toContainText('2');
  await window.keyboard.press('Enter');
  await expect(quickOpen).toBeHidden();
  await expect(diffPanel(window)).toBeVisible();
  await expect(diffPanel(window).locator('.cm-merge-b .cm-activeLine')).toHaveText('// mine');
  await expect(mineSide(window)).toBeFocused();
});

// 第 284 轮 B 组:差异 tab 活动时状态栏照常显示「你的版本」的光标位置(VSCode getCodeEditor 对差异编辑器取修改侧),点击 = 转到行
// 作用于右侧;标题栏的悬停提示 / macOS 代理图标是它比较的文件(此前状态栏没有位置项,标题栏清掉代理图标与路径菜单)
test('差异 tab:状态栏显示你的版本的「行 X，列 Y」并随光标变化,点击转到行作用于右侧;标题代理文件为 a.ts', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, 'export const t1 = 1;\nexport const t2 = 2;\nexport const t3 = 3;\n');
  const mineLines = diffPanel(window).locator('.cm-merge-b .cm-line');
  const position = window.locator('footer [data-statusbar-selection]');
  await mineLines.nth(1).click();
  await window.keyboard.press('End');
  await expect(position).toHaveText(/^(行 2，列 8|Ln 2, Col 8|줄 2, 열 8)$/);
  await window.keyboard.press('ArrowUp');
  await window.keyboard.press('Home');
  await expect(position).toHaveText(/^(行 1，列 1|Ln 1, Col 1|줄 1, 열 1)$/);
  // 左侧(磁盘版本)获焦移动光标:位置项仍是右侧的(VSCode 同)
  await diffPanel(window).locator('.cm-merge-a .cm-line').nth(2).click();
  await expect(position).toHaveText(/^(行 1，列 1|Ln 1, Col 1|줄 1, 열 1)$/);
  // 点击 → 转到行,作用于右侧
  await position.click();
  const quickOpen = window.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(quickOpen).toHaveValue(':');
  await window.keyboard.type('2');
  await window.keyboard.press('Enter');
  await expect(quickOpen).toBeHidden();
  await expect(position).toHaveText(/^(行 2，列 1|Ln 2, Col 1|줄 2, 열 1)$/);
  await expect(mineSide(window)).toBeFocused();
  // 编码 / 行尾 / 缩进项仍不显示
  await expect(window.locator('footer')).not.toContainText('UTF-8');

  await expect(window.locator('[data-title-text]')).toHaveAttribute('title', /\/src\/a\.ts$/);
  if (process.platform === 'darwin') {
    const represented = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getRepresentedFilename());
    await expect.poll(represented, { timeout: 10_000 }).toMatch(/\/src\/a\.ts$/);
  }
});

test('冲突 → 比较 → 使用磁盘版本(放弃我的更改)', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);
  await expect(diskSide(window)).toContainText('export const theirs = 1;');

  await diffPanel(window).getByRole('button', { name: USE_DISK }).click();
  await expect(diffPanel(window)).toHaveCount(0, { timeout: 5_000 });
  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('export const theirs = 1;', { timeout: 5_000 });
  await expect(cm).not.toContainText('// mine');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(THEIRS);
});

// 第 262 轮 B 组:「你的版本」一侧与编辑器组之间同步走组间同一机制(原始修改、不进对方撤销栈)。BDD:
// src/__tests__/editor-save-conflict-compare/conflict-diff-group-sync.spec.tsx
// evaluate 的回调在页面里运行,不能引用这里的函数:每处内联取视图
type CmView = { state: { doc: { toString(): string }; selection: { main: { head: number } } }; dispatch(spec: unknown): void };
type CmEl = { cmTile: { root: { view: CmView } } };
const docOf = (cm: ReturnType<typeof mineSide>): Promise<string> =>
  cm.evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.doc.toString());
const group1 = (window: Page) => window.locator('[data-editor-panel-root]').first().locator('.cm-content');

/** a.ts ⌘\ 拆两组,组 2 输入使脏,外部改盘,⌘S →「比较」(差异 tab 叠在组 2 上,组 1 可见)。 */
async function splitDirtyCompare(window: Page, workspaceRoot: string): Promise<void> {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2, { timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// mine\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible({ timeout: 5_000 });
  await conflictThenCompare(window, path.join(workspaceRoot, 'src/a.ts'), THEIRS);
  await expect(group1(window)).toBeVisible();
  await expect.poll(() => docOf(mineSide(window))).toBe('export const a = 1;\n// mine\n');
}

test('冲突比较「你的版本」不撤别组输入:组 1 输入 Y 撤掉后差异右侧 ⌘Z 不加回、组 1 重做不出现 YY;差异右侧 ⌘Z 不撤组 1 的 Q', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(60_000);
  await splitDirtyCompare(window, workspaceRoot);
  const g1 = group1(window);
  const base = 'export const a = 1;\n// mine\n';
  await g1.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.type('Y');
  await expect.poll(() => docOf(mineSide(window))).toBe(`Y${base}`);
  await window.waitForTimeout(800);
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(g1)).toBe(base);
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+z');
  await window.waitForTimeout(300);
  expect(await docOf(mineSide(window))).toBe(base); // 修复前 `Y` 回来
  await g1.click();
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => docOf(g1)).toBe(`Y${base}`); // 修复前 `YY…`
  expect(await docOf(mineSide(window))).toBe(`Y${base}`);

  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.type('Q');
  await expect.poll(() => docOf(mineSide(window))).toBe(`QY${base}`);
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+z');
  await window.waitForTimeout(300);
  expect(await docOf(g1)).toBe(`QY${base}`); // 修复前组 1 的 Q 被撤掉
});

// 第 265 轮:此前焦点在差异工具栏 / tab 上时 ⌘Z 落到 store 活动组(组 1),撤掉组 1 的输入并把焦点拽过去。VSCode
// codeEditorService.getActiveCodeEditor 对差异编辑器返回 modified 一侧 → 撤销「你的版本」并聚焦它
const NEXT_DIFF = /^(下一处差异|Next Difference|다음 차이)$/;
const focusedInMine = (window: Page): Promise<boolean> =>
  window.evaluate(() => document.activeElement?.closest('[data-conflict-diff-panel] .cm-merge-b') != null);

test('差异工具栏按钮获焦时 ⌘Z / ⇧⌘Z:撤销 / 重做差异右侧的输入并聚焦右侧,组 1 的输入不动', async ({ window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await splitDirtyCompare(window, workspaceRoot);
  const g1 = group1(window);
  const base = 'export const a = 1;\n// mine\n';
  await g1.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.type('G');
  await expect.poll(() => docOf(mineSide(window))).toBe(`G${base}`);
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('End');
  await window.keyboard.type('M');
  const withM = 'Gexport const a = 1;M\n// mine\n';
  await expect.poll(() => docOf(g1)).toBe(withM);
  const next = diffPanel(window).getByRole('button', { name: NEXT_DIFF });
  await next.focus();
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(mineSide(window))).toBe(`G${base}`); // 修复前撤掉的是组 1 的 G
  expect(await docOf(g1)).toBe(`G${base}`);
  expect(await focusedInMine(window)).toBe(true);
  await next.focus();
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => docOf(mineSide(window))).toBe(withM);
  expect(await focusedInMine(window)).toBe(true);
});

test('唯一的编辑器组被差异 tab 盖住:工具栏按钮获焦时 ⌘Z 撤销差异右侧的输入并聚焦右侧', async ({ window, workspaceRoot }) => {
  await dirtyATs(window);
  await conflictThenCompare(window, path.join(workspaceRoot, 'src/a.ts'), THEIRS);
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('End');
  await window.keyboard.type('M');
  await expect.poll(() => docOf(mineSide(window))).toBe('export const a = 1;M\n// mine\n');
  await diffPanel(window).getByRole('button', { name: NEXT_DIFF }).focus();
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(mineSide(window))).toBe('export const a = 1;\n// mine\n'); // 修复前无操作
  expect(await focusedInMine(window)).toBe(true);
});

// 第 271 轮 A1-A:差异 tab 挡住编辑器组时「回编辑器」落在「你的版本」(VSCode TextDiffEditor.focus() 聚焦 modified),此前落在左侧只读磁盘版本
test('唯一的编辑器组被差异 tab 盖住:⇧⌘E 从树回编辑器、⌘1 → 焦点在差异右侧「你的版本」', async ({ window, workspaceRoot }) => {
  await dirtyATs(window);
  await conflictThenCompare(window, path.join(workspaceRoot, 'src/a.ts'), THEIRS);
  // 打开差异时焦点落到「你的版本」(对话框关闭归还焦点之后):等它落定再按键,负载高时提前按的 ⇧⌘E 会被盖掉
  await expect.poll(() => focusedInMine(window)).toBe(true);
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect.poll(() => focusedInMine(window)).toBe(true);
  await window.locator('text=src').first().click();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+1');
  await expect.poll(() => focusedInMine(window)).toBe(true);
  await expect(diffPanel(window)).toBeVisible();
});

test('组 1 多光标多处输入:差异右侧按原始修改套用,夹在两处之间的光标留在原处', async ({ window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await splitDirtyCompare(window, workspaceRoot);
  // 差异右侧光标放在第 1 行中间(`export |const`)
  await mineSide(window).evaluate((el) => (el as unknown as CmEl).cmTile.root.view.dispatch({ selection: { anchor: 7 } }));
  const g1 = group1(window);
  await g1.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+ArrowDown' : 'Control+Alt+ArrowDown');
  await window.keyboard.type('X');
  await expect.poll(() => docOf(mineSide(window))).toBe('Xexport const a = 1;\nX// mine\n');
  expect(await mineSide(window).evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.selection.main.head)).toBe(8); // 修复前整体替换挤到 0
});

test('Markdown 冲突 → 比较(按源码文本);磁盘再次变化 → 左侧更新', async ({ window, workspaceRoot }) => {
  await waitForTestHooks(window);
  // 拉长自动保存延迟:冲突前不让 Markdown 自动保存抢先写盘
  await window.evaluate(() => {
    globalThis.__continuoTest!.setSettingValue('autoSave.delayMs', 60_000);
  });
  const file = path.join(workspaceRoot, 'README.md');
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('\n**mine**\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });

  await conflictThenCompare(window, file, '# Theirs\n');
  await expect(diskSide(window)).toContainText('# Theirs');
  // 源码文本(Markdown 标记原样),不是渲染后的 Milkdown
  await expect(mineSide(window)).toContainText('# Test Workspace');
  await expect(mineSide(window)).toContainText('**mine**');
  await expect(diffPanel(window).locator('.milkdown')).toHaveCount(0);

  await writeFile(file, '# Theirs again\n');
  await expect(diskSide(window)).toContainText('# Theirs again', { timeout: 10_000 });

  await diffPanel(window).getByRole('button', { name: ACCEPT }).click();
  await expect(diffPanel(window)).toHaveCount(0, { timeout: 5_000 });
  await expect(async () => {
    expect(await readFile(file, 'utf8')).toContain('**mine**');
  }).toPass({ timeout: 5_000 });
});

// 第 129 轮 B 组:差异 tab 里的 ⌘S 作用于差异比较的文档(VSCode 差异编辑器保存修改侧),不保存被挡住的编辑器组的活动文件,
// 冲突提示出现在看得见的地方(toast),不在被挡住的组里弹出过时的确认框。BDD: src/__tests__/editor-save-conflict-compare/ 契约 7
const SAVE_HELP = /请使用上方工具栏中的操作|Use the actions in the toolbar above|위쪽 도구 모음의 작업을/;
const diffDockTab = (window: Page) => window.locator('.dv-tab', { hasText: '↔' }).first();

test('打开 b.ts 改脏后回到差异 tab 输入 → ⌘S:不写 b.ts,a.ts 不覆盖,toast 提示用工具栏解决;接受后写入差异里的输入', async ({
  window,
  workspaceRoot,
}) => {
  await waitForTestHooks(window);
  await window.evaluate(() => {
    globalThis.__continuoTest!.setSettingValue('autoSave.delayMs', 60_000);
  });
  const file = path.join(workspaceRoot, 'src/a.ts');
  const fileB = path.join(workspaceRoot, 'src/b.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);

  // 打开 b.ts 改脏(编辑器组活动 tab = b.ts)
  await window.locator('[role=treeitem]', { hasText: 'b.ts' }).first().dblclick();
  const cmB = window.locator('.cm-content', { hasText: 'export const b' }).first();
  await expect(cmB).toBeVisible({ timeout: 10_000 });
  await cmB.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// b-edit\n');

  await diffDockTab(window).click();
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// diff-edit\n');
  await window.keyboard.press('ControlOrMeta+s');

  await expect(window.locator('.toast').filter({ hasText: SAVE_HELP })).toBeVisible({ timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
  await expect(diffPanel(window)).toBeVisible();
  expect(await readFile(fileB, 'utf8')).toBe('export const b = 2;\n');
  expect(await readFile(file, 'utf8')).toBe(THEIRS);

  await diffPanel(window).getByRole('button', { name: ACCEPT }).click();
  await expect(async () => {
    const disk = await readFile(file, 'utf8');
    expect(disk).toContain('// mine');
    expect(disk).toContain('// diff-edit');
  }).toPass({ timeout: 5_000 });
  expect(await readFile(fileB, 'utf8')).toBe('export const b = 2;\n');
});

test('差异 tab 输入 → ⌘S 有提示;之后点回编辑器 dock tab 不会冒出过时的冲突确认框', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);
  await mineSide(window).click();
  await window.keyboard.type('X');
  await window.keyboard.press('ControlOrMeta+s');
  await expect(window.locator('.toast').filter({ hasText: SAVE_HELP })).toBeVisible({ timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);

  await window.locator('.dv-tab').filter({ hasNotText: '↔' }).first().click();
  await expect(window.locator('.cm-content').first()).toContainText('// mine');
  await window.waitForTimeout(500); // 给过时确认框出现的机会(修复前切回即弹出)
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(THEIRS);
});

// 第 267 轮 B 组:VSCode DiffEditorInput.isDirty 取修改侧 → 差异 tab 与窗口标题显示 ●(此前都没有)
test('差异 tab 的未保存标记:你的版本脏 → 差异 dock tab 与窗口标题有 ●;保存后消失;右侧再输入又出现', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);
  const dot = diffDockTab(window).locator(EDITOR_UNSAVED_CHANGES_SELECTOR);
  await expect(dot).toHaveCount(1);
  await expect.poll(() => window.title()).toContain('●');

  // 外部把磁盘改回:不再冲突,差异 tab 里 ⌘S 写入你的版本 → 干净
  await writeFile(file, 'export const a = 1;\n');
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toContain('// mine');
  await expect(dot).toHaveCount(0);
  await expect.poll(() => window.title()).not.toContain('●');
  await expect(diffPanel(window)).toBeVisible();

  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// again\n');
  await expect(dot).toHaveCount(1);
  await expect.poll(() => window.title()).toContain('●');
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toContain('// again');
  await expect(dot).toHaveCount(0);
  await expect.poll(() => window.title()).not.toContain('●');
});

// 第 267 轮 B 组:VSCode editorService.save —— 另存为的结果是另一个编辑器 → 在本组替换原编辑器(差异编辑器被 c.ts 替换)。
// 此前原文件还开在组 1 时差异 tab 不关、右侧变成还原后的磁盘内容,c.ts 换进被挡住的组 2 看不见
test('两组开着 a.ts、差异 tab 里另存为 c.ts:差异 tab 关闭,组 2 显示 c.ts 并获焦;组 1 仍是 a.ts', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  test.setTimeout(60_000);
  const c = path.join(workspaceRoot, 'c.ts');
  await electronApp.evaluate(({ dialog }, picked) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: picked })) as typeof dialog.showSaveDialog;
  }, c);
  await splitDirtyCompare(window, workspaceRoot);
  await mineSide(window).click();
  await window.keyboard.press('ControlOrMeta+Shift+S');
  await expect.poll(() => readFile(c, 'utf8').catch(() => ''), { timeout: 10_000 }).toContain('// mine');
  await expect(diffPanel(window)).toHaveCount(0, { timeout: 5_000 });
  const groups = window.locator('[data-editor-panel-root]');
  const g2 = groups.nth(1);
  await expect(g2.locator('.cm-content')).toBeVisible();
  await expect(g2.locator('.cm-content')).toContainText('// mine');
  await expect(g2.locator('div.wm-tab-nav-item[aria-selected="true"]')).toHaveText(/^c\.ts/);
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.closest('[data-editor-panel-root]') != null))
    .toBe(true);
  await window.keyboard.type('Z');
  await expect(g2.locator('.cm-content')).toContainText('Z');
  await expect(groups.nth(0).locator('div.wm-tab-nav-item[aria-selected="true"]')).toHaveText(/^a\.ts/);
  await expect(group1(window)).not.toContainText('Z');
});

test('popout 子窗里的差异 tab ⌘S:保存差异比较的文档(磁盘已不再冲突 → 写入你的版本)', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  test.setTimeout(90_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await conflictThenCompare(window, file, THEIRS);
  const popoutBtn = window.getByRole('button', { name: DOCK_POPOUT }).first();
  await expect(popoutBtn).toBeEnabled({ timeout: 10_000 });
  await popoutBtn.click();
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(mineSide(child)).toBeVisible({ timeout: 10_000 });

  // 外部把磁盘改回打开时的内容:不再冲突,⌘S 直接写入你的版本
  await writeFile(file, 'export const a = 1;\n');
  await child.bringToFront();
  await mineSide(child).click();
  await child.keyboard.press('ControlOrMeta+End');
  await child.keyboard.type('// popout-edit\n');
  await child.keyboard.press('ControlOrMeta+s');
  await expect(async () => {
    const disk = await readFile(file, 'utf8');
    expect(disk).toContain('// mine');
    expect(disk).toContain('// popout-edit');
  }).toPass({ timeout: 5_000 });
  expect(await readFile(path.join(workspaceRoot, 'src/b.ts'), 'utf8')).toBe('export const b = 2;\n');
});

// 第 266 轮 B 组:差异 tab 活动时移到新窗口,两侧视图仍按主窗文档取选区 → 子窗里点第 2 行输入落到别处(修前 `Zexport Zconst a = 1;`)
test('差异 tab 移到新窗口后:子窗里点「你的版本」第 2 行末尾输入,落在点击处', async ({ window, electronApp, workspaceRoot }) => {
  test.setTimeout(90_000);
  await dirtyATs(window);
  await conflictThenCompare(window, path.join(workspaceRoot, 'src/a.ts'), THEIRS);
  await window.getByRole('button', { name: DOCK_POPOUT }).first().click();
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(mineSide(child)).toBeVisible({ timeout: 10_000 });
  await child.bringToFront();
  const line2 = mineSide(child).locator('.cm-line').nth(1);
  await expect(line2).toHaveText('// mine');
  const box = (await line2.boundingBox())!;
  await line2.click({ position: { x: box.width - 4, y: box.height / 2 } });
  await child.keyboard.type('ZZ');
  await expect.poll(() => docOf(mineSide(child))).toBe('export const a = 1;\n// mineZZ\n');
});

// 第 266 轮 B 组:右侧此前没有代码编辑器的 Tab 键表 → Tab 把焦点移出编辑器
test('「你的版本」Tab 缩进当前行、⇧Tab 反缩进,焦点留在右侧', async ({ window, workspaceRoot }) => {
  await dirtyATs(window);
  await conflictThenCompare(window, path.join(workspaceRoot, 'src/a.ts'), THEIRS);
  await mineSide(window).locator('.cm-line').first().click();
  await window.keyboard.press('Home');
  await window.keyboard.press('Tab');
  await expect.poll(() => docOf(mineSide(window))).toBe('    export const a = 1;\n// mine\n');
  expect(await focusedInMine(window)).toBe(true);
  await window.keyboard.press('Shift+Tab');
  await expect.poll(() => docOf(mineSide(window))).toBe('export const a = 1;\n// mine\n');
  expect(await focusedInMine(window)).toBe(true);
});

// 第 266 轮 B 组:差异视图此前没有拦下 CodeMirror 内建 drop,且 dockview 不接收差异 tab 上的拖放 → 资源管理器拖来 b.ts 插入其绝对路径、
// Finder 拖来的文件把内容插到文首。VSCode 拖进差异编辑器 = 在其所在编辑器组打开,不改文档。
test('文件拖到「你的版本」:不改文档,在差异 tab 所在编辑器组打开', async ({ window, workspaceRoot }) => {
  test.setTimeout(60_000);
  const a = path.join(workspaceRoot, 'src/a.ts');
  // 行数撑满差异区:放下点落在正文上
  await writeFile(a, Array.from({ length: 60 }, (_, i) => `export const a${i} = ${i};\n`).join(''));
  await dirtyATs(window);
  await conflictThenCompare(window, a, THEIRS);
  const mine = mineSide(window);
  await expect.poll(() => docOf(mine)).toContain('// mine');
  const before = await docOf(mine);
  const at = async () => {
    const body = (await diffPanel(window).locator('[data-conflict-diff-body]').boundingBox())!;
    const m = (await mine.boundingBox())!;
    return { x: 60, y: body.y + body.height / 2 - m.y };
  };
  const activeTab = () =>
    window
      .locator('[data-editor-panel-root]')
      .first()
      .getByRole('tab', { selected: true })
      .getAttribute('title')
      .then((t) => t?.split(/[\\/]/).pop());

  const b = path.join(workspaceRoot, 'src/b.ts');
  await window.locator(`[role=treeitem][title="${b}"]`).dragTo(mine, { targetPosition: await at() });
  await expect.poll(activeTab).toMatch(/^b\.ts/);
  // 编辑器组切到前台(差异 tab 留在 dock 组里);回到差异 tab:你的版本没被插入任何东西
  await expect(diffPanel(window)).toBeHidden();
  await window.locator('.dv-tab', { hasText: '↔' }).first().click();
  await expect(diffPanel(window)).toBeVisible();
  expect(await docOf(mine)).toBe(before);

  // Finder 拖来的文件(构造 DataTransfer,同 os-file-drop e2e)
  const notes = path.join(workspaceRoot, 'README.md');
  await window.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'e2e-finder-drop';
    input.style.display = 'none';
    document.body.append(input);
  });
  await window.locator('#e2e-finder-drop').setInputFiles([notes]);
  const m = (await mine.boundingBox())!;
  const p = await at();
  await window.evaluate(({ x, y }) => {
    const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
    const dt = new DataTransfer();
    for (const f of Array.from(input.files!)) dt.items.add(f);
    input.remove();
    const init = { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true };
    const hit = document.elementFromPoint(x, y)!;
    hit.dispatchEvent(new DragEvent('dragenter', init));
    hit.dispatchEvent(new DragEvent('dragover', init));
    hit.dispatchEvent(new DragEvent('drop', init));
  }, { x: m.x + p.x, y: m.y + p.y });
  await expect.poll(activeTab).toMatch(/^README\.md/);
  await expect(diffPanel(window)).toBeHidden();
  await window.locator('.dv-tab', { hasText: '↔' }).first().click();
  await expect(diffPanel(window)).toBeVisible();
  expect(await docOf(mine)).toBe(before);
  expect(await readFile(a, 'utf8')).toBe(THEIRS);
});

// 第 267 轮 A1:差异 tab 拖到右边缘单独成一个 dock 组(组里没有编辑器组)→ 修前拖进去的文件没有任何反应(dockview 不接收)。
// VSCode 差异编辑器总在某个编辑器组里,拖进去 = 在该组新增 tab:这里在差异 tab 所在 dock 组新建编辑器组打开,不改文档。
for (const source of ['资源管理器', 'Finder'] as const) {
  test(`差异 tab 单独成组:从${source}拖文件放到差异视图上 → 在同一 dock 组打开且可见,文档不变`, async ({ window, workspaceRoot }) => {
    test.setTimeout(60_000);
    await window.setViewportSize({ width: 1600, height: 900 });
    const a = path.join(workspaceRoot, 'src/a.ts');
    await dirtyATs(window);
    await conflictThenCompare(window, a, THEIRS);
    // 差异 tab 拖到所在 dock 组内容区的右边缘 → 拆出新 dock 组(只有差异 tab)
    const content = window.locator('.dv-groupview', { has: diffDockTab(window) }).locator('.dv-content-container');
    const cb = (await content.boundingBox())!;
    await diffDockTab(window).dragTo(content, { targetPosition: { x: cb.width - 8, y: cb.height / 2 } });
    const diffGroup = window.locator('.dv-groupview', { has: diffDockTab(window) });
    await expect(diffGroup.locator('.dv-tab')).toHaveCount(1);
    await expect(diffGroup.locator('[data-editor-panel-root]')).toHaveCount(0);
    await expect(diffPanel(window)).toBeVisible();
    const mine = diffPanel(window).locator('.cm-content').last();
    await expect.poll(() => docOf(mine)).toContain('// mine');
    const before = await docOf(mine);

    const body = (await diffPanel(window).locator('[data-conflict-diff-body]').boundingBox())!;
    const point = { x: body.x + body.width / 2, y: body.y + body.height / 2 };
    const name = source === 'Finder' ? 'README.md' : 'b.ts';
    if (source === '资源管理器') {
      const m = (await mine.boundingBox())!;
      await window
        .locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src/b.ts')}"]`)
        .dragTo(mine, { targetPosition: { x: point.x - m.x, y: point.y - m.y } });
    } else {
      await window.evaluate(() => {
        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'e2e-finder-drop';
        input.style.display = 'none';
        document.body.append(input);
      });
      await window.locator('#e2e-finder-drop').setInputFiles([path.join(workspaceRoot, name)]);
      await window.evaluate(({ x, y }) => {
        const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
        const dt = new DataTransfer();
        for (const f of Array.from(input.files!)) dt.items.add(f);
        input.remove();
        const init = { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true };
        const hit = document.elementFromPoint(x, y)!;
        hit.dispatchEvent(new DragEvent('dragenter', init));
        hit.dispatchEvent(new DragEvent('dragover', init));
        hit.dispatchEvent(new DragEvent('drop', init));
      }, point);
    }
    // 同一 dock 组里新增编辑器组,文件在其中打开并显示(差异 tab 留在组里,不再活动)
    const selected = diffGroup.locator('[data-editor-panel-root]').getByRole('tab', { selected: true });
    await expect.poll(async () => (await selected.getAttribute('title'))?.split(/[\\/]/).pop()).toMatch(new RegExp(`^${name.replace('.', '\\.')}`));
    await expect(diffGroup.locator('[data-editor-panel-root]')).toBeVisible();
    await expect(diffPanel(window)).toBeHidden();
    await diffDockTab(window).click();
    await expect(diffPanel(window)).toBeVisible();
    expect(await docOf(mine)).toBe(before);
    expect(await readFile(a, 'utf8')).toBe(THEIRS);
  });
}

test('终端挡住编辑器组时 ⌘S 遇冲突:编辑器组切到前台弹覆盖确认框(不藏起来);⌥⌘S 提示的「按 ⌘S 选择覆盖」在终端里能完成', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(60_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await waitForTestHooks(window);
  // 默认布局:新终端与编辑器在同一 dock 组,终端成为活动面板、编辑器被挡住
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const term = window.locator('.xterm').first();
  await expect(term).toBeVisible({ timeout: 15_000 });
  await expect(window.locator('.cm-content').first()).toBeHidden();
  await writeFile(file, THEIRS);
  await term.click();

  await window.keyboard.press('ControlOrMeta+Alt+s');
  const toast = window.locator('.toast').filter({ hasText: /选择覆盖|to overwrite it|덮어쓰거나/ });
  await expect(toast).toBeVisible({ timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);

  await term.click();
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(window.locator('.cm-content').first()).toBeVisible();
  // 初始焦点在确认框里(取消),不留在终端
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') != null)).toBe(true);
  await dialog.getByRole('button', { name: /^(覆盖|Overwrite|덮어쓰기)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toContain('// mine');
});

// 第 131 轮:此前 Esc 后焦点停在编辑器组面板根(DIV[data-editor-panel-root]),接着打的字无处可去。VSCode 模态框关闭后焦点回活动编辑器。
test('终端挡住编辑器组时 ⌘S 遇冲突 → Esc 关掉覆盖确认框:焦点进编辑器,接着打字落进文件', async ({ window, workspaceRoot }) => {
  test.setTimeout(60_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  await dirtyATs(window);
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const term = window.locator('.xterm').first();
  await expect(term).toBeVisible({ timeout: 15_000 });
  await writeFile(file, THEIRS);
  await term.click();

  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.cm-content') != null)).toBe(true);
  await window.keyboard.type('ZQX');
  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('ZQX');
  expect(await readFile(file, 'utf8')).toBe(THEIRS);
});

// 第 132 轮:关框后交还焦点的请求只针对当时挂着的编辑器;「不保存」随后关掉了它 → 作废。此前请求留到 5 秒,紧接着在资源管理器
// 单击(预览,VSCode preserveFocus)同一文件时焦点被抢进编辑器。
test('终端挡住编辑器组时关闭所有编辑器 →「不保存」→ 立即单击资源管理器里的同一文件预览:焦点留在树里', async ({ window }) => {
  test.setTimeout(60_000);
  await dirtyATs(window);
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const term = window.locator('.xterm').first();
  await expect(term).toBeVisible({ timeout: 15_000 });
  await term.click();

  await window.evaluate(() => {
    void globalThis.__continuoTest!.executeCommand('workbench.action.closeAllEditors');
  });
  const dialog = window.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(不保存|Don't Save|저장 안 함)$/ }).click();
  await expect(dialog).toBeHidden();
  const row = window.getByRole('treeitem', { name: /^a\.ts$/ }).first();
  await row.click();
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await expect(cm).not.toContainText('// mine');
  // 编辑器已挂载、若有残留请求早已兑现(下一帧);再等几帧确认焦点没被抢走
  await window.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  expect(await window.evaluate(() => document.activeElement?.closest('.cm-content') != null)).toBe(false);
  expect(await window.evaluate(() => document.activeElement?.closest('[role="treeitem"]') != null)).toBe(true);
});

/** 新终端与编辑器组同 dock 组(挡住编辑器组),焦点在终端。 */
async function terminalCoversEditor(window: Page): Promise<void> {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const term = window.locator('.xterm').first();
  await expect(term).toBeVisible({ timeout: 15_000 });
  await term.click();
}

// 第 133 轮:确认后活动编辑器换成另一个,关框那一刻它的视图还没登记 → 此前关框的交还焦点把关闭流程为它发的请求作废,焦点停在
// 组面板根,打的字无去处。VSCode editorGroupView doCloseActiveEditor:焦点在组内时新的活动编辑器获焦。
test('终端挡住编辑器组时关闭其他编辑器 →「不保存」:焦点进留下的活动编辑器,接着打字落进它', async ({ window }) => {
  test.setTimeout(60_000);
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await openTreeItem(window, /^README\.md$/);
  await openTreeItem(window, /^a\.ts$/);
  const cmA = window.locator('.cm-content').first();
  await expect(cmA).toContainText('export const a');
  await cmA.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// mine\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });
  await editorTab(window, /^b\.ts/).click();
  await expect(window.locator('.cm-content').first()).toContainText('export const b');
  await terminalCoversEditor(window);

  await window.evaluate(() => {
    void globalThis.__continuoTest!.executeCommand('workbench.action.closeOtherEditors');
  });
  const dialog = window.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: EDITOR_DONT_SAVE }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.cm-content') != null)).toBe(true);
  await window.keyboard.type('ZQX');
  await expect(window.locator('.cm-content').first()).toContainText('ZQX');
  await expect(window.locator('.cm-content').first()).toContainText('export const b');
});

test('终端挡住编辑器组时含 frontmatter 的 Markdown 切到编辑模式 →「仍然切换」:焦点进编辑模式的编辑区', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(60_000);
  await writeFile(path.join(workspaceRoot, 'README.md'), '---\ntitle: x\n---\n\n# Test Workspace\n');
  await openWorkspaceFile(window, ['README.md']);
  await expect(editorModeButton(window, EDITOR_MODE_SOURCE)).toBeChecked();
  await terminalCoversEditor(window);

  await window.evaluate(() => {
    void globalThis.__continuoTest!.executeCommand('markdown.switchToEditMode');
  });
  const dialog = window.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(仍然切换|Switch anyway|그래도 전환)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect(window.locator('.milkdown .ProseMirror').first()).toBeVisible({ timeout: 10_000 });
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.closest('.ProseMirror') != null), { timeout: 5_000 })
    .toBe(true);
});

// VSCode diffEditor.wordWrap 默认 inherit(跟随 editor.wordWrap),两侧沿用 editor.lineHeight / editor.lineNumbers;字体缩放同样放大行高
test('冲突比较两侧跟随 editor.lineHeight / editor.lineNumbers / editor.wordWrap(⌥Z 即时生效)与字体缩放', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(90_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  const long = `export const a = '${'w'.repeat(600)}';\n`;
  await writeFile(file, long);
  await waitForTestHooks(window);
  await window.evaluate(() => {
    globalThis.__continuoTest!.setSettingValue('editor.lineHeight', 40);
    globalThis.__continuoTest!.setSettingValue('editor.lineNumbers', false);
  });
  await dirtyATs(window);
  await conflictThenCompare(window, file, `export const theirs = '${'t'.repeat(600)}';\n`);
  const panel = diffPanel(window);
  await expect(panel.locator('.cm-mergeView')).toHaveCount(1);
  const editors = panel.locator('.cm-editor');
  await expect(editors).toHaveCount(2);
  /** 各侧第一行高度、是否换行、行号 gutter 是否可见、横向是否溢出。 */
  const sides = () =>
    editors.evaluateAll((els) =>
      els.map((el) => {
        const line = el.querySelector<HTMLElement>('.cm-line')!;
        const numbers = el.querySelector<HTMLElement>('.cm-lineNumbers');
        return {
          lineHeight: Math.round(parseFloat(getComputedStyle(line).lineHeight)),
          firstLineHeight: Math.round(line.getBoundingClientRect().height),
          wraps: el.querySelector('.cm-content')!.classList.contains('cm-lineWrapping'),
          lineNumbersVisible: numbers !== null && numbers.getBoundingClientRect().width > 0,
          overflowX: el.closest<HTMLElement>('.cm-mergeView')!.scrollWidth > el.closest<HTMLElement>('.cm-mergeView')!.clientWidth + 1,
        };
      }),
    );
  for (const s of await sides()) {
    expect(s.lineHeight).toBe(40);
    expect(s.firstLineHeight).toBe(40);
    expect(s.wraps).toBe(false);
    expect(s.lineNumbersVisible).toBe(false);
  }
  // ⌥Z(editor.action.toggleWordWrap)在差异里同样即时生效:两侧换行,长行折成多行、不再横向溢出
  await mineSide(window).click();
  await window.keyboard.press('Alt+KeyZ');
  await expect.poll(async () => (await sides()).every((s) => s.wraps && s.firstLineHeight > 80 && !s.overflowX)).toBe(true);
  await expect(mineSide(window)).not.toContainText('Ω');
  // 运行时打开行号
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.lineNumbers', true));
  await expect.poll(async () => (await sides()).every((s) => s.lineNumbersVisible)).toBe(true);
  // 放大编辑器字体:行高随之 × 1.1
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.fontZoomIn'));
  await expect.poll(async () => (await sides()).map((s) => s.lineHeight)).toEqual([44, 44]);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.fontZoomReset'));
  await expect.poll(async () => (await sides()).map((s) => s.lineHeight)).toEqual([40, 40]);
});

// 第 265 轮 B 组:「你的版本」跟随文件缩进与 editor.insertSpaces(此前写死 CodeMirror 默认 2 空格:回车 "  y"、⌘] "    y");
// 两侧有缩进参考线(VSCode 差异编辑器修改侧与编辑器共用文本模型的缩进选项,两侧都显示参考线)。
test('你的版本跟随文件缩进:4 空格文件回车缩 4 格、⌘] 再加 4 格;关 insertSpaces 插 Tab;两侧有缩进参考线', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(60_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  await writeFile(file, 'function f() {\n    x;\n}\n');
  await dirtyATs(window);
  await conflictThenCompare(window, file, 'function f() {\n    y;\n}\n');
  const panel = diffPanel(window);
  await expect(panel.locator('.cm-mergeView')).toHaveCount(1);
  const mineLines = panel.locator('.cm-merge-b .cm-line');
  const lineText = (n: number) => mineLines.nth(n).evaluate((el) => el.textContent);
  await expect(panel.locator('.cm-merge-a .cm-indent-markers').first()).toBeVisible();
  await expect(panel.locator('.cm-merge-b .cm-indent-markers').first()).toBeVisible();

  await mineLines.nth(0).click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('y');
  await expect.poll(() => lineText(1)).toBe('    y');
  await window.keyboard.press('ControlOrMeta+BracketRight');
  await expect.poll(() => lineText(1)).toBe('        y');

  await waitForTestHooks(window);
  await window.evaluate(() => {
    globalThis.__continuoTest!.setSettingValue('editor.detectIndentation', false);
    globalThis.__continuoTest!.setSettingValue('editor.insertSpaces', false);
  });
  await mineLines.nth(0).click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('z');
  await expect.poll(() => lineText(1)).toBe('\tz');
});

// 第 155 轮 A1:@codemirror/merge 只在差异块边界对齐两侧(不逐行对齐)。此前左侧多 1px 分隔线、两侧行号位数不同(1101 行 vs 302 行)
// → 文本区宽度不同,同一未改动长行两侧折行数不同,高度差一路累积到下一处差异。现两侧文本区等宽 → 同内容同折行,逐行对齐。
test('并排 + 自动换行:两侧行号位数不同,未改动的折行长行两侧逐行顶端对齐(文本区等宽)', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const file = path.join(workspaceRoot, 'src/a.ts');
  // 长度错开(48–59 个 x)让若干行恰好落在折行边界附近
  const shared = Array.from({ length: 300 }, (_, i) => `/* ${i} */ ${'x'.repeat(48 + (i % 12))}`).join('\n') + '\n';
  await writeFile(file, shared);
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await dirtyATs(window); // 你的版本 302 行(三位行号)
  await conflictThenCompare(window, file, shared + Array.from({ length: 800 }, (_, i) => `t${i}`).join('\n') + '\n'); // 磁盘 1101 行
  const panel = diffPanel(window);
  await expect(panel.locator('.cm-mergeView')).toHaveCount(1);
  await expect(diskSide(window)).toContainText('/* 0 */');
  /**
   * 两侧对齐 → 'ok';否则返回诊断(两侧文本区 / gutter 宽度、各侧视口行号范围、对齐占位、两侧都渲染出来的同一未改动行
   *(按「/* i *\/」认)逐行顶端差),失败信息里直接看出是真错位还是等待不足。顶端差容差 1.5px:视口顶同步占位按上游
   * 高度表(上方未渲染行为估算)对齐,两侧 DOM 可余下不到 1px 的差(已登记);错位时差的是整段估算(数百像素)。
   */
  const alignment = () =>
    panel.locator('.cm-mergeView').evaluate((root) => {
      const [a, b] = [...root.querySelectorAll<HTMLElement>('.cm-editor')];
      const tops = (el: HTMLElement) => {
        const m = new Map<string, number>();
        for (const line of el.querySelectorAll<HTMLElement>('.cm-line')) {
          const key = /^\/\* (\d+) \*\//.exec(line.textContent ?? '')?.[1];
          if (key !== undefined) m.set(key, line.getBoundingClientRect().top);
        }
        return m;
      };
      const ta = tops(a!);
      const tb = tops(b!);
      const rows: string[] = [];
      let maxDelta = 0;
      for (const [k, top] of ta) {
        const other = tb.get(k);
        if (other === undefined) continue;
        rows.push(`${k}:${(top - other).toFixed(2)}`);
        maxDelta = Math.max(maxDelta, Math.abs(top - other));
      }
      const w = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(sel)!.getBoundingClientRect().width;
      const contentWidths = [w(a!, '.cm-content'), w(b!, '.cm-content')];
      const gutterWidths = [w(a!, '.cm-gutters'), w(b!, '.cm-gutters')];
      const wraps = [a!, b!].every((el) => el.querySelector('.cm-content')!.classList.contains('cm-lineWrapping'));
      if (
        wraps &&
        rows.length >= 10 &&
        maxDelta < 1.5 &&
        Math.abs(contentWidths[0]! - contentWidths[1]!) < 0.01 &&
        Math.abs(gutterWidths[0]! - gutterWidths[1]!) < 0.01
      ) {
        return 'ok';
      }
      type V = { viewport: { from: number; to: number }; state: { doc: { lineAt(p: number): { number: number } } } };
      const vp = (el: HTMLElement) => {
        const v = (el.querySelector('.cm-content') as unknown as { cmTile: { root: { view: V } } }).cmTile.root.view;
        return `${v.state.doc.lineAt(v.viewport.from).number}-${v.state.doc.lineAt(v.viewport.to).number}`;
      };
      const spacers = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.cm-mergeSpacer')].map((s) => s.style.height);
      return JSON.stringify({
        wraps,
        contentWidths,
        gutterWidths,
        scrollTop: root.scrollTop,
        viewports: [vp(a!), vp(b!)],
        spacers: [spacers(a!), spacers(b!)],
        rows,
      });
    });
  await expect.poll(alignment).toBe('ok');
  // 往下滚到未改动区中后段(此前错位一路累积),仍逐行对齐。大跨度跳转:视口顶的同步占位须按两侧新视口重算(第 156 轮:
  // 一侧测量时另一帧已排着,merge 跳过重算,留下按旧视口算的占位,两侧错开约千像素)
  await panel.locator('.cm-mergeView').evaluate((root) => {
    root.scrollTop = root.scrollHeight / 4;
  });
  await expect.poll(alignment).toBe('ok');
  // 各种宽度:窗口变窄(仍并排)后同样对齐
  const size = window.viewportSize();
  if (size) {
    for (const width of [size.width - 37, size.width - 91]) {
      await window.setViewportSize({ width, height: size.height });
      if ((await panel.locator('.cm-mergeView').count()) === 0) break;
      await expect.poll(alignment).toBe('ok');
    }
  }
});

test('并排跟随 editor.scrollBeyondLastLine:滚到底「你的版本」最后一行到达视口顶部;关掉后停在底部', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  const shared = Array.from({ length: 200 }, (_, i) => `row${i}`).join('\n') + '\n';
  await writeFile(file, shared);
  await dirtyATs(window); // 你的版本末尾多一行 // mine
  await conflictThenCompare(window, file, shared + 'theirs\n');
  const root = diffPanel(window).locator('.cm-mergeView');
  await expect(root).toHaveCount(1);
  await expect(mineSide(window)).toContainText('row0');
  /** 滚到底后「你的版本」最后一行相对滚动区的位置。 */
  const lastAtEnd = () =>
    root.evaluate(async (el) => {
      el.scrollTop = el.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      el.scrollTop = el.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const lines = el.querySelectorAll('.cm-merge-b .cm-line');
      const last = lines[lines.length - 1]!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { fromTop: Math.round(last.top - box.top), fromBottom: Math.round(box.bottom - last.bottom) };
    });
  await expect.poll(async () => (await lastAtEnd()).fromTop).toBeLessThan(40);
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.scrollBeyondLastLine', false));
  await expect.poll(async () => (await lastAtEnd()).fromBottom).toBeLessThan(40);
});

// 第 266 轮 B 组:冲突比较此前没有代码编辑器的稳定视口 → 顶部在折行长行中间时 ⌥Z 关换行,并排跳到文末、内联跳到文首
for (const [layout, width] of [
  ['并排', 1400],
  ['内联', 700],
] as const) {
  test(`冲突比较${layout}:顶部落在折行长行中间时 ⌥Z 关换行,视口顶部仍是那一行`, async ({ window, workspaceRoot }) => {
    test.setTimeout(60_000);
    await window.setViewportSize({ width, height: 800 });
    const file = path.join(workspaceRoot, 'src/a.ts');
    const body = Array.from({ length: 200 }, (_, i) => `L${String(i).padStart(3, '0')} ${'word '.repeat(80)}\n`).join('');
    await writeFile(file, body);
    await dirtyATs(window);
    await conflictThenCompare(window, file, `THEIRS\n${body}`);
    const panel = diffPanel(window);
    await expect(panel.locator('.cm-mergeView')).toHaveCount(layout === '并排' ? 1 : 0);
    const scroller = layout === '并排' ? '[data-conflict-diff-panel] .cm-mergeView' : '[data-conflict-diff-panel] .cm-scroller';
    /** 视口最顶上那一像素所在行的行首标记(L000…;恢复后该行行顶在顶部之上「原偏移」处,偏移小于一行)。 */
    const topLine = () =>
      window.evaluate((sel) => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        const mine = document.querySelectorAll('[data-conflict-diff-panel] .cm-content');
        const x = mine[mine.length - 1]!.getBoundingClientRect().left + 5;
        return document.elementFromPoint(x, r.top + 1)?.closest('.cm-line')?.textContent?.slice(0, 4) ?? null;
      }, scroller);
    await panel.locator('.cm-content').last().click();
    await window.keyboard.press('Alt+z');
    await expect(panel.locator('.cm-lineWrapping').first()).toBeVisible();
    await window.evaluate((sel) => {
      const sc = document.querySelector(sel)!;
      sc.scrollTop = sc.scrollHeight / 2 + 7;
    }, scroller);
    await expect.poll(topLine).toMatch(/^L\d{3}$/);
    const before = await topLine();
    await window.keyboard.press('Alt+z');
    await expect(panel.locator('.cm-lineWrapping')).toHaveCount(0);
    await window.waitForTimeout(300);
    await expect.poll(topLine).toBe(before);
  });
}

// 第 297 轮 A1 复审:并排时恢复只对右侧发起,复核滚动两侧共用的 .cm-mergeView;左侧(磁盘版本)在恢复那一帧跳到文末
//(选区 + scrollIntoView)被右侧的复核拉回(修前文末光标离视口 7035.8px)
test('冲突比较并排:⌥Z 关换行恢复视口那一帧左侧跳到文末,光标留在视口内(复核不把跳转拉回)', async ({ window, workspaceRoot }) => {
  test.setTimeout(60_000);
  await window.setViewportSize({ width: 1400, height: 800 });
  const file = path.join(workspaceRoot, 'src/a.ts');
  const body = Array.from({ length: 620 }, (_, i) => `L${String(i).padStart(3, '0')} ${'word '.repeat(31)}\n`).join('');
  await writeFile(file, body);
  await dirtyATs(window);
  await conflictThenCompare(window, file, `THEIRS\n${body}`);
  const panel = diffPanel(window);
  await expect(panel.locator('.cm-mergeView')).toHaveCount(1);
  await panel.locator('.cm-content').last().click();
  await window.keyboard.press('Alt+z');
  await expect(panel.locator('.cm-lineWrapping').first()).toBeVisible();
  type V = {
    state: { doc: { length: number; line(n: number): { from: number } } };
    lineBlockAt(pos: number): { top: number; height: number };
    coordsAtPos(pos: number, side: number): { top: number; bottom: number } | null;
    dispatch(spec: { selection: { anchor: number }; scrollIntoView: boolean }): void;
    documentTop: number;
  };
  // evaluate 回调在页面里执行,不能引用外层函数:各自按 cmTile 取视图
  type T = { cmTile: { root: { view: V } } };
  await expect
    .poll(() => panel.locator('.cm-merge-b .cm-content').evaluate((el) => (el as unknown as T).cmTile.root.view.lineBlockAt(0).height))
    .toBeGreaterThan(30);
  // 共用容器滚到右侧第 200 行
  await panel.locator('.cm-merge-b .cm-content').evaluate((el) => {
    const view = (el as unknown as T).cmTile.root.view;
    const sc = el.closest<HTMLElement>('.cm-mergeView')!;
    sc.scrollTop += view.lineBlockAt(view.state.doc.line(200).from).top + view.documentTop - sc.getBoundingClientRect().top;
  });
  await window.waitForTimeout(600);
  // 恢复写 scrollTop 后的那一帧:先挪开几像素(让复核还要再校正一轮),再在左侧跳到文末
  await panel.locator('.cm-merge-a .cm-content').evaluate((el) => {
    const view = (el as unknown as T).cmTile.root.view;
    const sc = el.closest<HTMLElement>('.cm-mergeView')!;
    const top = sc.scrollTop;
    const t0 = performance.now();
    const tick = () => {
      if (Math.abs(sc.scrollTop - top) >= 1) {
        sc.scrollTop += 7;
        view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
      } else if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await window.keyboard.press('Alt+z'); // 焦点仍在右侧
  await expect(panel.locator('.cm-lineWrapping')).toHaveCount(0);
  await window.waitForTimeout(1000);
  const outside = await panel.locator('.cm-merge-a .cm-content').evaluate((el) => {
    const view = (el as unknown as T).cmTile.root.view as V & { state: { selection: { main: { head: number } } } };
    if (view.state.selection.main.head !== view.state.doc.length) return 'not jumped';
    const r = view.coordsAtPos(view.state.doc.length, 1);
    const box = el.closest<HTMLElement>('.cm-mergeView')!.getBoundingClientRect();
    return r ? Math.max(0, r.bottom - box.bottom, box.top - r.top) : 'not rendered';
  });
  expect(outside).toBe(0);
});
