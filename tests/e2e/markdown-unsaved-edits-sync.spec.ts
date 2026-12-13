// 第九十二轮审计 B 组:Markdown 编辑模式里表格格有写不出的改动(格内粘贴「段落 + HTML 块」)时
//  - 「还原文件」照样把磁盘内容套进视图(此前套用事务被「不让事务改坏表格」的兜底静默拦下:视图不变、tab 却变干净);
//  - 关窗:这样的 tab 进确认框(此前当作「关闭时会自动保存」不进框、flush 后仍脏,关闭被静默中止)。
// 单元规范见 src/__tests__/milkdown-table-editing/external-apply.spec.tsx、src/__tests__/dirty-close-confirm/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_UNSAVED_CHANGES_SELECTOR, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';

const PM = 'main .milkdown .ProseMirror';
const DOC = '# T\n\n| colA | colB |\n|---|---|\n| c1 | c2 |\n\nafter\n';

/** 光标放在第一处文字 `needle` 的末尾(DOM 选区,ProseMirror 经 selectionchange 读回)。 */
async function caretAfter(window: Page, needle: string): Promise<void> {
  await window.evaluate(
    ({ sel, needle }) => {
      const root = document.querySelector(sel) as HTMLElement;
      root.focus();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(needle);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i + needle.length);
        range.collapse(true);
        const s = document.getSelection()!;
        s.removeAllRanges();
        s.addRange(range);
        return;
      }
      throw new Error(`找不到 ${needle}`);
    },
    { sel: PM, needle },
  );
  await expect
    .poll(() => window.evaluate(() => document.getSelection()?.anchorNode?.textContent ?? ''))
    .toContain(needle);
}

/** 打开 t.md 进编辑模式,在 colB 格里粘贴写不出的内容(不碰系统剪贴板),等 tab 变脏。 */
async function openWithUnwritableCell(window: Page, workspaceRoot: string): Promise<string> {
  const file = path.join(workspaceRoot, 't.md');
  writeFileSync(file, DOC);
  await openWorkspaceFile(window, ['t.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await caretAfter(window, 'colB');
  await window.evaluate((sel) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'para P1\n\n<div>P2</div>\n');
    document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PM);
  await expect(window.locator(PM)).toContainText('P1');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible({ timeout: 5_000 });
  return file;
}

test('格内有写不出的改动 → 末段打字 → 还原文件:视图回到磁盘内容、不再脏;之后打字保存照常写出', async ({ window, workspaceRoot }) => {
  const file = await openWithUnwritableCell(window, workspaceRoot);
  await caretAfter(window, 'after');
  await window.keyboard.type('Z');
  await expect(window.locator(PM)).toContainText('afterZ');

  await openCommandPalette(window);
  await expect(commandPaletteInput(window)).toBeFocused({ timeout: 5_000 });
  await commandPaletteInput(window).fill('Revert File');
  await window.keyboard.press('Enter');
  await expect(window.locator(PM)).not.toContainText('P1', { timeout: 5_000 });
  await expect(window.locator(PM)).not.toContainText('afterZ');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(DOC);

  await caretAfter(window, 'after');
  await window.keyboard.type('Q');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toBe(DOC.replace('after', 'afterQ'));
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);
});

test('格内有写不出的改动 → 关窗:弹确认框(不静默中止),取消则窗口保持打开', async ({ electronApp, window, workspaceRoot }) => {
  await openWithUnwritableCell(window, workspaceRoot);
  await electronApp.evaluate(({ dialog }) => {
    const g = globalThis as unknown as { __dirtyCloseCalls?: number };
    g.__dirtyCloseCalls = 0;
    dialog.showMessageBox = (async () => {
      g.__dirtyCloseCalls! += 1;
      return { response: 2, checkboxChecked: false }; // 取消
    }) as unknown as typeof dialog.showMessageBox;
  });
  const calls = () => electronApp.evaluate(() => (globalThis as unknown as { __dirtyCloseCalls?: number }).__dirtyCloseCalls ?? 0);
  // 脏态上报是异步 IPC:等它到达 main 再关窗。只关一次:此前第一次关闭不弹框、flush 后仍脏被静默中止
  await window.waitForTimeout(1_500);
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await expect.poll(calls, { timeout: 10_000 }).toBe(1);
  expect(await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
});
