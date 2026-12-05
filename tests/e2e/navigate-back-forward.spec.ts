// 后退 / 前进(VSCode workbench.action.navigateBack / navigateForward;mac ⌃- / ⌃⇧-,Windows / Linux Alt+← / Alt+→):
// ⌘P 换文件后回到原文件原光标再前进;⌃G 跳远后回到原行;后退后新导航清掉前进部分。
// BDD: src/__tests__/editor-navigation-history/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { QUICK_OPEN_SEARCH } from './helpers/palette';
import { editorTab, editorTabItem } from './helpers/editor';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const isMac = process.platform === 'darwin';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const FORWARD = isMac ? 'Control+Shift+Minus' : 'Alt+ArrowRight';
const LINES = Array.from({ length: 400 }, (_, i) => `const line${i + 1} = ${i + 1};`);

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui98c-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui98c-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'big.ts'), LINES.join('\n'));
  writeFileSync(path.join(ws, 'other.ts'), 'export const other = 1;\n');
  writeFileSync(path.join(ws, 'third.ts'), 'export const third = 3;\n');
  writeFileSync(path.join(ws, 'lat.txt'), Buffer.from('ligne un\nligne deux caf\xe9\n', 'latin1'));
  writeFileSync(path.join(ws, 'utf.txt'), 'plain utf8\n');
  mkdirSync(path.join(ws, 'dir'));
  writeFileSync(path.join(ws, 'dir', 'inner.ts'), 'export const inner = 1;\n');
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
  // 点在首行:默认点元素中心会落到第 215 / 400 行(.cm-content 是整篇文档高),与首行相距 ≥ 10 行,
  // 随后的 ⌘Home 让栈上多出一条「点击处」(VSCode 同:光标移动 ≥ 10 行即新记),栈底不再是首行
  await win.locator('.cm-content').click({ position: { x: 4, y: 4 } });
  await win.keyboard.press('ControlOrMeta+Home');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
  return win;
}

/** ⌘P 打开文件。 */
async function quickOpen(win: Page, name: string): Promise<void> {
  await win.keyboard.press('ControlOrMeta+p');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toBeVisible();
  await input.fill(name);
  await expect(win.getByRole('option', { name: new RegExp(name.replace('.', '\\.')) }).first()).toBeVisible();
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
}

/** ⌃G 跳到第 line 行。 */
async function gotoLine(win: Page, line: number): Promise<void> {
  await win.keyboard.press('Control+g');
  const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toHaveValue(':');
  await win.keyboard.type(String(line));
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect(win.locator('.cm-activeLine')).toHaveText(`const line${line} = ${line};`);
}

test('⌘P 换文件后 ⌃- 回到原文件的原光标,⌃⇧- 再前进;编辑器获焦', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await gotoLine(win, 120);
  await quickOpen(win, 'other.ts');
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');

  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line120 = 120;');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line120 = 120;');
  await expect(win.locator('.cm-content')).toBeActiveElement();

  await win.keyboard.press(FORWARD);
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await expect(win.locator('.cm-content')).toBeActiveElement();
});

// 资源管理器获焦按 ⌃⇧-:只前进。headless-tree expandAllFeature 预设的 Control+Shift+Minus(递归折叠选中文件夹)已关 ——
// 此前一键两动作:文件夹被折叠 + 编辑器前进。
test('资源管理器获焦时 ⌃⇧- 只前进,不折叠选中的文件夹', async () => {
  test.skip(!isMac, '⌃⇧- 是 mac 的前进键');
  test.setTimeout(90_000);
  const win = await launch();
  await quickOpen(win, 'other.ts');
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;');

  await win.getByRole('treeitem', { name: 'dir' }).click();
  await expect(win.getByRole('treeitem', { name: 'dir' })).toHaveAttribute('aria-expanded', 'true');
  await expect(win.getByRole('treeitem', { name: 'dir' })).toBeFocused();
  await win.keyboard.press(FORWARD);
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await expect(win.getByRole('treeitem', { name: 'dir' })).toHaveAttribute('aria-expanded', 'true');
  await expect(win.getByRole('treeitem', { name: /^inner\.ts/ })).toBeVisible();
});

// VSCode 换编辑器时记下新活动编辑器当前的选区(EditorPane.getSelection,视图状态已恢复):⌘P 切回后台 tab 后不动光标就关掉,
// ⌃- 回到它仍是原来的光标(此前只记文件 → 重新打开落在第 1 行)
test('⌘P 切回后台 tab(光标在第 120 行)后直接 ⌘W 关掉 → ⌃- 重新打开并回到第 120 行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await gotoLine(win, 120);
  await quickOpen(win, 'other.ts');
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await quickOpen(win, 'big.ts');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line120 = 120;');
  await win.keyboard.press('ControlOrMeta+w');
  await expect(editorTab(win, 'big.ts')).toHaveCount(0);
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');

  await win.keyboard.press(BACK);
  await expect(editorTab(win, 'big.ts')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(win.locator('.cm-activeLine')).toHaveText('const line120 = 120;');
  await expect(win.locator('.cm-content')).toBeActiveElement();
});

test('⌃G 跳远后 ⌃- 回到原行,⌃⇧- 回到跳转目标;小幅移动不记', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await gotoLine(win, 300);
  // 小幅移动(< 10 行)只更新当前这条
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('ArrowDown');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line302 = 302;');

  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
  await expect(win.locator('.cm-content')).toBeActiveElement();
  await win.keyboard.press(FORWARD);
  await expect(win.locator('.cm-activeLine')).toHaveText('const line302 = 302;');
  // 栈顶再前进:不动
  await win.keyboard.press(FORWARD);
  await expect(win.locator('.cm-activeLine')).toHaveText('const line302 = 302;');
});

test('后退后再打开别的文件 → 前进部分清掉', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await quickOpen(win, 'other.ts');
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;');
  await quickOpen(win, 'third.ts');
  await expect(win.locator('.cm-content')).toContainText('export const third = 3;');
  await win.keyboard.press(FORWARD);
  // 没有前进部分:仍在 third.ts
  await win.waitForTimeout(300);
  await expect(win.locator('.cm-content')).toContainText('export const third = 3;');
  // 后退依次回到 big.ts,再往前没有了(other.ts 已不在栈上 —— 被新导航截掉)
  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;');
  await win.keyboard.press(BACK);
  await win.waitForTimeout(300);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;');
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
});

const encodingPick = (win: Page, id: string) => win.locator(`.wm-modal-content [data-encoding-pick="${id}"]`);
const OPEN_FAILED = /(打开失败|Failed to open|열기 실패)/;

/** ⌘P 打开当前活动的文件 name(已打开 → 切过去)后 ⌘W 关掉它。 */
async function closeFile(win: Page, name: string): Promise<void> {
  await quickOpen(win, name);
  await expect(editorTab(win, name)).toHaveAttribute('aria-selected', 'true');
  await win.keyboard.press('ControlOrMeta+w');
  await expect(editorTab(win, name)).toHaveCount(0);
}

// 回到已关闭的非 UTF-8 文件(BDD: src/__tests__/editor-navigation-history/):打开时选过的编码随导航记录保留(VSCode 导航记录的
// EditorInput 带 preferredEncoding),按它重开;没有记录(打开时还是 UTF-8)→ 同资源管理器打开:弹编码选择器。此前两种都只弹
// 不带文件名的「打开失败」提示。
test('⌘P `lat.txt:2` 选 Windows 1252 → 换文件 → 关掉 lat.txt → ⌃- 按 Windows 1252 重开并回到第 2 行,不弹选择器', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+p');
  await win.keyboard.type('lat.txt:2');
  await expect(win.getByRole('option')).toHaveCount(1);
  await win.keyboard.press('Enter');
  await expect(encodingPick(win, 'windows1252')).toBeVisible({ timeout: 10_000 });
  await encodingPick(win, 'windows1252').click();
  await expect(win.locator('.cm-activeLine')).toHaveText('ligne deux café', { timeout: 10_000 });
  await quickOpen(win, 'other.ts');
  // 点后台 tab 的 ×(活动编辑器仍是 other.ts,栈:… lat.txt@2, other.ts)
  const latTab = editorTabItem(win, 'lat.txt');
  await latTab.hover();
  await latTab.locator('.wm-tab-nav-item__close').click();
  await expect(editorTab(win, 'lat.txt')).toHaveCount(0);
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');

  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-activeLine')).toHaveText('ligne deux café', { timeout: 10_000 });
  await expect(win.locator('footer [data-statusbar-encoding]')).toHaveText('Windows 1252');
  await expect(encodingPick(win, 'windows1252')).toHaveCount(0);
  await expect(win.getByText(OPEN_FAILED)).toHaveCount(0);
});

test('关闭时还是 UTF-8、之后被改成 Latin-1 的文件 → ⌃- 弹编码选择器(带文件名),选定后按该编码打开', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const ws = dirs.at(-1)!;
  await quickOpen(win, 'utf.txt');
  await expect(win.locator('.cm-content')).toContainText('plain utf8');
  await quickOpen(win, 'other.ts');
  await closeFile(win, 'utf.txt');
  writeFileSync(path.join(ws, 'utf.txt'), Buffer.from('d\xe9j\xe0 latin\n', 'latin1'));

  await win.keyboard.press(BACK);
  await expect(encodingPick(win, 'windows1252')).toBeVisible({ timeout: 10_000 });
  await expect(win.locator('.wm-modal-content input')).toHaveAttribute('placeholder', /utf\.txt/);
  await expect(win.getByText(OPEN_FAILED)).toHaveCount(0);
  await encodingPick(win, 'windows1252').click();
  await expect(win.locator('.cm-content')).toContainText('déjà latin', { timeout: 10_000 });
  await expect(win.locator('footer [data-statusbar-encoding]')).toHaveText('Windows 1252');
});

// 第 289 轮(VSCode justifiesNewNavigationEntry:相近但来源是 JUMP / NAVIGATION 也新记)
test('⌃G 跳到相距 < 10 行的第 6 行 → ⌃- 回到第 1 行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await gotoLine(win, 6);
  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-activeLine')).toHaveText('const line1 = 1;');
});

// 第 289 轮(VSCode 编辑器释放时从导航栈 remove):关掉的无标题文件不留在栈里,后退不白按一次
test('big.ts → ⌘N 无标题 → ⌘P other.ts → 关掉无标题 → ⌃- 一次回到 big.ts', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+n');
  const untitled = /^(Untitled-1|无标题-1|제목 없음-1)/;
  await expect(editorTab(win, untitled)).toHaveAttribute('aria-selected', 'true');
  await quickOpen(win, 'other.ts');
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  const tab = editorTabItem(win, untitled);
  await tab.hover();
  await tab.locator('.wm-tab-nav-item__close').click();
  await expect(editorTab(win, untitled)).toHaveCount(0);

  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;', { timeout: 10_000 });
});

// 第 289 轮(VSCode onDidFilesChange gotDeleted → remove):已关闭的文件被外部删除 → 从栈剔除,后退直接回到更早的文件
test('big.ts → other.ts → third.ts → 关掉 other.ts → 外部删除 other.ts → ⌃- 回到 big.ts,不提示打开失败', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const ws = dirs.at(-1)!;
  await quickOpen(win, 'other.ts');
  await quickOpen(win, 'third.ts');
  await expect(win.locator('.cm-content')).toContainText('export const third = 3;');
  const otherTab = editorTabItem(win, 'other.ts');
  await otherTab.hover();
  await otherTab.locator('.wm-tab-nav-item__close').click();
  await expect(editorTab(win, 'other.ts')).toHaveCount(0);
  rmSync(path.join(ws, 'other.ts'));
  // 文件监听报告 + 500ms 复查确认删除
  await win.waitForTimeout(2_000);

  await win.keyboard.press(BACK);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;', { timeout: 10_000 });
  await expect(win.getByText(OPEN_FAILED)).toHaveCount(0);
});

// 第 300 轮 B 组:批量关闭先关非活动的、最后关活动的(VSCode editorGroupView doCloseEditors)—— 关掉活动 tab 后按最近使用接替的
// 同批 tab 不再被临时激活、记进导航历史(此前第一次后退落到没去过的 third.ts)。
test('big.ts → other.ts → third.ts → 点 other.ts → 在 big.ts 右键「关闭其他」→ ⌃- 第一次回到 other.ts', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await quickOpen(win, 'other.ts');
  await quickOpen(win, 'third.ts');
  await expect(win.locator('.cm-content')).toContainText('export const third = 3;');
  await editorTab(win, 'other.ts').click();
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await editorTab(win, 'big.ts').click({ button: 'right' });
  await win.getByRole('menuitem', { name: /^(关闭其他|Close Others|기타 항목 닫기)$/ }).click();
  await expect(editorTab(win, 'other.ts')).toHaveCount(0);
  await expect(editorTab(win, 'third.ts')).toHaveCount(0);
  await expect(win.locator('.cm-content')).toContainText('const line1 = 1;');

  await win.keyboard.press(BACK);
  await expect(editorTab(win, 'other.ts')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(win.locator('.cm-content')).toContainText('export const other = 1;');
  await expect(editorTab(win, 'third.ts')).toHaveCount(0);
});
