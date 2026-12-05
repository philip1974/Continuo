// 选择器的快速导航与焦点(VSCode):Quick Open 文件模式下 ⌘P / ⇧⌘P 选中下一 / 上一项、松开 ⌘ 打开(⌘P ⌘P 松手 = 上一个编辑器);
// `:` 模式下 ⌘P 切回文件搜索;命令面板开着再按 ⇧⌘P 不关;点选择器留白 / 从行拖出松开后键盘仍有效(容器获焦交回搜索框)。
// 用真实按键(焦点在搜索框),不用 document 派发。BDD: src/__tests__/picker-shared/
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { commandPaletteInput, quickOpenInput } from './helpers/palette';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const options = (win: Page) => win.locator('.wm-modal-content [role=option]');
// 活动编辑器的标题栏(同 quick-open-switch-editor)
const activeTab = (win: Page) => win.locator('header').first();

async function openQuickOpenByKey(win: Page): Promise<void> {
  await win.keyboard.press('ControlOrMeta+p');
  await expect(quickOpenInput(win)).toBeFocused({ timeout: 5_000 });
}

test('⌘P ⌘P 松开 ⌘ → 回到上一个编辑器;⇧⌘P 选中上一项、不切到命令面板', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(activeTab(window)).toContainText('b.ts');

  await window.keyboard.down(MOD);
  await window.keyboard.press('p');
  await expect(quickOpenInput(window)).toBeFocused({ timeout: 5_000 });
  await expect(options(window).nth(1)).toContainText('a.ts');
  await window.keyboard.press('p');
  await expect(options(window).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(quickOpenInput(window)).toBeVisible();
  await window.keyboard.up(MOD);
  await expect(quickOpenInput(window)).toHaveCount(0);
  await expect(activeTab(window)).toContainText('a.ts');

  // ⇧⌘P:从首行到末行(循环),不打开命令面板;松开 ⇧ 时 ⌘ 仍按着不打开,松开 ⌘ 才打开
  await openQuickOpenByKey(window);
  const count = await options(window).count();
  await window.keyboard.down(MOD);
  await window.keyboard.down('Shift');
  await window.keyboard.press('P');
  await window.keyboard.up('Shift');
  await expect(options(window).nth(count - 1)).toHaveAttribute('aria-selected', 'true');
  await expect(commandPaletteInput(window)).toHaveCount(0);
  await expect(quickOpenInput(window)).toBeVisible();
  const lastName = (await options(window).nth(count - 1).locator('span').first().textContent())!.trim();
  await window.keyboard.up(MOD);
  await expect(quickOpenInput(window)).toHaveCount(0);
  await expect(activeTab(window)).toContainText(lastName);
});

// 真实切走应用在 e2e 里不可靠(会碰到其它窗口 / 系统),同 hotkey-menu-suppression / files-auto-save 派发窗口 blur 模拟失焦
test('⌘P ⌘P 后窗口失焦(切到别的应用、在外面松开 ⌘)→ 回来松开 ⌘ 不打开,面板仍开着', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(activeTab(window)).toContainText('b.ts');

  await window.keyboard.down(MOD);
  await window.keyboard.press('p');
  await expect(quickOpenInput(window)).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('p');
  await expect(options(window).nth(1)).toHaveAttribute('aria-selected', 'true');
  await window.evaluate(() => globalThis.dispatchEvent(new FocusEvent('blur')));
  await window.keyboard.up(MOD);
  // 多一次按键往返,确认松开 ⌘ 没有关闭面板(关闭是同步的,在这之前已生效)
  await window.keyboard.type('zz');
  await expect(quickOpenInput(window)).toHaveValue('zz');
  await expect(activeTab(window)).toContainText('b.ts');
});

test('`:` 模式下 ⌘P 切回文件搜索(保留冒号后的文字),不关闭', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await openQuickOpenByKey(window);
  await window.keyboard.type(':b');
  await window.keyboard.press('ControlOrMeta+p');
  await expect(quickOpenInput(window)).toHaveValue('b');
  await expect(options(window).first()).toContainText('b.ts');
  await expect(activeTab(window)).toContainText('a.ts');
});

test('命令面板开着再按 ⇧⌘P → 保持打开,输入不丢', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']); // 工作台就绪
  await window.keyboard.press('ControlOrMeta+Shift+p');
  await expect(commandPaletteInput(window)).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('zz');
  await window.keyboard.press('ControlOrMeta+Shift+p');
  await expect(commandPaletteInput(window)).toBeVisible();
  await expect(commandPaletteInput(window)).toHaveValue('zz');
});

test('点列表顶部留白 / 从行拖出松开 / 点命令面板输入框四周留白 → 焦点回到搜索框,↓ 与输入照常', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await openQuickOpenByKey(window);
  const input = quickOpenInput(window);
  await expect(options(window).nth(1)).toBeVisible();

  // 列表顶部 4px 留白(滚动容器 py-1)
  const first = (await options(window).first().boundingBox())!;
  await window.mouse.click(first.x + first.width / 2, first.y - 2);
  await expect(input).toBeFocused();
  await window.keyboard.press('ArrowDown');
  await expect(options(window).nth(1)).toHaveAttribute('aria-selected', 'true');

  // 在行上按下、拖到行外(输入框所在区域的留白)松开:不触发打开
  const row = (await options(window).nth(0).boundingBox())!;
  const inputBox = (await input.boundingBox())!;
  await window.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
  await window.mouse.down();
  await window.mouse.move(inputBox.x + inputBox.width / 2, inputBox.y - 4, { steps: 4 });
  await window.mouse.up();
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await window.keyboard.press('ArrowDown');
  await expect(options(window).nth(2)).toHaveAttribute('aria-selected', 'true');
  await window.keyboard.type('b');
  await expect(input).toHaveValue('b');
  await window.keyboard.press('Escape');
  await expect(input).toHaveCount(0);

  // 命令面板:点输入框四周留白
  await window.keyboard.press('ControlOrMeta+Shift+p');
  const palette = commandPaletteInput(window);
  await expect(palette).toBeFocused({ timeout: 5_000 });
  const box = (await palette.boundingBox())!;
  await window.mouse.click(box.x + box.width / 2, box.y - 4);
  await expect(palette).toBeFocused();
  await window.keyboard.type('qq');
  await expect(palette).toHaveValue('qq');
});
