// 关闭弹窗 / tab 后、Explorer 双击文件后焦点归属(VSCode 同款),可直接继续打字。
// BDD: src/__tests__/focus-after-close/、src/__tests__/editor-focus-on-open/
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { DOCK_POPOUT, EDITOR_TABS } from './helpers/editor';
import { COMMAND_LIST, commandPaletteInput, openQuickOpen, quickOpenInput, ROW_SELECTED } from './helpers/palette';

test('焦点在编辑器 → ⌘P 打开 Quick Open → Esc → 焦点回编辑器,可直接键入', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await cm.click();
  await expect(cm).toBeFocused();

  await openQuickOpen(window);
  await expect(quickOpenInput(window)).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('Escape');
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);

  await expect(cm).toBeFocused();
  await window.keyboard.type('esc-back');
  await expect(cm).toContainText('esc-back');
});

test('三个 tab、焦点在编辑器 → ⌘W 关活动 tab → 直接键入进入新的活动 tab', async ({ window }) => {
  await window.locator('text=README.md').first().dblclick();
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  await window.locator('text=b.ts').first().dblclick();
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(tabs).toHaveCount(3, { timeout: 10_000 });
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const b', { timeout: 10_000 });
  await cm.click();

  await window.keyboard.press('ControlOrMeta+w');
  await expect(tabs).toHaveCount(2, { timeout: 5_000 });

  const editable = window.locator('.cm-content, .ProseMirror').first();
  await expect(editable).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('after-close');
  await expect(editable).toContainText('after-close');
});

test('Explorer 双击文件 → 焦点进编辑器,可直接键入(单击预览焦点仍留在树里)', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('dbl');
  await expect(cm).toContainText('dbl');
});

/** 只用键盘:⌘P 按名字打开文件。 */
async function quickOpenByKeyboard(window: Page, name: string): Promise<void> {
  await expect(window.locator('text=src').first()).toBeVisible({ timeout: 10_000 }); // 工作台与工作区已就绪
  await window.keyboard.press('ControlOrMeta+p');
  await expect(quickOpenInput(window)).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type(name);
  await expect(window.getByRole('option').filter({ hasText: name }).first()).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Enter');
}

test('只用键盘:⌘W 关掉组 1 最后一个 tab、最近使用的组是空组 3 → 焦点在空组 3,不掉到 body;随后按键仍生效', async ({ window }) => {
  await quickOpenByKeyboard(window, 'a.ts');
  const cm = window.locator('[data-editor-group-id="editor"] .cm-content');
  await expect(cm).toBeFocused({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+\\'); // 拆到组 2
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2, { timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+3'); // 新建空组 3 并聚焦
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(3, { timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+1');
  await expect(cm).toBeFocused({ timeout: 5_000 });

  await window.keyboard.press('ControlOrMeta+w');
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2, { timeout: 5_000 });
  const emptyGroup = window.locator('[data-editor-panel-root]:not(:has(.cm-content))');
  await expect(emptyGroup).toBeFocused({ timeout: 5_000 });
  await window.waitForTimeout(300); // 焦点不随后被 dock 移除组面板冲掉
  await expect(emptyGroup).toBeFocused();

  // 随后的 ⌘W 作用于空组 3(关掉它),焦点进组 2 的 a.ts,接着键入进入它
  await window.keyboard.press('ControlOrMeta+w');
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(1, { timeout: 5_000 });
  const left = window.locator('[data-editor-panel-root] .cm-content');
  await expect(left).toBeFocused({ timeout: 5_000 });
  await window.keyboard.type('kbd');
  await expect(left).toContainText('kbd');
});

const editorGroups = (p: Page) => p.locator('[data-editor-panel-root]');

/** 主窗组 1 a.ts、组 2 b.ts 弹出到子窗;返回子窗页面。 */
async function popOutSecondGroup(electronApp: ElectronApplication, window: Page): Promise<Page> {
  await quickOpenByKeyboard(window, 'a.ts');
  await expect(editorGroups(window).first().locator('.cm-content')).toBeFocused({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+\\'); // 拆到组 2(焦点进组 2)
  await expect(editorGroups(window)).toHaveCount(2, { timeout: 5_000 });
  await quickOpenByKeyboard(window, 'b.ts');
  await expect(editorGroups(window).nth(1).locator('.cm-content')).toContainText('export const b', { timeout: 10_000 });
  await editorGroups(window).nth(1).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(editorGroups(child).locator('.cm-content')).toContainText('export const b', { timeout: 10_000 });
  return child;
}

// 第一百零三轮:最近使用的组在 popout 子窗时,此前焦点交给子窗的编辑器(子窗未激活)、主窗焦点掉 body,键入丢失
async function closeMainGroupWhileMruInPopout({ electronApp, window }: { electronApp: ElectronApplication; window: Page }): Promise<void> {
  const child = await popOutSecondGroup(electronApp, window);
  const childCm = editorGroups(child).locator('.cm-content');
  // 在子窗用一下(成为最近使用的组),再回主窗组 1
  await child.bringToFront();
  await childCm.click();
  await window.bringToFront();
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('popout=1'))?.focus());
  const mainCm = editorGroups(window).locator('.cm-content');
  await mainCm.click();
  await expect(mainCm).toBeFocused();

  await window.keyboard.press('ControlOrMeta+w');
  await expect(editorGroups(window)).toHaveCount(0, { timeout: 5_000 });
  await expect(window.locator('[data-dock-empty]')).toBeFocused({ timeout: 5_000 });
  await window.waitForTimeout(300); // 不随后被冲掉
  await expect(window.locator('[data-dock-empty]')).toBeFocused();
  await window.keyboard.type('QQ');
  await expect(childCm).not.toContainText('QQ');
}

// 第一百零四轮:子窗里关掉该组最后一个 tab、子窗随之关闭 → 此前等子窗的活动面板(子窗没了,等不到),主窗焦点停 body、键入丢失。
// VSCode auxiliaryEditorPart doRemoveLastGroup:激活并聚焦最近使用的组
async function closeLastTabInPopout({ electronApp, window }: { electronApp: ElectronApplication; window: Page }): Promise<void> {
  const child = await popOutSecondGroup(electronApp, window);
  await child.bringToFront();
  await editorGroups(child).locator('.cm-content').click();
  // 子窗组里是 a.ts(⌘\ 拆分时带过来)与 b.ts:⌘W 两次关光
  const childTabs = child.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(childTabs).toHaveCount(2);
  await child.keyboard.press('ControlOrMeta+w');
  await expect(childTabs).toHaveCount(1, { timeout: 5_000 });
  await expect(editorGroups(child).locator('.cm-content')).toBeFocused({ timeout: 5_000 });
  await child.keyboard.press('ControlOrMeta+w');
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(1);
  const mainCm = editorGroups(window).locator('.cm-content');
  await expect(mainCm).toBeFocused({ timeout: 5_000 });
  await window.waitForTimeout(300); // 不随后被冲掉
  await expect(mainCm).toBeFocused();
  await window.keyboard.type('ZZ');
  await expect(mainCm).toContainText('ZZexport const a');
}

test('popout:⌘W 关掉主窗组里最后一个 tab、最近使用的组在子窗 → 焦点留在主窗(空态),不进子窗的编辑器', closeMainGroupWhileMruInPopout);

// 第 271 轮 A1-B:⇧⌘E 回编辑器按触发窗口取组(VSCode 按活动窗口的编辑器部件);此前用全局活动组(在子窗),主窗焦点留在树里
test('popout:用过子窗编辑器后回主窗树,⇧⌘E → 焦点回主窗编辑器', async ({ electronApp, window }) => {
  const child = await popOutSecondGroup(electronApp, window);
  await child.bringToFront();
  await editorGroups(child).locator('.cm-content').click();
  await window.bringToFront();
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('popout=1'))?.focus());
  await window.locator('text=src').first().click();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(editorGroups(window).locator('.cm-content')).toBeFocused({ timeout: 5_000 });
});
test('popout:子窗里 ⌘W 关掉该组最后一个 tab(子窗随之关闭)→ 焦点回主窗最近使用的组的编辑器,可直接键入', closeLastTabInPopout);

// 第一百零四轮:被关的组等 220ms 关闭动画后才从 dock 移除,此前按 30 帧限时,高刷新率 / 不限帧率下帧数先耗尽 → 焦点停 body
test.describe('不限帧率(--disable-gpu-vsync --disable-frame-rate-limit)', () => {
  test.use({ launchArgs: ['--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  test('popout:⌘W 关掉主窗组里最后一个 tab、最近使用的组在子窗 → 焦点留在主窗(空态)', closeMainGroupWhileMruInPopout);
  test('popout:子窗里 ⌘W 关掉该组最后一个 tab → 焦点回主窗编辑器', closeLastTabInPopout);
});

test('只用键盘:命令面板切换 Markdown 编辑 / 源码 / 预览模式 → 焦点进入新视图,随后键入进入它', async ({ window }) => {
  await quickOpenByKeyboard(window, 'README.md');
  const runCommand = async (title: string): Promise<void> => {
    await window.keyboard.press('ControlOrMeta+Shift+p');
    await expect(commandPaletteInput(window)).toBeFocused({ timeout: 5_000 });
    await window.keyboard.type(title); // 非英文界面也按英文原名匹配(行里附英文原名)
    const option = window.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').filter({ hasText: title });
    await expect(option).toHaveCount(1, { timeout: 5_000 });
    // 模糊匹配的排序不保证它在第一行:↓ 移到它
    for (let i = 0; i < 20 && !ROW_SELECTED.test((await option.getAttribute('class')) ?? ''); i += 1) {
      await window.keyboard.press('ArrowDown');
    }
    await expect(option).toHaveClass(ROW_SELECTED);
    await window.keyboard.press('Enter');
    await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  };
  const pm = window.locator('[data-editor-panel-root] .ProseMirror');
  const cm = window.locator('[data-editor-panel-root] .cm-content');

  await runCommand('Switch to Edit Mode');
  await expect(pm).toBeFocused({ timeout: 10_000 });
  await window.keyboard.type('E');
  await expect(pm).toContainText('E');

  await runCommand('Switch to Source Mode');
  await expect(cm).toBeFocused({ timeout: 10_000 });
  await window.keyboard.type('S');
  await expect(cm).toContainText('S');

  await runCommand('Switch to Preview Mode');
  await expect(pm).toBeFocused({ timeout: 10_000 });
  await runCommand('Switch to Edit Mode');
  await expect(pm).toBeFocused({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('Z');
  await expect(pm).toContainText('Z');
});
