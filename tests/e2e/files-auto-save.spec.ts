// 自动保存可配置(BDD: src/__tests__/files-auto-save/,对照 VSCode files.autoSave / files.autoSaveDelay):
// 1. 默认行为不变:Markdown 停手 2 秒自动写盘,代码不自动保存
// 2. Markdown 覆盖关 + files.autoSave = off → .md 不写盘
// 3. afterDelay → .ts 停手后自动写盘
// 4. onFocusChange → 切到另一 tab / 焦点进终端时保存
// 5. onWindowChange → 切 tab / 进终端不保存,窗口失焦时保存;popout 子窗的编辑器在子窗失焦时保存
// 6. 文件 → 自动保存(勾选项)/ 命令面板「切换自动保存」
// 7. 打开自动保存时立即保存已有的脏文件(命令切换 / 设置页修改;多窗口各自保存),不等延迟 / 失焦
// 8. onFocusChange 下 ⌘W 关闭脏 tab 不弹框、直接保存;onWindowChange 在 macOS 照常弹框
// 判断保存完成:磁盘出现内容且未保存标记消失(只看磁盘可能早于 markSaved,见 cdb8df29)。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import {
  DOCK_POPOUT,
  EDITOR_UNSAVED_CHANGES_SELECTOR,
  editorTab,
  TERMINAL_INPUT,
  TERMINAL_PANEL_TAB,
} from './helpers/editor';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';
import { EDITOR_TAB, openSettingsTab } from './helpers/settings';
import { EXPLORER_TRASH } from './helpers/explorer';
import type { AppMenuE2eHook, MenuSnapshotItem } from '../../electron/main/app-menu-e2e';

const TOGGLE_AUTO_SAVE = 'workbench.action.toggleAutoSave';

async function setSetting(window: Page, id: string, value: string | number | boolean): Promise<void> {
  await window.evaluate(({ id, value }) => globalThis.__continuoTest!.setSettingValue(id, value), { id, value });
}

const getSetting = (window: Page, id: string): Promise<unknown> =>
  window.evaluate((id) => globalThis.__continuoTest!.getSettingValue(id), id);

const disk = (root: string, rel: string): Promise<string> => readFile(path.join(root, rel), 'utf8');

/** 打开 src 下的文件(资源管理器单击;预览已关,每个文件各占一个 tab)。 */
async function openSrcFile(window: Page, name: string): Promise<void> {
  await window.locator(`text=${name}`).first().click();
  await expect(window.locator('header').first()).toContainText(name, { timeout: 10_000 });
}

/** 在活动代码编辑器末尾输入(真实键盘,焦点在编辑器里)。 */
async function typeInEditor(window: Page, text: string): Promise<void> {
  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(text);
}

async function expectSaved(window: Page, root: string, rel: string, text: string): Promise<void> {
  await expect(async () => expect(await disk(root, rel)).toContain(text)).toPass({ timeout: 8_000 });
  await expect(editorTab(window, path.basename(rel)).locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0, {
    timeout: 5_000,
  });
}

/** 打开终端(切换终端命令:在编辑器旁边 / 下方显示终端面板),等终端输入框就绪。 */
async function openTerminal(window: Page): Promise<void> {
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.terminal.toggleTerminal'));
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT }).first()).toBeAttached({ timeout: 15_000 });
}

/** 焦点进终端:点终端的 dock 页签(与编辑器同组时切过去),再聚焦其输入框。 */
async function focusTerminal(window: Page): Promise<void> {
  await window.getByRole('tab', { name: TERMINAL_PANEL_TAB }).first().click();
  const term = window.getByRole('textbox', { name: TERMINAL_INPUT }).first();
  await expect(term).toBeAttached({ timeout: 15_000 });
  await term.focus();
  await expect(term).toBeActiveElement();
}

/** 关掉 Playwright 的焦点模拟(否则页面总以为自己有焦点、收不到真实的窗口失焦)。 */
async function realFocus(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

/** 记录 page 的 window blur 次数(验证走的是真实窗口失焦)。 */
async function countBlurs(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const g = globalThis as { __e2eBlurs?: number };
    g.__e2eBlurs = 0;
    globalThis.addEventListener('blur', () => {
      g.__e2eBlurs = (g.__e2eBlurs ?? 0) + 1;
    });
  });
  return () => page.evaluate(() => (globalThis as { __e2eBlurs?: number }).__e2eBlurs ?? 0);
}

const focusWindow = (app: ElectronApplication, popout: boolean): Promise<void> =>
  app.evaluate(({ BrowserWindow }, popout) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('popout=1') === popout)
      ?.focus();
  }, popout);

/**
 * 让 page 所在窗口失焦:realSwitch 做真实的窗口切换(关掉焦点模拟后);应用不在前台、系统不给焦点时(并发跑 / 用户正在用
 * 别的应用)3 秒内收不到 blur → 退回在该窗口派发同一个 window blur 事件(编辑器监听的就是它)。
 */
async function blurWindowOf(page: Page, realSwitch: () => Promise<void>): Promise<void> {
  await realFocus(page);
  const blurs = await countBlurs(page);
  await realSwitch();
  try {
    await expect.poll(blurs, { timeout: 3_000 }).toBeGreaterThan(0);
  } catch {
    await page.evaluate(() => globalThis.dispatchEvent(new FocusEvent('blur')));
  }
}

/** 主窗失焦:聚焦主窗后另开一个小窗口并聚焦它。 */
async function blurMainWindow(app: ElectronApplication, window: Page): Promise<void> {
  await blurWindowOf(window, async () => {
    await focusWindow(app, false);
    await window.waitForTimeout(300);
    await app.evaluate(({ BrowserWindow }) => {
      const other = new BrowserWindow({ width: 240, height: 120, show: true });
      other.focus();
      setTimeout(() => other.destroy(), 2_000);
    });
  });
}

const menuSnapshot = (app: ElectronApplication): Promise<MenuSnapshotItem[]> =>
  app.evaluate(() => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.snapshot());

function findPath(items: readonly MenuSnapshotItem[], id: string, prefix: number[] = []): number[] | null {
  for (const [i, m] of items.entries()) {
    if (m.id === id) return [...prefix, i];
    const sub = m.submenu ? findPath(m.submenu, id, [...prefix, i]) : null;
    if (sub) return sub;
  }
  return null;
}

function itemAt(items: readonly MenuSnapshotItem[], p: readonly number[]): MenuSnapshotItem {
  let list = items;
  let item: MenuSnapshotItem | undefined;
  for (const i of p) {
    item = list[i];
    list = item?.submenu ?? [];
  }
  return item!;
}

async function autoSaveMenuChecked(app: ElectronApplication): Promise<boolean | undefined> {
  const items = await menuSnapshot(app);
  return itemAt(items, findPath(items, TOGGLE_AUTO_SAVE)!).checked;
}

test.beforeEach(async ({ window }) => {
  await waitForTestHooks(window);
  await setSetting(window, 'workbench.editor.enablePreview', false);
  await window.locator('text=src').first().click();
});

test('默认:Markdown 停手 2 秒自动写盘,代码不自动保存', async ({ window, workspaceRoot }) => {
  expect((await getSetting(window, 'files.autoSave')) ?? 'off').toBe('off');
  await window.locator('text=README.md').first().click();
  const mdId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  await window.evaluate((id) => globalThis.__continuoTest!.setEditorContent(id as string, '# md auto\n'), mdId);
  await expectSaved(window, workspaceRoot, 'README.md', '# md auto');

  await openSrcFile(window, 'a.ts');
  await typeInEditor(window, ' // typed');
  await window.waitForTimeout(3_000); // > Markdown 的 2 秒 / files.autoSaveDelay 的 1 秒
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
  await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
});

test('Markdown 覆盖关 + files.autoSave = off:.md 不写盘', async ({ window, workspaceRoot }) => {
  await setSetting(window, 'autoSave.markdown.enabled', false);
  await setSetting(window, 'autoSave.delayMs', 500);
  await window.locator('text=README.md').first().click();
  const mdId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  await window.evaluate((id) => globalThis.__continuoTest!.setEditorContent(id as string, '# not saved\n'), mdId);
  await window.waitForTimeout(2_500);
  expect(await disk(workspaceRoot, 'README.md')).toBe('# Test Workspace\n');
});

test('afterDelay:.ts 停手 files.autoSaveDelay 后自动写盘', async ({ window, workspaceRoot }) => {
  await setSetting(window, 'files.autoSave', 'afterDelay');
  await setSetting(window, 'files.autoSaveDelay', 300);
  await openSrcFile(window, 'a.ts');
  await typeInEditor(window, ' // after delay');
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// after delay');
});

// 第 231 轮 B2:VSCode 计时器到点再查模式,关掉后不保存。此前关掉时排队中的保存被立即写盘。
test('afterDelay 排队中切换自动保存(→ off):不写盘,仍脏', async ({ window, workspaceRoot }) => {
  await setSetting(window, 'files.autoSave', 'afterDelay');
  await setSetting(window, 'files.autoSaveDelay', 5_000);
  await openSrcFile(window, 'a.ts');
  await typeInEditor(window, ' // queued');
  await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), TOGGLE_AUTO_SAVE);
  // 切回默认 off = 删掉覆盖(不留等于默认值的覆盖)
  await expect.poll(() => getSetting(window, 'files.autoSave')).toBeUndefined();
  await window.waitForTimeout(5_500); // 立即写盘与原计时器到点都不得发生
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
  await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
});

test('onFocusChange:不按延迟保存;切到另一 tab、焦点进终端时保存', async ({ window, workspaceRoot }) => {
  await setSetting(window, 'files.autoSave', 'onFocusChange');
  await openTerminal(window);
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // focus a');
  await window.waitForTimeout(1_500);
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');

  // 切到同组另一个 tab → 保存被切走的 a.ts
  await editorTab(window, 'b.ts').click();
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// focus a');

  // 焦点进终端 → 保存 b.ts
  await typeInEditor(window, ' // focus b');
  await window.waitForTimeout(1_000);
  expect(await disk(workspaceRoot, 'src/b.ts')).toBe('export const b = 2;\n');
  await focusTerminal(window);
  await expectSaved(window, workspaceRoot, 'src/b.ts', '// focus b');
});

test('onFocusChange:⌘W 关闭脏 tab 不弹「是否保存」,直接保存后关闭(VSCode #108752)', async ({ window, workspaceRoot }) => {
  await setSetting(window, 'files.autoSave', 'onFocusChange');
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // closed with save');
  await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
  await window.keyboard.press('ControlOrMeta+w');
  await expect(editorTab(window, 'a.ts')).toHaveCount(0, { timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
  await expect(window.getByRole('dialog')).toHaveCount(0);
  expect(await disk(workspaceRoot, 'src/a.ts')).toContain('// closed with save');
});

test('onWindowChange:macOS 上 ⌘W 关闭脏 tab 照常弹「是否保存」,Windows / Linux 直接保存', async ({
  window,
  workspaceRoot,
}) => {
  await setSetting(window, 'files.autoSave', 'onWindowChange');
  await openSrcFile(window, 'a.ts');
  await typeInEditor(window, ' // window close');
  await window.keyboard.press('ControlOrMeta+w');
  if (process.platform === 'darwin') {
    const dialog = window.getByRole('alertdialog').or(window.getByRole('dialog'));
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
    await window.keyboard.press('Escape');
    await expect(editorTab(window, 'a.ts')).toHaveCount(1);
  } else {
    await expect(editorTab(window, 'a.ts')).toHaveCount(0, { timeout: 5_000 });
    expect(await disk(workspaceRoot, 'src/a.ts')).toContain('// window close');
  }
});

test('onWindowChange:切 tab / 进终端不保存,窗口失焦时保存(含后台 tab)', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await setSetting(window, 'files.autoSave', 'onWindowChange');
  await openTerminal(window);
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // window a');
  await editorTab(window, 'b.ts').click();
  await typeInEditor(window, ' // window b');
  await focusTerminal(window);
  await window.waitForTimeout(1_500);
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
  expect(await disk(workspaceRoot, 'src/b.ts')).toBe('export const b = 2;\n');

  await blurMainWindow(electronApp, window);
  await expectSaved(window, workspaceRoot, 'src/b.ts', '// window b');
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// window a');
});

test('onWindowChange:popout 子窗里的编辑器在子窗失焦时保存', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(120_000);
  await setSetting(window, 'files.autoSave', 'onWindowChange');
  const editors = (page: Page) => page.locator('[data-editor-panel-root]');
  await openSrcFile(window, 'a.ts');
  await editors(window).first().locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(editors(window)).toHaveCount(2, { timeout: 10_000 });
  await openSrcFile(window, 'b.ts');
  await expect(editors(window).nth(1).locator('.cm-content')).toContainText('export const b', { timeout: 10_000 });
  await editors(window)
    .nth(1)
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => electronApp.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  const childCm = editors(child).locator('.cm-content');
  await expect(childCm).toContainText('export const b', { timeout: 10_000 });

  // 子窗编辑器里的 b.ts 变脏(经 store 改内容,不牵动窗口焦点);onWindowChange 不按延迟保存
  const bId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  expect(bId).toMatch(/b\.ts$/);
  await window.evaluate(
    (id) => globalThis.__continuoTest!.setEditorContent(id!, 'export const b = 2;\n // popout b\n'),
    bId,
  );
  await expect(child.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
  await child.waitForTimeout(1_000);
  expect(await disk(workspaceRoot, 'src/b.ts')).toBe('export const b = 2;\n');

  // 子窗失焦(聚焦子窗后切回主窗)→ 子窗编辑器的 b.ts 保存
  for (const page of [window, child]) await realFocus(page);
  await blurWindowOf(child, async () => {
    await focusWindow(electronApp, true);
    await child.waitForTimeout(300);
    await focusWindow(electronApp, false);
  });
  await expect(async () => expect(await disk(workspaceRoot, 'src/b.ts')).toContain('// popout b')).toPass({ timeout: 8_000 });
  await expect(child.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0, { timeout: 5_000 });
});

test('文件 → 自动保存 勾选项与命令面板「切换自动保存」:off ↔ afterDelay,勾选跟随', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await expect.poll(() => autoSaveMenuChecked(electronApp)).toBe(false);

  // 点菜单项(与真实点击同一路径:sendMenuCommand → renderer 命令)
  const items = await menuSnapshot(electronApp);
  const p = findPath(items, TOGGLE_AUTO_SAVE)!;
  const winId = await electronApp.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('popout=1'))!.id,
  );
  await electronApp.evaluate(
    (_e, { p, winId }) => (globalThis as { __continuoAppMenu?: AppMenuE2eHook }).__continuoAppMenu!.click(p, winId),
    { p, winId },
  );
  await expect.poll(() => getSetting(window, 'files.autoSave')).toBe('afterDelay');
  await expect.poll(() => autoSaveMenuChecked(electronApp)).toBe(true);

  // 已开启:代码文件按默认 1 秒延迟自动写盘
  await openSrcFile(window, 'a.ts');
  await typeInEditor(window, ' // via menu');
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// via menu');

  // 命令面板切回 off
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Toggle Auto Save');
  await window.keyboard.press('Enter');
  // 切回默认 off = 删掉覆盖(不留等于默认值的覆盖)
  await expect.poll(() => getSetting(window, 'files.autoSave')).toBeUndefined();
  await expect.poll(() => autoSaveMenuChecked(electronApp)).toBe(false);
});

// 打开自动保存(VSCode onDidChangeAutoSaveConfiguration → saveAllDirtyAutoSaveables):已有的脏文件立即保存。
// files.autoSaveDelay 设成 60 秒:afterDelay 的延迟保存远在 expectSaved 的等待之外,只有「打开时立即保存」能写盘。
async function dirtyBoth(window: Page, root: string): Promise<void> {
  await setSetting(window, 'files.autoSaveDelay', 60_000);
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // dirty a');
  await editorTab(window, 'b.ts').click();
  await typeInEditor(window, ' // dirty b');
  await window.waitForTimeout(1_500);
  expect(await disk(root, 'src/a.ts')).toBe('export const a = 1;\n');
  expect(await disk(root, 'src/b.ts')).toBe('export const b = 2;\n');
}

test('打开自动保存(命令切换 off → afterDelay):活动与后台的脏文件立即写盘,不等延迟', async ({ window, workspaceRoot }) => {
  await dirtyBoth(window, workspaceRoot);
  await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), TOGGLE_AUTO_SAVE);
  await expect.poll(() => getSetting(window, 'files.autoSave')).toBe('afterDelay');
  await expectSaved(window, workspaceRoot, 'src/b.ts', '// dirty b');
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// dirty a');
});

test('打开自动保存(设置页改为「窗口改变时」):脏文件立即写盘,不等窗口失焦', async ({ window, workspaceRoot }) => {
  await dirtyBoth(window, workspaceRoot);
  await openSettingsTab(window, EDITOR_TAB);
  const onWindowChange = window
    .getByRole('radio', { name: /^(窗口改变时|On window change|창 변경 시)$/ })
    .first();
  await onWindowChange.scrollIntoViewIfNeeded();
  await onWindowChange.click();
  await expect.poll(() => getSetting(window, 'files.autoSave')).toBe('onWindowChange');
  await expect(async () => expect(await disk(workspaceRoot, 'src/a.ts')).toContain('// dirty a')).toPass({ timeout: 8_000 });
  await expect(async () => expect(await disk(workspaceRoot, 'src/b.ts')).toContain('// dirty b')).toPass({ timeout: 8_000 });
});

// 第 291 轮 B 组 2:VSCode 冲突 / 错误状态下 AUTO / FOCUS_CHANGE 原因的保存直接返回。此前每次激活新建 scheduler,失败去重从头开始
// 且仍脏就立即重新排队 → 不改内容只来回切 tab 就重试并重新弹失败提示。
test('afterDelay:活动 tab 自动保存失败(写保护)后不改内容来回切 tab,不重试、不再提示', async ({ window, workspaceRoot }) => {
  test.skip(process.platform === 'win32', 'chmod 444 在 Windows 只映射只读属性,由单测覆盖');
  test.setTimeout(90_000);
  const AUTOSAVE_FAILED = /Auto-save failed a\.ts|自动保存失败 a\.ts|자동 저장 실패 a\.ts/;
  const toast = window.locator('.toast__message', { hasText: AUTOSAVE_FAILED });
  await setSetting(window, 'files.autoSave', 'afterDelay');
  await setSetting(window, 'files.autoSaveDelay', 300);
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  const aPath = path.join(workspaceRoot, 'src/a.ts');
  await chmod(aPath, 0o444);
  try {
    await typeInEditor(window, ' // readonly');
    await expect(toast).toHaveCount(1, { timeout: 10_000 });
    await window.locator('.toast', { has: toast }).locator('.toast__dismiss').first().click();
    await expect(toast).toHaveCount(0);
    for (let i = 0; i < 3; i++) {
      await editorTab(window, 'b.ts').click();
      await window.waitForTimeout(500);
      await editorTab(window, 'a.ts').click();
      await window.waitForTimeout(800); // > 300ms 延迟
    }
    await expect(toast).toHaveCount(0);
    await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
  } finally {
    await chmod(aPath, 0o644);
  }
  // 外部状态变化(恢复写权限)后手动保存即可;之后照常
  await window.keyboard.press('ControlOrMeta+s');
  await expectSaved(window, workspaceRoot, 'src/a.ts', '// readonly');
});

// 第 291 轮 B 组 3:VSCode 关窗 / 退出前先以 AUTO 原因保存生效模式非 off 的脏文件(含后台;workingCopyBackupTracker
// onBeforeShutdownWithModified),只对仍脏的弹框。此前 onWindowChange 下切走的脏 tab 关窗时弹「是否保存」。
test('onWindowChange:切走的脏 tab 关主窗时直接保存,不弹「是否保存」', async ({ electronApp, window, workspaceRoot }) => {
  await setSetting(window, 'files.autoSave', 'onWindowChange');
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // closed by window');
  await editorTab(window, 'b.ts').click();
  await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
  // 原生确认框换成记录调用并答「取消」(下标 2);脏态上报是异步 IPC,等它到达 main
  await electronApp.evaluate(({ dialog }) => {
    const g = globalThis as unknown as { __dirtyCloseCalls?: number };
    g.__dirtyCloseCalls = 0;
    dialog.showMessageBox = (async () => {
      g.__dirtyCloseCalls = (g.__dirtyCloseCalls ?? 0) + 1;
      return { response: 2, checkboxChecked: false };
    }) as unknown as typeof dialog.showMessageBox;
  });
  await window.waitForTimeout(1_000);
  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await expect.poll(() => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), { timeout: 15_000 }).toBe(0);
  expect(await electronApp.evaluate(() => (globalThis as unknown as { __dirtyCloseCalls?: number }).__dirtyCloseCalls)).toBe(0);
  expect(await disk(workspaceRoot, 'src/a.ts')).toContain('// closed by window');
});

// 第 292 轮 A1 复审:删除确认开着的后台脏 tab 不由关窗 flush 自动保存 → 须即时列入关窗确认(此前第一次关窗无框无提示、
// 窗口不关);确认框里对它选了「不保存」后,即使删除确认随后取消(暂停解除)也不得把改动写盘(VSCode 问过用户后只撤销不写盘)。
test('onWindowChange:后台脏 tab 删除确认开着时关窗第一次即弹框;期间取消删除、选「不保存」→ 不写盘', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await setSetting(window, 'files.autoSave', 'onWindowChange');
  await openSrcFile(window, 'a.ts');
  await openSrcFile(window, 'b.ts');
  await editorTab(window, 'a.ts').click();
  await typeInEditor(window, ' // discarded on close');
  await editorTab(window, 'b.ts').click();
  await expect(editorTab(window, 'a.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(1);
  // 资源管理器对 a.ts「移到废纸篓」:确认框开着(a.ts 自动保存暂停)
  await window.locator('[role=treeitem]').filter({ hasText: /^a\.ts$/ }).first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  const trashConfirm = window.getByRole('alertdialog');
  await expect(trashConfirm).toBeVisible({ timeout: 5_000 });
  // 原生「是否保存」框换成记录调用、挂起等测试作答;脏态上报是异步 IPC,等它到达 main
  await electronApp.evaluate(({ dialog }) => {
    const g = globalThis as unknown as { __dirtyCloseCalls?: number; __answerDirtyClose?: (r: unknown) => void };
    g.__dirtyCloseCalls = 0;
    dialog.showMessageBox = (() => {
      g.__dirtyCloseCalls = (g.__dirtyCloseCalls ?? 0) + 1;
      return new Promise((resolve) => {
        g.__answerDirtyClose = resolve;
      });
    }) as unknown as typeof dialog.showMessageBox;
  });
  await window.waitForTimeout(1_000);
  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  const calls = (): Promise<number | undefined> =>
    electronApp.evaluate(() => (globalThis as unknown as { __dirtyCloseCalls?: number }).__dirtyCloseCalls);
  await expect.poll(calls, { timeout: 5_000 }).toBe(1);
  // 框开着时取消删除(暂停解除,a.ts 此刻又符合关窗自动保存条件),再选「不保存」(下标 1)
  await window.keyboard.press('Escape');
  await expect(trashConfirm).toBeHidden();
  await window.waitForTimeout(500);
  await electronApp.evaluate(() => {
    (globalThis as unknown as { __answerDirtyClose?: (r: unknown) => void }).__answerDirtyClose?.({
      response: 1,
      checkboxChecked: false,
    });
  });
  await expect
    .poll(() => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), { timeout: 15_000 })
    .toBe(0);
  expect(await calls()).toBe(1);
  expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
});

test('打开自动保存:多窗口各自保存自己的脏文件', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await setSetting(window, 'files.autoSaveDelay', 60_000);
  const otherRoot = mkdtempSync(path.join(tmpdir(), 'autosave-multi-ws-'));
  mkdirSync(path.join(otherRoot, 'src'));
  writeFileSync(path.join(otherRoot, 'src', 'c.ts'), 'export const c = 3;\n');
  try {
    // 新窗口开另一个文件夹(e2e 下无应用菜单,走 macOS open-file 同款入口,见 fresh-window-reload-keeps-tabs)
    const newWindow = electronApp.waitForEvent('window');
    await electronApp.evaluate(({ app }, dir) => {
      app.emit('open-file', { preventDefault: () => {} }, dir);
    }, otherRoot);
    const other = await newWindow;
    await other.waitForLoadState('domcontentloaded');
    await waitForAppReady(other);
    await other.evaluate(() => globalThis.__continuoTest!.setSettingValue('workbench.editor.enablePreview', false));
    await other.locator('text=src').first().click();
    await openSrcFile(other, 'c.ts');
    await typeInEditor(other, ' // dirty c');

    await openSrcFile(window, 'a.ts');
    await typeInEditor(window, ' // dirty a');
    await window.waitForTimeout(1_500);
    expect(await disk(workspaceRoot, 'src/a.ts')).toBe('export const a = 1;\n');
    expect(await disk(otherRoot, 'src/c.ts')).toBe('export const c = 3;\n');

    // 在主窗打开自动保存:设置跨窗同步,两个窗口各自立即保存
    await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), TOGGLE_AUTO_SAVE);
    await expectSaved(window, workspaceRoot, 'src/a.ts', '// dirty a');
    await expect(async () => expect(await disk(otherRoot, 'src/c.ts')).toContain('// dirty c')).toPass({ timeout: 8_000 });
    await expect(editorTab(other, 'c.ts').locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0, { timeout: 5_000 });
  } finally {
    rmSync(otherRoot, { recursive: true, force: true });
  }
});
