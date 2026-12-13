// mac:代码编辑器 / 输入框里 ⇧F10(VSCode editor.action.showContextMenu)→ main 在光标处弹原生编辑菜单。
// Playwright 看不到原生菜单:同 edit-context-menu.spec,在 main 里把 Menu.prototype.popup 换成记录器(不真正弹出),
// 记下菜单项与弹出参数。光标滚出视口时先滚进来再弹。BDD: src/__tests__/edit-context-menu/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton } from './helpers/editor';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';

test.skip(process.platform !== 'darwin', '只在 mac 由应用接管(其它平台 Chromium 原生把 ⇧F10 变成 contextmenu)');

interface Popup {
  readonly windowId: number | undefined;
  readonly x: number | undefined;
  readonly y: number | undefined;
  readonly items: string[];
  /** role 项的可用性(role 小写)。 */
  readonly enabled: Record<string, boolean>;
}

async function recordMenus(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    const g = globalThis as { __kbMenuPopups?: unknown[] };
    g.__kbMenuPopups = [];
    Menu.prototype.popup = function (this: Electron.Menu, opts?: Electron.PopupOptions) {
      g.__kbMenuPopups!.push({
        windowId: opts?.window?.id,
        x: opts?.x,
        y: opts?.y,
        items: this.items.map((i) => (i.id && !/^\d+$/.test(i.id) ? i.id : (i.role ?? i.type))),
        enabled: Object.fromEntries(this.items.filter((i) => i.role).map((i) => [i.role, i.enabled])),
      });
    };
  });
}

const popups = (app: ElectronApplication) =>
  app.evaluate(() => ((globalThis as { __kbMenuPopups?: unknown[] }).__kbMenuPopups ?? []) as Popup[]);

async function openATs(window: Page): Promise<void> {
  await expect(window.locator('[data-workbench-part="sidebar"] [role="treeitem"]').first()).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+KeyP');
  await window.keyboard.type('a.ts');
  await expect(window.getByRole('option').filter({ hasText: 'a.ts' }).first()).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Enter');
  await expect(window.locator('.cm-content')).toBeFocused({ timeout: 10_000 });
}

test('代码编辑器里 ⇧F10 → 编辑器菜单弹在光标左下角(带编辑器项与剪切 / 复制 / 粘贴)', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await openATs(window);
  await window.keyboard.press('End');
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  const caret = await window.evaluate(() => {
    const r = document.querySelector('.cm-cursor-primary, .cm-cursor')!.getBoundingClientRect();
    return { x: r.left, y: r.bottom };
  });
  const mainId = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  expect(popup!.windowId).toBe(mainId);
  expect(Math.abs(popup!.x! - caret.x)).toBeLessThanOrEqual(3);
  expect(Math.abs(popup!.y! - caret.y)).toBeLessThanOrEqual(3);
  // 与右键同一份编辑器菜单(TS:转到定义在最前;没有「全选」)
  expect(popup!.items).toEqual([
    'editor.action.revealDefinition',
    'separator',
    'editor.action.changeAll',
    'separator',
    'cut',
    'copy',
    'paste',
    'separator',
    'workbench.action.showCommands',
  ]);
  // 焦点与文本不受影响
  await expect(window.locator('.cm-content')).toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText('export const a = 1;');
});

// 第 307 轮 B 组:此前空选区 ⇧F10 的剪切 / 复制置灰,同一位置右键可用;VSCode 空选区剪切 / 复制作用于整行(emptySelectionClipboard)
test('代码编辑器空选区 ⇧F10:剪切 / 复制可用(同右键),执行菜单「复制」得光标所在整行', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await openATs(window);
  await window.keyboard.press('End');
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  expect(popup!.enabled).toEqual({ cut: true, copy: true, paste: true });
  // 菜单「复制」是 role copy(= 该窗口 webContents.copy()),记录器不真弹菜单 → 直接执行
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText('sentinel'));
  await electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id!)!.webContents.copy(), popup!.windowId);
  await expect.poll(() => electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe('export const a = 1;\n');
});

test('输入框(命令面板)里 ⇧F10 → 普通编辑菜单(撤销 / 重做 / ─ / 剪切 / 复制 / 粘贴 / ─ / 全选)', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('abc');
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  expect(popup!.items).toEqual(['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectall']);
  await expect(commandPaletteInput(window)).toBeFocused();
});

test('代码编辑器查找框里 ⇧F10 → 输入框自己的编辑菜单(撤销 / 重做 / … / 全选),不是代码编辑器菜单(VSCode showContextMenu 只在 textInputFocus)', async ({
  window,
  electronApp,
}) => {
  await recordMenus(electronApp);
  await openATs(window);
  await window.keyboard.press('ControlOrMeta+KeyF');
  const search = window.locator('.cm-search [name="search"]');
  await expect(search).toBeFocused();
  await window.keyboard.type('const');
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  expect(popup!.items).toEqual(['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectall']);
  await expect(search).toBeFocused();
});

test('Markdown 编辑模式正文里 ⇧F10 → 普通编辑菜单但没有撤销 / 重做(ProseMirror 自有撤销栈;VSCode 只对 input / textarea 加)', async ({
  window,
  electronApp,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'notes.md'), '# Title\n\nbody text\n');
  await recordMenus(electronApp);
  await window.locator('text=notes.md').first().click();
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror[contenteditable="true"]');
  await expect(pm).toContainText('body text', { timeout: 10_000 });
  await pm.getByText('body text').click();
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  expect(popup!.items).toEqual(['cut', 'copy', 'paste', 'separator', 'selectall']);
});

test('光标滚出视口时 ⇧F10:先把光标滚进来,菜单弹在光标附近(不在窗口顶 / 底边)', async ({ window, electronApp }) => {
  await recordMenus(electronApp);
  await openATs(window);
  // 造一个长文档,光标留在最后一行,再把视口滚到顶部(光标滚出视口)
  for (let i = 0; i < 80; i += 1) await window.keyboard.press('Enter');
  await window.keyboard.type('// caret');
  // 输入后 CodeMirror 在后续测量帧里还会把光标滚进视口(延迟 scrollIntoView),会把刚设的 0 拉回:每次轮询都设 0,
  // 等两帧再读,直到滚动位置停在 0
  await expect
    .poll(() =>
      window.evaluate(async () => {
        const scroller = document.querySelector('.cm-scroller')!;
        scroller.scrollTop = 0;
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        return scroller.scrollTop;
      }),
    )
    .toBe(0);
  await window.keyboard.press('Shift+F10');
  await expect.poll(async () => (await popups(electronApp)).length).toBe(1);
  const [popup] = await popups(electronApp);
  const caret = await window.evaluate(() => {
    const scroller = document.querySelector('.cm-scroller')!.getBoundingClientRect();
    const r = document.querySelector('.cm-cursor-primary, .cm-cursor')!.getBoundingClientRect();
    return { x: r.left, y: r.bottom, inView: r.top >= scroller.top && r.bottom <= scroller.bottom };
  });
  expect(caret.inView).toBe(true);
  expect(Math.abs(popup!.x! - caret.x)).toBeLessThanOrEqual(3);
  expect(Math.abs(popup!.y! - caret.y)).toBeLessThanOrEqual(3);
  await expect(window.locator('.cm-content')).toBeFocused();
});

