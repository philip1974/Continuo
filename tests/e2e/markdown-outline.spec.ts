// 转到符号(⇧⌘O / Quick Open `@`)与侧栏大纲视图(对照 VSCode)。BDD: src/__tests__/markdown-outline/
// 1. 源码模式:⇧⌘O 过滤 → 预览(光标到标题、焦点留在输入框);Esc 回原位;Enter 跳转并聚焦编辑器;后退回原处
// 2. 编辑 / 预览模式:Enter 跳到标题(标题滚进视口;编辑模式光标在标题里)
// 3. ⌘P 里键入 `@` 进入符号模式;非 Markdown → 「不提供符号信息」
// 4. 大纲视图:展开分区、树、跟随光标、单击跳转;大纲收起时「聚焦到大纲视图」展开并聚焦树
// 5. popout 子窗里 ⇧⌘O:选择器画在子窗,跳转作用于子窗的编辑器
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { DOCK_POPOUT, EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { EXPLORER_TOGGLE, openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette } from './helpers/palette';
import { waitForTestHooks } from './helpers/app-ready';
import { SETTINGS_NAV } from './helpers/settings';

const SECTIONS = 60;
// 每节 4 行:「## Section N」、空行、正文、空行 → 第 N 节标题在第 4N-3 行
const DOC = `# Title\n\n${Array.from({ length: SECTIONS }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} body text.\n`).join('\n')}`;

const isMac = process.platform === 'darwin';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const NO_PROVIDER = /(活动文本编辑器不提供符号信息|The active text editor does not provide symbol information|활성 텍스트 편집기는 기호 정보를 제공하지 않습니다)/;
const SYMBOLS_GROUP = /(符号（\d+）|symbols \(\d+\)|기호\(\d+\))/;
const OUTLINE = /^(大纲|Outline|개요)$/;
const FILTER = /^(筛选|Filter|필터)$/;

const dialog = (page: Page) => page.locator('[role="dialog"]');
const pickerInput = (page: Page) => dialog(page).getByRole('combobox');
const options = (page: Page) => dialog(page).getByRole('option');

/** CodeMirror 光标所在行的文字(.cm-activeLine 随光标,未聚焦时同样标出)。 */
function activeLine(page: Page, root?: Locator): Promise<string | null> {
  const scope = root ?? page.locator('main');
  return scope
    .locator('.cm-activeLine')
    .first()
    .textContent({ timeout: 2_000 })
    .catch(() => null);
}

/** 元素是否在其滚动容器的可视区内。 */
function inViewport(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    let sc: HTMLElement | null = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const box = (sc ?? document.documentElement).getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  });
}

async function openDoc(window: Page, workspaceRoot: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, 'README.md'), DOC);
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('Section 1', { timeout: 10_000 });
}

test('源码模式:⇧⌘O 过滤 → 预览(整节高亮、光标不动)、焦点留在输入框;Esc 回原位;Enter 跳转聚焦编辑器;后退回原处', async ({
  window,
  workspaceRoot,
}) => {
  await openDoc(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => activeLine(window)).toBe('# Title');

  await window.keyboard.press('ControlOrMeta+Shift+O');
  await expect(pickerInput(window)).toHaveValue('@');
  // 列表虚拟化:按首行分组标签核对总数
  await expect(options(window).first()).toContainText(SYMBOLS_GROUP);
  await expect(options(window).first()).toContainText(String(SECTIONS + 1));

  await window.keyboard.type('Section 40');
  await expect(options(window).first()).toContainText('## Section 40');
  // 预览(VSCode revealRangeInCenter + rangeHighlight):整节高亮且滚进视口,光标不动
  const highlighted = window.locator('main .cm-line.cm-rangeHighlight');
  await expect(highlighted.first()).toHaveText('## Section 40');
  await expect.poll(() => inViewport(highlighted.first())).toBe(true);
  expect(await activeLine(window)).toBe('# Title');
  expect(await pickerInput(window).evaluate((el) => el === document.activeElement)).toBe(true);
  await window.keyboard.press('Escape');
  await expect(dialog(window)).toHaveCount(0);
  await expect(highlighted).toHaveCount(0);
  await expect.poll(() => activeLine(window)).toBe('# Title'); // 恢复

  await window.keyboard.press('ControlOrMeta+Shift+O');
  await window.keyboard.type('Section 50');
  await expect(options(window).first()).toContainText('## Section 50');
  await window.keyboard.press('Enter');
  await expect(dialog(window)).toHaveCount(0);
  await expect.poll(() => activeLine(window)).toBe('## Section 50');
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
  await window.keyboard.press(BACK);
  await expect.poll(() => activeLine(window)).toBe('# Title');
});

// 第 182 轮 A1:`:` 此前在渲染期记「打开前」滚动位置(`@` 的恢复还没执行)→ Esc 停在 `@` 预览滚到的位置
test('源码模式:⇧⌘O 预览远处的节后改成 `:` 再 Esc → 回到打开前的滚动位置', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => activeLine(window)).toBe('# Title');
  const scroller = window.locator('main .cm-scroller').first();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);

  await window.keyboard.press('ControlOrMeta+Shift+O');
  await window.keyboard.type('Section 55');
  const highlighted = window.locator('main .cm-line.cm-rangeHighlight');
  await expect(highlighted.first()).toHaveText('## Section 55');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await window.keyboard.press('ControlOrMeta+a');
  await window.keyboard.type(':');
  await expect(pickerInput(window)).toHaveValue(':');
  await window.keyboard.press('Escape');
  await expect(dialog(window)).toHaveCount(0);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await activeLine(window)).toBe('# Title');
});

// 第 160 轮 B1:此前预览把光标移进折叠区 → 折叠被展开,Esc 后不折回
test('源码模式:⇧⌘O 预览折叠里的节 → 折叠不展开;Esc 后折叠仍在', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press(isMac ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft'); // 折叠「# Title」整节
  const placeholder = window.locator('main .cm-foldPlaceholder');
  await expect(placeholder).toHaveCount(1);

  await window.keyboard.press('ControlOrMeta+Shift+O');
  await window.keyboard.type('Section 40');
  await expect(options(window).first()).toContainText('## Section 40');
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('ArrowUp'); // 来回移动选中项:每次都预览
  await window.waitForTimeout(300); // 预览是异步的(定位模块按需加载):等它落地再看折叠
  await expect(placeholder).toHaveCount(1);
  expect(await activeLine(window)).toMatch(/^# Title/); // 折叠行的文字后跟占位符「…」
  await window.keyboard.press('Escape');
  await expect(dialog(window)).toHaveCount(0);
  await expect(placeholder).toHaveCount(1);
  expect(await activeLine(window)).toMatch(/^# Title/);
});

test('编辑 / 预览模式:⇧⌘O → Enter 跳到标题(滚进视口;编辑模式光标在标题里)', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  for (const mode of [EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW]) {
    await editorModeButton(window, mode).click();
    await expect(window.locator('.ProseMirror h2').first()).toBeVisible({ timeout: 10_000 });
    const target = window.locator('.ProseMirror h2', { hasText: /^Section 45$/ });
    expect(await inViewport(target)).toBe(false);
    await window.keyboard.press('ControlOrMeta+Shift+O');
    await expect(pickerInput(window)).toHaveValue('@');
    await window.keyboard.type('Section 45');
    await expect(options(window).first()).toContainText('## Section 45');
    await expect.poll(() => inViewport(target)).toBe(true); // 移动选中项即预览
    await window.keyboard.press('Enter');
    await expect(dialog(window)).toHaveCount(0);
    await expect.poll(() => inViewport(target)).toBe(true);
    if (mode === EDITOR_MODE_EDIT) {
      await expect
        .poll(() => window.evaluate(() => document.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent ?? null))
        .toBe('Section 45');
    }
    // 回到文首,下一种模式从顶部开始
    await window.evaluate(() => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('main *'))) if (el.scrollTop > 0) el.scrollTop = 0;
    });
  }
});

// 第 268 轮:编辑器组被同 dock 组的面板挡住。设置页 = 编辑器(VSCode 活动编辑器是它)→ 大纲空状态、⇧⌘O 不列符号;
// 终端 = 视图 → 照常列出,定位前先露出编辑器组(此前大纲列出看不见的文档、点击无反应,源码模式 ⇧⌘O 提示先打开编辑器)
const NO_OUTLINE = /^(活动编辑器无法提供大纲信息。|The active editor cannot provide outline information\.|활성 편집기에서 개요 정보를 제공할 수 없습니다\.)$/;
const NO_SYMBOL_EDITOR =
  /^(若要转到符号，请先打开包含符号信息的文本编辑器。|To go to a symbol, first open a text editor with symbol information\.|기호로 이동하려면 먼저 기호 정보가 있는 텍스트 편집기를 여세요\.)$/;
const EDITOR_TAB = /^(编辑器|Editor|편집기)$/;
const execute = (window: Page, id: string) => window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);

test('设置页挡住编辑器组(源码 / 编辑模式):大纲为「活动编辑器无法提供大纲信息」、⇧⌘O 不列符号;露出编辑器后照常', async ({
  window,
  workspaceRoot,
}) => {
  await openDoc(window, workspaceRoot);
  await waitForTestHooks(window);
  await window.getByRole('button', { name: OUTLINE }).click();
  const titleItem = window.getByRole('tree', { name: OUTLINE }).getByRole('treeitem', { name: 'Title', exact: true });
  await expect(titleItem).toBeVisible();
  for (const mode of [null, EDITOR_MODE_EDIT]) {
    if (mode) {
      await editorModeButton(window, mode).click();
      await expect(window.locator('.ProseMirror h2').first()).toBeVisible({ timeout: 10_000 });
    }
    expect(await execute(window, 'workbench.action.openSettings')).toBe(true);
    await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
    // 打开设置时侧栏收起(既有行为)→ 从活动栏显示资源管理器(大纲在其中)
    if (!(await window.getByRole('button', { name: OUTLINE }).isVisible()))
      await window.getByRole('toolbar').getByRole('button', { name: EXPLORER_TOGGLE }).click();
    await expect(window.locator('[data-outline-empty]')).toBeVisible();
    await expect(window.locator('[data-outline-empty]')).toHaveText(NO_OUTLINE);
    await expect(window.getByRole('tree', { name: OUTLINE }).getByRole('treeitem')).toHaveCount(0);
    expect(await execute(window, 'workbench.action.gotoSymbol')).toBe(true);
    await expect(dialog(window).locator('[data-picker-visible-count]')).toHaveText(NO_SYMBOL_EDITOR);
    await expect(options(window)).toHaveCount(0);
    await window.keyboard.press('Escape');
    await expect(dialog(window)).toHaveCount(0);
    await window.getByRole('tab', { name: EDITOR_TAB }).click();
    await expect(titleItem).toBeVisible();
  }
});

test('终端挡住编辑器组(源码 / 编辑模式):大纲单击、⇧⌘O Enter 都先露出编辑器再定位', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await waitForTestHooks(window);
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const item = (n: number) => tree.getByRole('treeitem', { name: `Section ${n}`, exact: true });
  const terminalTab = window.locator('[role=tab][data-panel-id^="terminal-"]').first();
  expect(await execute(window, 'terminal.new')).toBe(true);
  await expect(terminalTab).toBeVisible({ timeout: 15_000 });
  await expect(window.locator('.cm-content')).toHaveCount(0); // 终端与编辑器同 dock 组,编辑器被挡住

  // 源码模式:大纲单击
  await item(3).click();
  await expect(window.locator('.cm-content')).toBeVisible();
  await expect.poll(() => activeLine(window)).toBe('## Section 3');
  // 源码模式:⇧⌘O
  await terminalTab.click();
  await expect(window.locator('.cm-content')).toHaveCount(0);
  expect(await execute(window, 'workbench.action.gotoSymbol')).toBe(true);
  await expect(pickerInput(window)).toHaveValue('@');
  await window.keyboard.type('Section 40');
  await expect(options(window).first()).toContainText('## Section 40');
  await window.keyboard.press('Enter');
  await expect(dialog(window)).toHaveCount(0);
  await expect.poll(() => activeLine(window)).toBe('## Section 40');

  // 编辑模式
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const h2 = (n: number) => window.locator('.ProseMirror h2', { hasText: new RegExp(`^Section ${n}$`) });
  await expect(h2(1)).toBeVisible({ timeout: 10_000 });
  await terminalTab.click();
  await expect(window.locator('.ProseMirror')).toHaveCount(0);
  await window.getByRole('textbox', { name: FILTER }).fill('Section 30');
  await item(30).click();
  await expect.poll(() => inViewport(h2(30))).toBe(true);
  await window.getByRole('textbox', { name: FILTER }).fill('');
  await terminalTab.click();
  await expect(window.locator('.ProseMirror')).toHaveCount(0);
  expect(await execute(window, 'workbench.action.gotoSymbol')).toBe(true);
  await expect(pickerInput(window)).toHaveValue('@');
  await window.keyboard.type('Section 55');
  await expect(options(window).first()).toContainText('## Section 55');
  await window.keyboard.press('Enter');
  await expect(dialog(window)).toHaveCount(0);
  await expect.poll(() => inViewport(h2(55))).toBe(true);
});

// 第 269 轮:重启恢复后面板 MRU 只收入窗口活动面板(另一组的搜索)→ 此前按面板创建顺序把被设置页挡住的编辑器组判成没挡住:
// 大纲列出看不见的标题、运行所选文本新建终端执行看不见的行
test('设置页挡住编辑器组、搜索为活动面板 → 重启后大纲空状态、⇧⌘O 不列符号、运行所选文本不执行', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ws-'));
  writeFileSync(path.join(ws, 'doc.md'), '# Title\n## Sec\necho r269restart\n');
  seedExplorerJson(ud, { root: ws });
  const launch = async () => {
    const app = await launchContinuo(ud);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await waitForTestHooks(win);
    return { app, win };
  };
  let { app, win } = await launch();
  try {
    await openWorkspaceFile(win, ['doc.md']);
    await win.locator('main .cm-line', { hasText: 'echo r269restart' }).click();
    await expect.poll(() => activeLine(win)).toBe('echo r269restart');
    expect(await execute(win, 'workbench.action.openSettings')).toBe(true);
    await expect(win.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
    await win.keyboard.press('ControlOrMeta+Shift+KeyF');
    await expect(win.locator('[data-testid=search-panel]')).toBeVisible({ timeout: 10_000 });
    await win.waitForTimeout(800); // 布局自动保存去抖(300ms)落盘
    await closeDiscardingUnsaved(app);

    ({ app, win } = await launch());
    await expect(win.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 15_000 });
    await expect(win.locator('main .cm-content')).toHaveCount(0); // 编辑器组仍被设置页挡住
    if (!(await win.getByRole('button', { name: OUTLINE }).isVisible()))
      await win.getByRole('toolbar').getByRole('button', { name: EXPLORER_TOGGLE }).click();
    const outline = win.getByRole('button', { name: OUTLINE });
    if ((await outline.getAttribute('aria-expanded')) !== 'true') await outline.click();
    await expect(win.locator('[data-outline-empty]')).toHaveText(NO_OUTLINE);
    await expect(win.getByRole('tree', { name: OUTLINE }).getByRole('treeitem')).toHaveCount(0);
    expect(await execute(win, 'workbench.action.gotoSymbol')).toBe(true);
    await expect(dialog(win).locator('[data-picker-visible-count]')).toHaveText(NO_SYMBOL_EDITOR);
    await win.keyboard.press('Escape');
    await expect(dialog(win)).toHaveCount(0);
    expect(await execute(win, 'workbench.action.terminal.runSelectedText')).toBe(true);
    await win.waitForTimeout(1_000);
    await expect(win.locator('[role=tab][data-panel-id^="terminal-"]')).toHaveCount(0);
  } finally {
    await closeDiscardingUnsaved(app).catch(() => undefined);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

test('⌘P 里键入 `@` → 符号模式;非 Markdown → 不提供符号信息', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+p');
  await expect(pickerInput(window)).toBeVisible();
  await window.keyboard.type('@sect 7');
  await expect(options(window).first()).toContainText('## Section 7');
  await window.keyboard.press('Escape');

  await openWorkspaceFile(window, ['src', 'a.ts']);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Shift+O');
  await expect(dialog(window).locator('[data-picker-visible-count]')).toHaveText(NO_PROVIDER);
  await window.keyboard.press('Escape');
});

test('大纲视图:展开分区 → 标题树;单击跳转;光标移动 → 活动行跟随', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  const header = window.getByRole('button', { name: OUTLINE });
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await header.click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  const item = (n: number) => tree.getByRole('treeitem', { name: `Section ${n}`, exact: true });
  await expect(tree.getByRole('treeitem', { name: 'Title', exact: true })).toHaveAttribute('aria-level', '1');
  await expect(item(1)).toHaveAttribute('aria-level', '2');

  await item(3).click();
  await expect.poll(() => activeLine(window)).toBe('## Section 3');
  await expect(item(3)).toHaveAttribute('aria-selected', 'true');

  // 编辑器里移动光标(键盘)→ 活动行跟随当前节
  await window.locator('.cm-activeLine').click(); // 聚焦编辑器,光标仍在 Section 3 标题行
  for (let i = 0; i < 8; i++) await window.keyboard.press('ArrowDown');
  await expect(item(5)).toHaveAttribute('aria-selected', 'true');

  // 预览模式:滚动 → 当前节跟随视口顶部
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator('.ProseMirror h2').first()).toBeVisible({ timeout: 10_000 });
  // 树虚拟化(分区不高):过滤出该节再点
  const filter = window.getByRole('textbox', { name: FILTER });
  await filter.fill('Section 30');
  await item(30).click();
  await expect.poll(() => inViewport(window.locator('.ProseMirror h2', { hasText: /^Section 30$/ }))).toBe(true);
  await filter.fill('');
  await window.locator('.ProseMirror h2', { hasText: /^Section 20$/ }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(item(20)).toHaveAttribute('aria-selected', 'true');
});

// 第 301 轮 B 组:VSCode paneview.css `.pane:hover` / `.pane:focus-within`:悬停大纲树、或焦点在大纲树(鼠标已移开)时
// 同样显示标题栏「全部折叠」;鼠标在分区外、焦点在编辑器时隐藏。
test('大纲:悬停树 / 焦点在树内(鼠标移开)→ 标题栏「全部折叠」可见;都不在 → 隐藏', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  // 透明度在操作条容器上(按钮自身恒为 1)
  const collapseAll = window.getByRole('button', { name: /^(全部折叠|Collapse All|모두 축소)$/ }).locator('..');
  const editor = window.locator('.cm-content');
  const away = async () => {
    const box = (await editor.boundingBox())!;
    await window.mouse.move(box.x + box.width / 2, box.y + 20);
  };

  await editor.click();
  await away();
  await expect(collapseAll).toHaveCSS('opacity', '0');

  await tree.getByRole('treeitem', { name: 'Section 2', exact: true }).hover();
  await expect(collapseAll).toHaveCSS('opacity', '1');

  await tree.getByRole('treeitem', { name: 'Section 2', exact: true }).click();
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[role=tree]') !== null)).toBe(true);
  await away();
  await expect(collapseAll).toHaveCSS('opacity', '1');
});

// 第 348 轮 B:VSCode list.toggleExpand —— 空格在有子项的行上切换展开 / 折叠(不定位、焦点留在树);叶子定位、焦点留在树
test('大纲树空格:有子项的行切换展开 / 折叠、编辑器光标不动;叶子定位且焦点留在树', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'README.md'), '# Title\n\n## A\n\n### A1\n\n## B\n');
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('A1', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const item = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  await item('B').click();
  await expect.poll(() => activeLine(window)).toBe('## B');
  await expect(tree).toBeFocused();
  await window.waitForTimeout(400); // 跟随光标 150ms 防抖落定后再移活动行
  await window.keyboard.press('ArrowUp');
  await window.keyboard.press('ArrowUp');
  await expect(item('A')).toHaveAttribute('aria-selected', 'true');
  await expect(item('A')).toHaveAttribute('aria-expanded', 'true');

  await window.keyboard.press('Space');
  await expect(item('A')).toHaveAttribute('aria-expanded', 'false');
  await expect(item('A1')).toHaveCount(0);
  await window.waitForTimeout(300);
  expect(await activeLine(window)).toBe('## B');
  await expect(tree).toBeFocused();

  await window.keyboard.press('Space');
  await expect(item('A')).toHaveAttribute('aria-expanded', 'true');
  await expect(item('A1')).toBeVisible();
  await window.waitForTimeout(300);
  expect(await activeLine(window)).toBe('## B');

  await window.keyboard.press('ArrowDown');
  await expect(item('A1')).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('Space');
  await expect.poll(() => activeLine(window)).toBe('### A1');
  await expect(tree).toBeFocused();
});

// 第 197 轮 B1:大纲无活动行(光标在首个标题前)时,滚到下方单击某节 —— 指针获焦不设默认活动行 / 不滚回顶部,单击照常跳转
test('大纲无活动行时滚到下方单击 Section 34:跳转成功,大纲不跳回顶部', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'README.md'), `preamble\n\n${DOC}`);
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('Section 1', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree.getByRole('treeitem', { name: 'Title', exact: true })).toBeVisible();
  await expect(tree.locator('[aria-selected="true"]')).toHaveCount(0);
  await expect(tree).not.toBeActiveElement();
  // 滚到 Section 34 所在处(不经焦点)
  await tree.evaluate((el) => {
    el.scrollTop = 34 * 22 - el.clientHeight / 2;
  });
  const item = tree.getByRole('treeitem', { name: 'Section 34', exact: true });
  await expect(item).toBeVisible();
  const top = await tree.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(100);
  await item.click();
  await expect.poll(() => activeLine(window)).toBe('## Section 34');
  await expect(item).toHaveAttribute('aria-selected', 'true');
  expect(Math.abs((await tree.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(2);
});

// VSCode outline.focus → viewsService.openView(id, true):大纲收起(默认)时也展开并聚焦
test('大纲收起时命令面板「聚焦到大纲视图」→ 展开分区并焦点进大纲树', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await expect(window.getByRole('button', { name: OUTLINE })).toHaveAttribute('aria-expanded', 'false');
  await expect(window.locator('.cm-content')).toBeActiveElement({ timeout: 5_000 });
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  await input.fill('Focus on Outline View');
  const option = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /(聚焦到大纲视图|Focus on Outline View|개요 보기에 포커스)/ });
  await expect(option).toHaveCount(1);
  await window.keyboard.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
});

// 第 138 轮 A1:VSCode outlinePane.focus() 只等大纲建好、无超时。大文档首次解析约 175ms/MB(~28MB 以上超 5 秒),这里用发出请求后
// 同步占住主线程 5.5 秒模拟「请求发出到解析完成」超过 5 秒(夹具不超 10MB),解析完仍须聚焦大纲树。
test('「聚焦到大纲视图」发出后超过 5 秒才解析完 → 照样聚焦大纲树(无超时)', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await expect(window.getByRole('button', { name: OUTLINE })).toHaveAttribute('aria-expanded', 'false');
  await expect(window.locator('.cm-content')).toBeActiveElement({ timeout: 5_000 });
  await window.evaluate(() => {
    void globalThis.__continuoTest!.executeCommand('outline.focus');
    const end = performance.now() + 5_500;
    while (performance.now() < end) {
      // 占住主线程:请求已发出,解析(下一个任务)要等这之后才开始
    }
  });
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible({ timeout: 10_000 });
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
});

// 第 271 轮 B2:VSCode FocusSideBarAction / F6 进侧栏 → ViewPaneContainer.focus() 优先 lastFocusedPane;收起的视图被忘掉
test('大纲获焦后 ⌘0 / F6 / ⇧F6 回到侧栏 → 回到大纲树;大纲收起后回退文件树', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openDoc(window, workspaceRoot);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('outline.focus'));
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
  const cm = window.locator('.cm-content');

  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect(tree).toBeActiveElement();
  await window.keyboard.press('F6'); // 侧栏 → 编辑器
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('Shift+F6'); // 编辑器 → 侧栏
  await expect(tree).toBeActiveElement();

  await window.getByRole('button', { name: OUTLINE }).click();
  await expect(tree).toBeHidden();
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await expect(window.locator('[data-workbench-part="sidebar"] [data-sidebar-view="explorer"] :focus')).toHaveCount(1);
});

// 第 272 轮:⇧⌘E(VSCode openViewContainer(id, true) → ViewPaneContainer.focus())与侧栏隐藏时的 ⌘0(FocusSideBarAction 先显示
// 再 viewlet.focus())同样回到上次获焦的视图;隐藏侧栏不清记录
test('⇧⌘E / 侧栏隐藏时 ⌘0 → 回到上次获焦的大纲树', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openDoc(window, workspaceRoot);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('outline.focus'));
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
  const cm = window.locator('.cm-content');
  const sidebar = window.locator('[data-workbench-part="sidebar"]');

  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(tree).toBeActiveElement();

  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+B');
  await expect(sidebar).toBeHidden();
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect(sidebar).toBeVisible();
  await expect(tree).toBeActiveElement();

  await window.keyboard.press('ControlOrMeta+Digit1');
  await window.keyboard.press('ControlOrMeta+B');
  await expect(sidebar).toBeHidden();
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(tree).toBeActiveElement();
});

// 第 273 轮 A1:侧栏隐藏期间大纲不解析,换了活动文档后显示侧栏的下一帧新文档大纲还在解析 —— 等解析完聚焦大纲树(VSCode
// outlinePane.focus() 等 _editorControlChangePromise 再 domFocus),不清记录、不改落文件树
test('侧栏隐藏期间换了活动文档 → ⇧⌘E / ⌘0 仍回到大纲树(新文档的)', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  writeFileSync(path.join(workspaceRoot, 'b.md'), '# Bee\n\n## Bee Two\n');
  writeFileSync(path.join(workspaceRoot, 'c.md'), '# Sea\n\n## Sea Two\n');
  await openDoc(window, workspaceRoot);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('outline.focus'));
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
  const cm = window.locator('.cm-content');
  const sidebar = window.locator('[data-workbench-part="sidebar"]');

  for (const [file, heading, key] of [
    ['b.md', 'Bee', 'ControlOrMeta+Shift+E'],
    ['c.md', 'Sea', 'ControlOrMeta+Digit0'],
  ] as const) {
    await window.keyboard.press('ControlOrMeta+Digit1');
    await expect(cm).toBeActiveElement();
    await window.keyboard.press('ControlOrMeta+B');
    await expect(sidebar).toBeHidden();
    await window.keyboard.press('ControlOrMeta+P');
    await pickerInput(window).fill(file);
    await expect(options(window).first()).toContainText(file);
    await window.keyboard.press('Enter');
    await expect(cm).toContainText(`# ${heading}`);
    await window.keyboard.press(key);
    await expect(sidebar).toBeVisible();
    await expect(tree.getByRole('treeitem', { name: heading, exact: true })).toBeVisible();
    await expect(tree).toBeActiveElement();
  }
});

// 第 274 轮 A1:同上路径但换到的文档没有标题 —— 解析完树被空状态替换、卸载,焦点回退文件树(确定无内容 → 文件树),不落 body
test('侧栏隐藏期间换到没有标题的 Markdown → ⇧⌘E 回退文件树', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  writeFileSync(path.join(workspaceRoot, 'n.md'), 'just body text\n');
  await openDoc(window, workspaceRoot);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('outline.focus'));
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeActiveElement({ timeout: 5_000 });
  const cm = window.locator('.cm-content');
  const sidebar = window.locator('[data-workbench-part="sidebar"]');

  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+B');
  await expect(sidebar).toBeHidden();
  await window.keyboard.press('ControlOrMeta+P');
  await pickerInput(window).fill('n.md');
  await expect(options(window).first()).toContainText('n.md');
  await window.keyboard.press('Enter');
  await expect(cm).toContainText('just body text');
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(sidebar).toBeVisible();
  await expect(tree).toHaveCount(0);
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await expect(window.locator('[data-workbench-part="sidebar"] [data-sidebar-view="explorer"] :focus')).toHaveCount(1);
});

test('大纲视图:折叠 / 过滤词按文档分别记(VSCode _treeStates)—— 换到同名标题的文档不受影响,换回时折叠恢复、过滤词清空', async ({
  window,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'a.md'), '# Proj\n\n## Install\n\n### Mac\n\nx\n\n## Usage\n\ny\n');
  writeFileSync(path.join(workspaceRoot, 'b.md'), '# Proj\n\n## Install\n\n### Linux\n\nz\n\n## Usage\n\nw\n');
  await openWorkspaceFile(window, ['a.md']);
  await expect(window.locator('.cm-content')).toContainText('Mac', { timeout: 10_000 });
  const header = window.getByRole('button', { name: OUTLINE });
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const install = tree.getByRole('treeitem', { name: 'Install', exact: true });
  await expect(install).toHaveAttribute('aria-expanded', 'true');
  await install.locator('span').first().click(); // 箭头:折叠
  await expect(install).toHaveAttribute('aria-expanded', 'false');
  const filter = window.getByRole('textbox', { name: FILTER });
  await filter.fill('Proj');

  await openWorkspaceFile(window, ['b.md']);
  await expect(window.locator('.cm-content')).toContainText('Linux', { timeout: 10_000 });
  await expect(filter).toHaveValue('');
  await expect(install).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('treeitem', { name: 'Linux', exact: true })).toBeVisible();

  await openWorkspaceFile(window, ['a.md']);
  await expect(window.locator('.cm-content')).toContainText('Mac', { timeout: 10_000 });
  await expect(install).toHaveAttribute('aria-expanded', 'false');
  await expect(tree.getByRole('treeitem', { name: 'Mac', exact: true })).toHaveCount(0);
  await expect(filter).toHaveValue('');
});

async function openNestedDoc(window: Page, workspaceRoot: string) {
  writeFileSync(path.join(workspaceRoot, 'nested.md'), '# Proj\n\n## Install\n\n### Mac\n\nx\n\n## Usage\n\ny\n');
  await openWorkspaceFile(window, ['nested.md']);
  await expect(window.locator('.cm-content')).toContainText('Mac', { timeout: 10_000 });
  const header = window.getByRole('button', { name: OUTLINE });
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  return { tree, node: (name: string) => tree.getByRole('treeitem', { name, exact: true }) };
}

// 第 160 轮 B2:VSCode 过滤开始时存视图状态并展开全部,过滤期间折叠当场生效,清空时恢复过滤前状态
test('大纲过滤期间折叠当场可见;清空过滤回到过滤前的折叠状态', async ({ window, workspaceRoot }) => {
  const { node } = await openNestedDoc(window, workspaceRoot);
  await expect(node('Install')).toHaveAttribute('aria-expanded', 'true');
  const filter = window.getByRole('textbox', { name: FILTER });
  await filter.fill('a'); // Install / Mac / Usage 命中
  await expect(node('Mac')).toBeVisible();
  await node('Install').locator('span').first().click(); // 箭头:折叠
  await expect(node('Install')).toHaveAttribute('aria-expanded', 'false');
  await expect(node('Mac')).toHaveCount(0);
  await filter.fill('');
  await expect(node('Install')).toHaveAttribute('aria-expanded', 'true'); // 过滤前是展开的
  await expect(node('Mac')).toBeVisible();
});

// 第 160 轮 B3:VSCode revealActiveElement → tree.reveal(item, 0.5) 展开祖先并选中
test('大纲跟随光标:光标进入折叠的节里 → 展开上级并选中该节', async ({ window, workspaceRoot }) => {
  const { node } = await openNestedDoc(window, workspaceRoot);
  await node('Install').locator('span').first().click();
  await expect(node('Install')).toHaveAttribute('aria-expanded', 'false');
  await window.locator('main .cm-line', { hasText: '### Mac' }).click();
  await expect(node('Install')).toHaveAttribute('aria-expanded', 'true');
  await expect(node('Mac')).toHaveAttribute('aria-selected', 'true');
});

// 第 160 轮 B4:大纲 reveal = NearTopIfOutsideViewport(视口内不滚,视口外滚到靠上);`@` 才居中
test('大纲单击:标题在视口内不滚动;视口外滚到靠上', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  const scroller = window.locator('main .cm-scroller').first();
  const filter = window.getByRole('textbox', { name: FILTER });
  await filter.fill('Section 5');
  const visibleHeading = window.locator('main .cm-line', { hasText: /^## Section 5$/ });
  expect(await inViewport(visibleHeading)).toBe(true);
  const before = await scroller.evaluate((el) => el.scrollTop);
  await tree.getByRole('treeitem', { name: 'Section 5', exact: true }).click();
  await expect.poll(() => activeLine(window)).toBe('## Section 5');
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);

  await filter.fill('Section 45');
  await tree.getByRole('treeitem', { name: 'Section 45', exact: true }).click();
  await expect.poll(() => activeLine(window)).toBe('## Section 45');
  const heading = window.locator('main .cm-line', { hasText: /^## Section 45$/ });
  // 靠上:标题顶到视口顶的距离 = max(5 行, 视口 20%),远小于居中时的半个视口
  await expect
    .poll(() =>
      heading.evaluate((el) => {
        const sc = el.closest('.cm-scroller')!.getBoundingClientRect();
        return (el.getBoundingClientRect().top - sc.top) / sc.height;
      }),
    )
    .toBeLessThan(0.35);
});

// 第 161 轮 A1 #1:标题在折叠区里 —— 此前按折叠占位行判断「在视口内」不滚,随后光标进折叠区展开,标题被推出视口
test('大纲单击折叠区里的标题:展开折叠并把标题滚进视口(靠上)', async ({ window, workspaceRoot }) => {
  await openDoc(window, workspaceRoot);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press(isMac ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft'); // 折叠「# Title」整节
  await expect(window.locator('main .cm-foldPlaceholder')).toHaveCount(1);
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  await window.getByRole('textbox', { name: FILTER }).fill('Section 40');
  await tree.getByRole('treeitem', { name: 'Section 40', exact: true }).click();
  await expect.poll(() => activeLine(window)).toBe('## Section 40');
  await expect(window.locator('main .cm-foldPlaceholder')).toHaveCount(0);
  const heading = window.locator('main .cm-line', { hasText: /^## Section 40$/ });
  await expect.poll(() => inViewport(heading)).toBe(true);
  expect(
    await heading.evaluate((el) => {
      const sc = el.closest('.cm-scroller')!.getBoundingClientRect();
      return (el.getBoundingClientRect().top - sc.top) / sc.height;
    }),
  ).toBeLessThan(0.35);
});

test('popout 子窗里 ⇧⌘O:选择器画在子窗,Enter 跳转子窗的编辑器', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ws-'));
  writeFileSync(path.join(ws, 'main-file.ts'), 'export const main = 1;\n');
  writeFileSync(path.join(ws, 'notes.md'), DOC);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const roots = (page: Page) => page.locator('[data-editor-panel-root]');
    await openTreeItem(win, /^main-file\.ts$/);
    await expect(roots(win).first().locator('.cm-content')).toContainText('export const main', { timeout: 10_000 });
    await roots(win).first().locator('.cm-content').click();
    await win.keyboard.press('ControlOrMeta+Backslash');
    await expect(roots(win)).toHaveCount(2, { timeout: 10_000 });
    await openTreeItem(win, /^notes\.md$/);
    await expect(roots(win).nth(1).locator('.cm-content')).toContainText('Section 1', { timeout: 10_000 });
    await roots(win).nth(1).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
    await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
    const child = app.windows().find((w) => w !== win)!;
    await child.waitForLoadState('domcontentloaded');
    for (const page of [win, child]) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    }
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('popout=1'))?.focus();
    });
    const childCm = roots(child).locator('.cm-content');
    await expect(childCm).toContainText('Section 1', { timeout: 10_000 });
    await childCm.click();

    await child.keyboard.press('ControlOrMeta+Shift+O');
    await expect(dialog(child)).toBeVisible({ timeout: 10_000 });
    await expect(dialog(win)).toHaveCount(0);
    await expect(pickerInput(child)).toHaveValue('@');
    await child.keyboard.type('Section 33');
    await expect(options(child).first()).toContainText('## Section 33');
    await child.keyboard.press('Enter');
    await expect(dialog(child)).toHaveCount(0);
    await expect.poll(() => activeLine(child, roots(child))).toBe('## Section 33');
  } finally {
    await closeDiscardingUnsaved(app).catch(() => undefined);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 312 轮 B1:lezer 把「表格 + 紧接 `---`」当 setext 标题(micromark / markdown-it / GitHub 是表格 + 分隔线)→ 源码大纲多一个
// 假标题;编辑 / 预览按「第几个标题」对应 Milkdown 标题节点,点 Beta 落到 Gamma、光标在 Gamma 时加粗 Beta
test('表格下一行直接是 `---`:大纲无假标题;编辑模式点 Beta / Gamma 跳到对应标题,当前节加粗正确', async ({ window, workspaceRoot }) => {
  const doc = ['# Title', '', '## Alpha', '', '| a | b |', '|---|---|', '| 1 | 2 |', '---', '', '## Beta', '', 'beta body', '', '## Gamma', '', 'gamma body', ''];
  writeFileSync(path.join(workspaceRoot, 'README.md'), doc.join('\n'));
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('gamma body', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const names = () => tree.getByRole('treeitem').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  await expect.poll(names).toEqual(['Title', 'Alpha', 'Beta', 'Gamma']);

  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator('.ProseMirror h2')).toHaveCount(3, { timeout: 10_000 });
  const selectionHeading = () =>
    window.evaluate(() => document.getSelection()?.anchorNode?.parentElement?.closest('h1, h2')?.textContent ?? null);
  const current = () => tree.locator('[role="treeitem"][data-current]').getAttribute('aria-label', { timeout: 2_000 }).catch(() => null);
  for (const name of ['Beta', 'Gamma', 'Alpha']) {
    const item = tree.getByRole('treeitem', { name, exact: true });
    await item.click();
    await window.keyboard.press('Enter');
    await expect.poll(selectionHeading).toBe(name);
    await expect.poll(current).toBe(name);
  }

  // ⇧⌘O 同样按对应标题跳转
  await window.keyboard.press('ControlOrMeta+Shift+O');
  await expect(pickerInput(window)).toHaveValue('@');
  await expect(options(window)).toHaveCount(4);
  await window.keyboard.type('Gamma');
  await expect(options(window).first()).toContainText('## Gamma');
  await window.keyboard.press('Enter');
  await expect(dialog(window)).toHaveCount(0);
  await expect.poll(selectionHeading).toBe('Gamma');
});

// 第 312 轮 B2:VSCode documentSymbolsTree compareByName = Intl.Collator(undefined, { numeric: true }) 比较 `## 名称`,打平按位置
test('大纲「排序依据：名称」与 VSCode 一致:同级里浅的标题在前、数字按数值、区分大小写', async ({ window, workspaceRoot }) => {
  const doc = ['# Root', '### alpha', '## zeta', '## B', '## b', '## Item 10', '## Item 9'];
  writeFileSync(path.join(workspaceRoot, 'README.md'), doc.join('\n\n'));
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('Item 9', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const section = window.locator('[data-sidebar-view="outline"]');
  const tree = section.getByRole('tree', { name: OUTLINE });
  const names = () => tree.getByRole('treeitem').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  await expect.poll(names).toEqual(['Root', 'alpha', 'zeta', 'B', 'b', 'Item 10', 'Item 9']);
  await section.getByRole('button', { name: /^(更多操作|More Actions|기타 작업)…$/ }).click();
  await window.getByRole('menuitemradio', { name: /^(排序依据：名称|Sort By: Name|정렬 기준: 이름)$/ }).click();
  await expect.poll(names).toEqual(['Root', 'b', 'B', 'Item 9', 'Item 10', 'zeta', 'alpha']);
});

// 第 313 轮 A1:表体行照 micromark gfm-table —— 缩进 ≥ 4 的行结束表格(此前被吞成表格行,`## x` 从大纲消失);`===` 是表格行
// (此前被切出成段落,其后表格行 + `---` 成了假标题)
test('表格后接缩进 `    ---` / `===`:大纲与编辑模式的标题一致,点击跳到对应标题', async ({ window, workspaceRoot }) => {
  const doc = ['# Title', '', '| a |', '|---|', '    ---', 'x', '---', '', '| b |', '|---|', '===', '| 3 |', '---', '', '## End', ''];
  writeFileSync(path.join(workspaceRoot, 'README.md'), doc.join('\n'));
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('## End', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const names = () => tree.getByRole('treeitem').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  await expect.poll(names).toEqual(['Title', 'x', 'End']);

  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  // 只有表头的表格(`| a |` + `|---|`)锁源码模式:确认「仍然切换」后才进编辑模式
  await window.getByRole('dialog').getByRole('button', { name: /^(仍然切换|Switch anyway|그래도 전환)$/ }).click();
  await expect(window.locator('.ProseMirror h2')).toHaveCount(2, { timeout: 10_000 });
  const selectionHeading = () =>
    window.evaluate(() => document.getSelection()?.anchorNode?.parentElement?.closest('h1, h2')?.textContent ?? null);
  for (const name of ['x', 'End']) {
    await tree.getByRole('treeitem', { name, exact: true }).click();
    await window.keyboard.press('Enter');
    await expect.poll(selectionHeading).toBe(name);
  }
});

// 第 314 轮:lezer 的 setext 下划线行不带容器标记节点,此前其 `>` 被算进名称(大纲「y >」、⇧⌘O「# y >」;micromark / VSCode 为 y)
test('引用里的 setext 标题:大纲与 ⇧⌘O 的名称不含下划线行的 `>`', async ({ window, workspaceRoot }) => {
  const doc = ['# Title', '', '> y', '> ===', '', '> > z', '> > ---', '', 'end text', ''];
  writeFileSync(path.join(workspaceRoot, 'README.md'), doc.join('\n'));
  await openWorkspaceFile(window, ['README.md']);
  await expect(window.locator('.cm-content')).toContainText('end text', { timeout: 10_000 });
  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  const names = () => tree.getByRole('treeitem').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  await expect.poll(names).toEqual(['Title', 'y', 'z']);
  await window.keyboard.press('ControlOrMeta+Shift+O');
  await expect(pickerInput(window)).toHaveValue('@');
  await expect(options(window)).toHaveCount(3);
  await expect(options(window).nth(1)).toContainText('# y');
  await expect(options(window).nth(1)).not.toContainText('>');
  await expect(options(window).nth(2)).not.toContainText('>');
});

// 第 313 轮 A1:源码模式的标题折叠(lang-markdown headerIndent 按语法树的标题)与大纲同一块结构
test('源码模式:表格后接 `---` 的表头行只折叠表格本身(不收起后面的正文);`$$` 里的 `# x` 没有折叠标记', async ({ window, workspaceRoot }) => {
  const doc = ['| a |', '|---|', '| 1 |', '---', 'after text', '', '# B', '', '$$', '# x', '$$', 'math tail', ''];
  writeFileSync(path.join(workspaceRoot, 'README.md'), doc.join('\n'));
  await openWorkspaceFile(window, ['README.md']);
  const content = window.locator('.cm-content');
  await expect(content).toContainText('math tail', { timeout: 10_000 });
  // 有折叠标记的行号:折叠栏只为有标记的行放元素(第 0 个是测宽用的 spacer),按纵坐标对到 .cm-line
  const markedLines = () =>
    window.evaluate(() => {
      const lines = [...document.querySelectorAll('.cm-content .cm-line')].map((el) => el.getBoundingClientRect().top);
      return [...document.querySelectorAll('.cm-foldGutter .cm-gutterElement')]
        .slice(1)
        .filter((el) => el.querySelector('span'))
        .map((el) => lines.findIndex((top) => Math.abs(top - el.getBoundingClientRect().top) < 2) + 1);
    });
  // 表格(1)、`# B`(7);`$$` 公式块(9)本身不可折叠(3093bc514,VSCode isFoldableToken 不含 math_block),里面的 `# x`(10)也没有
  await expect.poll(markedLines).toEqual([1, 7]);

  await window.locator('.cm-foldGutter .cm-gutterElement').nth(1).locator('span').click();
  await expect(window.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect(content).not.toContainText('| 1 |');
  await expect(content).toContainText('after text');
  await expect(window.locator('.cm-line', { hasText: /^---$/ })).toHaveCount(1);
});
