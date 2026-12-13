// Markdown 编辑模式里点击 / 双击后紧接着按键,渲染进程主线程忙时按键也作用在新选区(第一百轮审计 B 组):
// 此前 prosemirror-view 1.42 只在异步 selectionchange 里读回 DOM 选区,keydown 先于它处理 → 删掉 / 拆开 / 加粗的是旧选区。
// 输入经主进程 webContents.sendInputEvent 发出(不等渲染进程回执,同真实 OS 输入一样排队),发之前让渲染进程忙等 400ms。
// 见 src/__tests__/editor-markdown-writing-keys/。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';
const BUSY_MS = 400;

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, name), content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
}

/** 第一处文字 `word` 的中点与右缘内侧(视口坐标,取整)。 */
function wordPoint(window: Page, word: string): Promise<{ x: number; right: number; y: number }> {
  return window.evaluate(
    ({ sel, word }) => {
      const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(word);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + word.length);
        const r = range.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), right: Math.round(r.right - 1), y: Math.round(r.y + r.height / 2) };
      }
      throw new Error(`找不到 ${word}`);
    },
    { sel: PM, word },
  );
}

/** 先双击选中 `word`(主线程空闲,等选区读回)。 */
async function selectWord(window: Page, word: string): Promise<void> {
  const p = await wordPoint(window, word);
  await window.mouse.dblclick(p.x, p.y);
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe(word);
}

/**
 * 渲染进程下一个任务里忙等 BUSY_MS,期间主进程在 (x, y) 单击(`double`:双击),隔 120ms 按 `key`(`modifiers` 同 Electron)。
 * 等忙等结束、输入全部处理完再返回。
 */
async function clickThenKeyWhileBusy(
  window: Page,
  app: ElectronApplication,
  input: { x: number; y: number; double: boolean; key: string; modifiers?: Array<'meta' | 'control'> },
): Promise<void> {
  await window.evaluate((busy) => {
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < busy);
    }, 0);
  }, BUSY_MS);
  await app.evaluate(async ({ BrowserWindow }, { x, y, double, key, modifiers }) => {
    const wc = BrowserWindow.getAllWindows()[0]!.webContents;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await sleep(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    if (double) {
      await sleep(40);
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 2 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 2 });
    }
    await sleep(120);
    wc.sendInputEvent({ type: 'rawKeyDown', keyCode: key, modifiers });
    if (key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
  }, input);
  await window.waitForTimeout(BUSY_MS + 300);
}

test('先选中 alpha,主线程忙时双击 gamma 后按 Backspace → 删掉的是 gamma', async ({ window, electronApp, workspaceRoot }) => {
  await openInEdit(window, workspaceRoot, 'dbl.md', 'alpha beta gamma delta\n\nOther para.\n');
  await selectWord(window, 'alpha');
  const g = await wordPoint(window, 'gamma');
  await clickThenKeyWhileBusy(window, electronApp, { x: g.x, y: g.y, double: true, key: 'Backspace' });
  const first = window.locator(`${PM} > p`).first();
  await expect(first).toContainText('alpha beta');
  await expect(first).not.toContainText('gamma');
});

test('光标在 B 段,主线程忙时单击 A 段词尾后按回车 → 在 A 段该词后拆段', async ({ window, electronApp, workspaceRoot }) => {
  await openInEdit(window, workspaceRoot, 'enter.md', 'TARGET alpha gamma delta\n\nSTALE first second\n');
  const f = await wordPoint(window, 'first');
  await window.mouse.click(f.right, f.y);
  await window.waitForTimeout(300);
  const g = await wordPoint(window, 'gamma');
  await clickThenKeyWhileBusy(window, electronApp, { x: g.right, y: g.y, double: false, key: 'Enter' });
  await expect.poll(() => window.locator(`${PM} > p`).allInnerTexts()).toEqual(['TARGET alpha gamma', 'delta', 'STALE first second']);
});

test('先选中 alpha,主线程忙时双击 gamma 后按 ⌘B / Ctrl+B → 加粗的是 gamma', async ({ window, electronApp, workspaceRoot }) => {
  await openInEdit(window, workspaceRoot, 'bold.md', 'alpha beta gamma delta\n\nOther para.\n');
  await selectWord(window, 'alpha');
  const g = await wordPoint(window, 'gamma');
  const modifiers: Array<'meta' | 'control'> = [process.platform === 'darwin' ? 'meta' : 'control'];
  await clickThenKeyWhileBusy(window, electronApp, { x: g.x, y: g.y, double: true, key: 'B', modifiers });
  await expect(window.locator(`${PM} strong`)).toHaveText(['gamma']);
});
