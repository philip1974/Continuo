// 对话框(Modal)开着时从 Finder 拖文件进来:拖到遮罩上什么都不发生(VSCode 对话框遮挡层盖住工作台)——
// 背后的编辑器组不打开 / 拆组,资源管理器不导入写盘,窗口级 drop 不打开文件 / 不切换工作区。
// 以及确认框键盘(VSCode Dialog):← / → 在按钮间循环,macOS ⌘D =「不保存」。
// BDD: src/__tests__/design-system-modal/(拖放)、src/__tests__/os-file-drop/(对话框打开时)、src/__tests__/confirm-dialog/(键盘)。
// 真实 Finder 拖放 Playwright 驱动不了:<input type=file> 取得带磁盘路径的 File,构造 DataTransfer 派发(同 os-file-drop)。
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_CLOSE_A_TS, EDITOR_DONT_SAVE, EDITOR_SAVE, EDITOR_UNSAVED_CHANGES_SELECTOR, EDITOR_CANCEL } from './helpers/editor';
import { EXPLORER_TRASH } from './helpers/explorer';

let outside = '';
test.beforeEach(() => {
  outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-modal-drop-'));
  writeFileSync(path.join(outside, 'notes.txt'), 'NOTES FILE CONTENT\n');
});
test.afterEach(() => {
  rmSync(outside, { recursive: true, force: true });
});

/** 在页面坐标 at 处模拟 Finder 拖入并放下(事件派发给该点最上层的元素);target 'body' → 直接派发给 body(窗口级)。 */
async function finderDropAt(window: Page, files: string[], at: { x: number; y: number } | 'body'): Promise<void> {
  await window.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'e2e-finder-drop';
    input.style.display = 'none';
    document.body.append(input);
  });
  await window.locator('#e2e-finder-drop').setInputFiles(files);
  await window.evaluate((point) => {
    const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
    const dt = new DataTransfer();
    for (const f of Array.from(input.files!)) dt.items.add(f);
    input.remove();
    const x = point === 'body' ? 1 : point.x;
    const y = point === 'body' ? 1 : point.y;
    const init = { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true };
    const hit = point === 'body' ? document.body : (document.elementFromPoint(x, y) ?? document.body);
    hit.dispatchEvent(new DragEvent('dragenter', init));
    hit.dispatchEvent(new DragEvent('dragover', init));
    hit.dispatchEvent(new DragEvent('drop', init));
  }, at);
}

async function dirtyAndRequestClose(window: Page): Promise<void> {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.type(' // dirty');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeVisible({ timeout: 5_000 });
  await window.getByRole('button', { name: EDITOR_CLOSE_A_TS }).click();
  await expect(window.locator('.wm-modal-content')).toBeVisible();
}

const tabTitles = (window: Page) =>
  window
    .locator('[data-editor-panel-root]')
    .getByRole('tab')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('title') ?? '').split(/[\\/]/).pop()));

test('脏文件关闭确认框开着:Finder 文件拖到编辑器组上方的遮罩 / 窗口级 → 不打开、不拆组,对话框仍在', async ({ window }) => {
  await dirtyAndRequestClose(window);
  const before = await tabTitles(window);
  const groupsBefore = await window.locator('[data-editor-panel-root]').count();
  const box = (await window.locator('[data-editor-panel-root]').first().boundingBox())!;
  // 组的右边缘(拆分落点)与中央都试一次
  await finderDropAt(window, [path.join(outside, 'notes.txt')], { x: box.x + box.width - 8, y: box.y + box.height / 2 });
  await finderDropAt(window, [path.join(outside, 'notes.txt')], { x: box.x + box.width / 2, y: box.y + box.height - 20 });
  // 落到遮罩之上的层 / 窗口级(直接派发给 body)同样不处理
  await finderDropAt(window, [path.join(outside, 'notes.txt')], 'body');
  await window.waitForTimeout(500);
  expect(await tabTitles(window)).toEqual(before);
  expect(await window.locator('[data-editor-panel-root]').count()).toBe(groupsBefore);
  await expect(window.locator('.wm-modal-content')).toBeVisible();
  // 取消
  await window.locator('.wm-modal-content button').filter({ hasText: new RegExp(`^${EDITOR_CANCEL.source}$`) }).click();
  await expect(window.locator('.wm-modal-content')).toBeHidden();
});

test('删除确认框开着:Finder 文件拖到资源管理器上方的遮罩 → 不导入写盘;取消后文件仍在', async ({ window, workspaceRoot }) => {
  await window.locator('text=README.md').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_TRASH }).click();
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  const src = (await window.getByRole('treeitem', { name: /^src/ }).first().boundingBox())!;
  const tree = (await window.getByRole('tree').first().boundingBox())!;
  // 文件夹行上 / 树的空白处
  await finderDropAt(window, [path.join(outside, 'notes.txt')], { x: src.x + 20, y: src.y + src.height / 2 });
  await finderDropAt(window, [path.join(outside, 'notes.txt')], { x: tree.x + 20, y: tree.y + tree.height - 10 });
  await window.waitForTimeout(800);
  expect(existsSync(path.join(workspaceRoot, 'notes.txt'))).toBe(false);
  expect(existsSync(path.join(workspaceRoot, 'src', 'notes.txt'))).toBe(false);
  expect(readdirSync(workspaceRoot).sort()).toEqual(['README.md', 'src']);
  await expect(dialog).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(existsSync(path.join(workspaceRoot, 'README.md'))).toBe(true);
});

test('确认框键盘:← / → 在按钮间循环;macOS ⌘D =「不保存」(关闭、不写盘)', async ({ window, workspaceRoot }) => {
  await dirtyAndRequestClose(window);
  const dialog = window.locator('.wm-modal-content');
  const focusedText = () => window.evaluate(() => document.activeElement?.textContent ?? '');
  await expect.poll(focusedText).toMatch(EDITOR_SAVE);
  await window.keyboard.press('ArrowRight');
  await expect.poll(focusedText).toMatch(EDITOR_DONT_SAVE);
  await window.keyboard.press('ArrowRight');
  await expect.poll(focusedText).toMatch(new RegExp(`^${EDITOR_CANCEL.source}$`));
  await window.keyboard.press('ArrowRight');
  await expect.poll(focusedText).toMatch(EDITOR_SAVE);
  await window.keyboard.press('ArrowLeft');
  await expect.poll(focusedText).toMatch(new RegExp(`^${EDITOR_CANCEL.source}$`));
  await expect(dialog).toBeVisible();

  test.skip(process.platform !== 'darwin', '⌘D 仅 macOS');
  await window.keyboard.press('Meta+d');
  await expect(dialog).toBeHidden();
  await expect.poll(() => tabTitles(window)).not.toContain('a.ts');
  expect(readFileSync(path.join(workspaceRoot, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
});
