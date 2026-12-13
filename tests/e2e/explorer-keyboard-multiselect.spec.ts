// 资源管理器键盘动作目标与树内查找筛选下的键盘导航(VSCode):
//   - 选中多于一项时键盘删除作用于选中集,即使焦点留在刚 ⌘ 单击取消选中的项上(explorerView getContext(true))
//   - 「筛选」模式下 ↓ / ⇧↓ 只在显示中的行间移动,被筛掉的行不进入选中(abstractTree FindFilter)
//   - Shift+单击的锚点被外部删除 → 改用焦点项或被点行作锚点(listWidget changeSelection)
//   - Shift+单击保留锚点所在连续段以外的已选项(listWidget changeSelection)
//   - 文件夹重命名输入框里的单击 / ⌘ 单击 / Shift+单击不折叠文件夹、不改选中(listWidget / abstractTree onViewPointer)
//   - ⇧↑ / ⇧↓:原焦点未选中时以它为起点开新选区,按住连续扩选(listCommands expandMultiSelection)
//   - 单击文件夹展开箭头只设焦点、切换展开,不改选中(abstractTree TreeNodeListMouseController.onViewPointer)
//   - ↑ / ↓ 等纯焦点移动后 Shift+单击的锚点在新焦点(listCommands navigate setAnchor)
// BDD: src/__tests__/explorer-tree/、src/__tests__/explorer-tree-find/
import { stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { confirmExplorerTrash, expandTreeItem, explorerTreeItem } from './helpers/explorer';

const FIND_INPUT = /^(键入以搜索|键入以筛选|Type to search|Type to filter|검색할 내용 입력|필터링할 내용 입력)$/;
const FILTER = /^(筛选|Filter|필터)$/;

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

// 关掉 CDP 焦点模拟:焦点断言反映真实的焦点落点
test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

test('⌘ 单击取消选中焦点项后按删除键 → 删的是选中集(a.ts、b.ts),不是焦点项 README.md', async ({ window, workspaceRoot }) => {
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await a.click();
  await b.click({ modifiers: ['ControlOrMeta'] });
  await readme.click({ modifiers: ['ControlOrMeta'] });
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await readme.click({ modifiers: ['ControlOrMeta'] });
  await expect(readme).toHaveAttribute('aria-selected', 'false');
  await expect(readme).toBeActiveElement();

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('a.ts');
  await expect(dialog).toContainText('b.ts');
  await expect(dialog).not.toContainText('README.md');
  await confirmExplorerTrash(window);

  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'src/a.ts'))).toBe(false);
    expect(await exists(path.join(workspaceRoot, 'src/b.ts'))).toBe(false);
  }).toPass({ timeout: 5_000 });
  expect(await exists(path.join(workspaceRoot, 'README.md'))).toBe(true);
});

test('⌘ 单击取消选中后锚点项被外部删除 → Shift+单击仍能选中(锚点改用焦点项或被点行,VSCode changeSelection)', async ({
  window,
  workspaceRoot,
}) => {
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  await a.click();
  await a.click({ modifiers: ['ControlOrMeta'] });
  await expect(a).toHaveAttribute('aria-selected', 'false');
  await unlink(path.join(workspaceRoot, 'src/a.ts'));
  await expect(window.getByRole('treeitem', { name: /^a\.ts$/ })).toHaveCount(0, { timeout: 10_000 });

  await b.click({ modifiers: ['Shift'] });
  await expect(b).toHaveAttribute('aria-selected', 'true');
});

test('单击 a.ts → ⌘ 单击 README.md → Shift+单击 b.ts → a.ts、b.ts、README.md 都选中(VSCode changeSelection)', async ({
  window,
}) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await a.click();
  await readme.click({ modifiers: ['ControlOrMeta'] });
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await b.click({ modifiers: ['Shift'] });
  await expect(b).toBeActiveElement();
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'true');
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-selected', 'false');
});

test('文件夹重命名框里单击 / ⌘ 单击 / Shift+单击 → 文件夹不折叠,选中不变,仍在重命名', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await a.click();
  await expect(a).toBeActiveElement();
  await window.keyboard.press('ArrowUp');
  await expect(src).toBeActiveElement();
  await window.keyboard.press('F2');
  const input = window.locator('[role=treeitem] input');
  await expect(input).toBeActiveElement({ timeout: 5_000 });

  for (const modifiers of [[], ['ControlOrMeta'], ['Shift']] as const) {
    await input.click({ modifiers: [...modifiers] });
    await window.waitForTimeout(100);
    await expect(src).toHaveAttribute('aria-expanded', 'true');
    await expect(a).toBeVisible();
    // ↑ 只移焦点(VSCode explorer 无 selectionNavigation):选中仍是单击的 a.ts
    await expect(src).toHaveAttribute('aria-selected', 'false');
    await expect(a).toHaveAttribute('aria-selected', 'true');
    await expect(input).toBeActiveElement();
  }
  await input.press('Escape');
  await expect(input).toBeHidden();
});

test('筛选模式下 ↓ / ⇧↓ 不落到被筛掉的行,看不见的 b.ts 不被选中', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await a.click();
  await expect(a).toBeActiveElement();

  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByRole('textbox', { name: FIND_INPUT });
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.pressSequentially('a.t');
  await window.getByRole('button', { name: FILTER }).click();
  await expect(window.getByRole('treeitem', { name: /^b\.ts$/ })).toHaveCount(0);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toHaveCount(0);

  await a.click();
  await expect(a).toBeActiveElement();
  // 焦点落到被筛掉的行后经库的 updateDomFocus 轮询与焦点修正才移到 src:按键后先等一会再断言,免得在修正前就判定通过
  const settle = () => window.waitForTimeout(300);
  await window.keyboard.press('ArrowDown');
  await settle();
  await expect(a).toBeActiveElement();
  await window.keyboard.press('Shift+ArrowDown');
  await settle();
  await expect(a).toBeActiveElement();

  // 关闭查找后被筛掉的行重新显示:b.ts 没有被选进来
  await window.keyboard.press('Escape');
  await expect(input).toBeHidden();
  const b = explorerTreeItem(window, /^b\.ts$/);
  await expect(b).toBeVisible();
  await expect(b).toHaveAttribute('aria-selected', 'false');
});

// 第 331 轮 B1:↓ 把焦点移出选区后 ⇧↓ 以原焦点为起点开新选区(VSCode expandMultiSelection,microsoft/vscode#352020)
test('单击 src → ↓ → ⇧↓:选中 a.ts、b.ts,不含 src;删除确认只列 a.ts、b.ts', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await expect(src).toBeActiveElement();
  await expect(src).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('ArrowDown');
  await expect(a).toBeActiveElement();
  await window.keyboard.press('Shift+ArrowDown');
  await expect(b).toBeActiveElement();
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-selected', 'false');

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('a.ts');
  await expect(dialog).toContainText('b.ts');
  await expect(dialog).not.toContainText("'src'");
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

// 第 332 轮 A1:↓ / ↑ 等纯焦点移动后锚点设到新焦点(VSCode listCommands navigate() 的 setAnchor;expandMultiSelection 不动锚点)
test('展开 src → ↓ → ⇧↓ → Shift+单击 README.md:选中 a.ts、b.ts、README.md,不含 src', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await expect(src).toBeActiveElement();
  await window.keyboard.press('ArrowDown');
  await expect(a).toBeActiveElement();
  await window.keyboard.press('Shift+ArrowDown');
  await expect(b).toBeActiveElement();
  await readme.click({ modifiers: ['Shift'] });
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-selected', 'false');
});

test('src 选中 → ↓ ↓ → Shift+单击 README.md:范围从 b.ts 起,a.ts 不选(src 在锚点连续段外保留,VSCode changeSelection)', async ({
  window,
}) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await expect(src).toBeActiveElement();
  await expect(src).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('ArrowDown');
  await expect(a).toBeActiveElement();
  await window.keyboard.press('ArrowDown');
  await expect(b).toBeActiveElement();
  await readme.click({ modifiers: ['Shift'] });
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-selected', 'true');
  await expect(a).toHaveAttribute('aria-selected', 'false');
});

test('筛选模式下 ↑ 把焦点移出选区后 ⇧↓:新选区从原焦点开始(src、a.ts),原选中的 b.ts 不再选中', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  await expect(b).toBeVisible({ timeout: 10_000 });
  await b.click();
  await expect(b).toBeActiveElement();

  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByRole('textbox', { name: FIND_INPUT });
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.pressSequentially('s');
  await window.getByRole('button', { name: FILTER }).click();
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toHaveCount(0);

  await b.click();
  await expect(b).toBeActiveElement();
  await window.keyboard.press('ArrowUp');
  await expect(a).toBeActiveElement();
  await window.keyboard.press('ArrowUp');
  await expect(src).toBeActiveElement();
  await window.keyboard.press('Shift+ArrowDown');
  await expect(a).toBeActiveElement();
  await expect(src).toHaveAttribute('aria-selected', 'true');
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'false');
});

// 第 331 轮 B2:按住 ⇧↓ 连续扩选(自动重复的 keydown 也处理)
test('按住 ⇧↓:从 src 连续扩选到 README.md', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await expect(explorerTreeItem(window, /^a\.ts$/)).toBeVisible({ timeout: 10_000 });
  await expect(src).toBeActiveElement();
  await window.keyboard.down('Shift');
  await window.keyboard.down('ArrowDown');
  // 再次 down 同一个键 = 自动重复(repeat: true)
  await window.keyboard.down('ArrowDown');
  await window.keyboard.down('ArrowDown');
  await window.keyboard.up('ArrowDown');
  await window.keyboard.up('Shift');
  await expect(readme).toBeActiveElement();
  await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(4);
});

// 第 331 轮 B3:单击文件夹展开箭头只设焦点、切换展开,不改选中(VSCode TreeNodeListMouseController.onViewPointer)
test('⌘ 多选 a.ts、README.md 后单击 src 的展开箭头:src 折叠 / 再展开,选中不变', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  const src = explorerTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  await a.click();
  await readme.click({ modifiers: ['ControlOrMeta'] });
  await expect(readme).toHaveAttribute('aria-selected', 'true');

  // 展开箭头是行的第一个子元素
  const twistie = src.locator(':scope > span').first();
  await twistie.click();
  await expect(src).toHaveAttribute('aria-expanded', 'false');
  await expect(src).toBeActiveElement();
  await expect(src).toHaveAttribute('aria-selected', 'false');
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await twistie.click();
  await expect(src).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-selected', 'false');
});

// 第 197 轮 B3 / B4:VSCode 资源管理器无 selectionNavigation —— ↓ 只移焦点、多选不丢,Delete 作用于选中集;
// Esc:有剪切项先取消剪切(filesExplorer.cancelCut),否则清除选中(list.clear)
test('⌘ 多选 a.ts、b.ts 后 ↓:仍两项选中;删除键删的是选中集', async ({ window, workspaceRoot }) => {
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  const b = explorerTreeItem(window, /^b\.ts$/);
  const readme = explorerTreeItem(window, /^README\.md$/);
  await a.click();
  await b.click({ modifiers: ['ControlOrMeta'] });
  await expect(b).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.press('ArrowDown');
  await expect(readme).toBeActiveElement();
  await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(2);
  await expect(a).toHaveAttribute('aria-selected', 'true');
  await expect(b).toHaveAttribute('aria-selected', 'true');

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('a.ts');
  await expect(dialog).toContainText('b.ts');
  await expect(dialog).not.toContainText('README.md');
  await confirmExplorerTrash(window);
  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'src/a.ts'))).toBe(false);
    expect(await exists(path.join(workspaceRoot, 'src/b.ts'))).toBe(false);
  }).toPass({ timeout: 5_000 });
  expect(await exists(path.join(workspaceRoot, 'README.md'))).toBe(true);
});

test('剪切后 Esc → 取消剪切(灰显去掉、粘贴不移动),选中不变;再按 Esc → 清除选中', async ({ window, workspaceRoot }) => {
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  await a.click();
  await expect(a).toBeActiveElement();
  await window.keyboard.press('ControlOrMeta+x');
  await expect(a).toHaveClass(/opacity-50/);
  await window.keyboard.press('Escape');
  await expect(a).not.toHaveClass(/opacity-50/);
  await expect(a).toHaveAttribute('aria-selected', 'true');
  // 剪贴板已空:在 README.md 上粘贴不移动 a.ts
  await explorerTreeItem(window, /^README\.md$/).click();
  await window.keyboard.press('ControlOrMeta+v');
  await window.waitForTimeout(300);
  expect(await exists(path.join(workspaceRoot, 'src/a.ts'))).toBe(true);
  expect(await exists(path.join(workspaceRoot, 'a.ts'))).toBe(false);
  await window.keyboard.press('Escape');
  await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(0);
});
