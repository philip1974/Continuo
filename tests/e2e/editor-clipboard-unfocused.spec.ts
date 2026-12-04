// 焦点已离开编辑器(编辑器 tab / 资源管理器树行 / 「是否保存」Modal 按钮)而 DOM 选区仍留在编辑区时,⌘C / ⌘X / ⌘V 与
// 「编辑 → 剪切 / 复制 / 粘贴」(菜单 role = webContents.cut / copy / paste)不作用于该编辑器:剪贴板与文档都不变(第 254 轮
// B 组;VSCode 编辑器剪贴板只在 hasTextFocus 时执行)。编辑器获焦时照常。见 src/__tests__/editor-clipboard/(第 6 条)。
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_CANCEL,
  EDITOR_MODE_EDIT,
  EDITOR_SAVE_CHANGES_TITLE,
  editorModeButton,
  editorTab,
  openWorkspaceFile,
} from './helpers/editor';
import { explorerTreeItem } from './helpers/explorer';

test.skip(process.platform !== 'darwin', '键位按 mac 写(⌘C / ⌘X / ⌘V)');

const CM = 'main .cm-content';
const PM = 'main .milkdown .ProseMirror';
const SENTINEL = 'sentinel-unfocused';

const readClip = (app: ElectronApplication): Promise<string> => app.evaluate(({ clipboard }) => clipboard.readText());
const setClip = (app: ElectronApplication, text: string): Promise<void> =>
  app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);

/** 应用菜单「编辑 → 剪切 / 复制 / 粘贴」的 role 实现(对主窗 webContents 原生执行)。 */
const menuEdit = (app: ElectronApplication, op: 'cut' | 'copy' | 'paste'): Promise<void> =>
  app.evaluate(({ BrowserWindow }, o) => {
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('popout=1'))!
      .webContents[o]();
  }, op);

/** DOM 选区仍在 selector 编辑区里、焦点不在(前提:否则用例不检验任何东西)。 */
async function expectSelectionLeftIn(window: Page, selector: string): Promise<void> {
  await expect
    .poll(() =>
      window.evaluate((sel) => {
        const root = document.querySelector(sel)!;
        const s = document.getSelection();
        return !!s && !s.isCollapsed && root.contains(s.anchorNode) && !root.contains(document.activeElement);
      }, selector),
    )
    .toBe(true);
}

/** 依次 ⌘C / ⌘X / ⌘V 与菜单剪切 / 复制 / 粘贴:剪贴板保持 SENTINEL,编辑区文字不变。 */
async function expectClipboardInert(app: ElectronApplication, window: Page, selector: string, text: string): Promise<void> {
  await setClip(app, SENTINEL);
  for (const key of ['Meta+KeyC', 'Meta+KeyX', 'Meta+KeyV']) await window.keyboard.press(key);
  for (const op of ['copy', 'cut', 'paste'] as const) await menuEdit(app, op);
  await window.waitForTimeout(300);
  expect(await readClip(app)).toBe(SENTINEL);
  await expect(window.locator(selector)).toHaveText(text);
}

async function selectCodeLine(window: Page): Promise<void> {
  await window.locator(CM).click();
  await window.keyboard.press('Meta+ArrowUp');
  await window.keyboard.press('Meta+ArrowLeft');
  await window.keyboard.press('Shift+Meta+ArrowRight');
}

test('代码编辑器:tab / 树行获焦时剪贴板与文档都不变;回到编辑器照常复制粘贴', async ({ electronApp, window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator(CM)).toContainText('export const a = 1;', { timeout: 10_000 });
  const line = 'export const a = 1;';

  await selectCodeLine(window);
  await editorTab(window, 'a.ts').focus();
  await expectSelectionLeftIn(window, CM);
  await expectClipboardInert(electronApp, window, CM, line);

  await selectCodeLine(window);
  await explorerTreeItem(window, /^src$/).focus();
  await expectSelectionLeftIn(window, CM);
  await expectClipboardInert(electronApp, window, CM, line);

  // 编辑器获焦:照常
  await selectCodeLine(window);
  await setClip(electronApp, SENTINEL);
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClip(electronApp)).toBe(line);
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('Meta+KeyV');
  await expect(window.locator(CM)).toContainText(`${line}${line}`);
});

test('「是否保存」Modal 打开时 ⌘V / 菜单粘贴不改背后的文档', async ({ electronApp, window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator(CM)).toContainText('export const a = 1;', { timeout: 10_000 });
  await window.locator(CM).click();
  await window.keyboard.press('Meta+ArrowDown');
  await window.keyboard.type('// dirty');
  await selectCodeLine(window);
  await window.keyboard.press('Meta+KeyW');
  const modal = window.locator('.wm-modal-content');
  await expect(modal.getByText(EDITOR_SAVE_CHANGES_TITLE)).toBeVisible({ timeout: 5_000 });
  await expectSelectionLeftIn(window, CM);
  await setClip(electronApp, 'PASTED');
  await window.keyboard.press('Meta+KeyV');
  await menuEdit(electronApp, 'paste');
  await window.waitForTimeout(300);
  await modal.getByRole('button', { name: EDITOR_CANCEL }).click();
  await expect(modal).toHaveCount(0);
  await expect(window.locator(CM)).toContainText('export const a = 1;');
  await expect(window.locator(CM)).toContainText('// dirty');
  await expect(window.locator(CM)).not.toContainText('PASTED');
});

test('Markdown 编辑模式:tab / 树行获焦时复制 / 剪切不取标题文字;回到编辑器照常', async ({ electronApp, window }) => {
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toContainText('Test Workspace', { timeout: 10_000 });
  const selectTitle = async (): Promise<void> => {
    await window.locator(`${PM} h1`).click();
    await window.evaluate((sel) => {
      const text = document.querySelector(`${sel} h1`)!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, text.textContent!.length);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    }, PM);
    await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('Test Workspace');
  };

  await selectTitle();
  await editorTab(window, 'README.md').focus();
  await expectSelectionLeftIn(window, PM);
  await expectClipboardInert(electronApp, window, PM, 'Test Workspace');

  await selectTitle();
  await explorerTreeItem(window, /^README\.md$/).focus();
  await expectSelectionLeftIn(window, PM);
  await expectClipboardInert(electronApp, window, PM, 'Test Workspace');

  // 编辑器获焦:照常
  await selectTitle();
  await setClip(electronApp, SENTINEL);
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClip(electronApp)).toContain('Test Workspace');
});
