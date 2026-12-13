// 换行布局变化前后视口顶部那一视觉行不动(VSCode viewModelImpl _captureStableViewport / StableViewport.recoverViewportStart):
// 顶部落在长折行中间时关自动换行,该逻辑行仍在顶部(之前 scrollTop 不变、顶部跳到下面二十多行);换行时改字号,顶部仍是原来
// 那段文字所在的视觉行。BDD: src/__tests__/editor-word-wrap-viewport/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { editorTabItem, openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const LONG = Array.from({ length: 1000 }, (_, i) => `w${String(i).padStart(3, '0')}`).join(' '); // 约 5000 字符
const SRC =
  Array.from({ length: 30 }, (_, i) => `short ${i + 1}`).join('\n') +
  `\n${LONG}\n` +
  Array.from({ length: 120 }, (_, i) => `after ${i + 32}`).join('\n') +
  '\n';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui527-wv-ws-'));
    writeFileSync(path.join(root, 'v.txt'), SRC);
    writeFileSync(path.join(root, 'other.txt'), 'other file\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

interface Top {
  /** 视口顶部所在逻辑行(1 起) */
  line: number;
  /** 视口顶部那一视觉行最左侧的文档位置 */
  pos: number;
  scrollTop: number;
}

type View = {
  state: { doc: { lineAt(pos: number): { number: number }; line(n: number): { from: number } } };
  scrollDOM: HTMLElement;
  contentDOM: HTMLElement;
  documentTop: number;
  defaultLineHeight: number;
  lineBlockAt(pos: number): { top: number; height: number };
  lineBlockAtHeight(h: number): { from: number };
  posAtCoords(c: { x: number; y: number }, precise: false): number;
  coordsAtPos(pos: number, side?: number): { top: number; bottom: number } | null;
};

function top(window: Page): Promise<Top> {
  return window.locator('.cm-content').first().evaluate((content) => {
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const scrollerTop = view.scrollDOM.getBoundingClientRect().top;
    // +2:视口顶部恰在行界(偏移 0)时按其下的行算(亚像素误差不让它落到上一行)
    const block = view.lineBlockAtHeight(scrollerTop - view.documentTop + 2);
    const pos = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left, y: scrollerTop + 2 }, false);
    return { line: view.state.doc.lineAt(block.from).number, pos, scrollTop: view.scrollDOM.scrollTop };
  });
}

/** 文档位置 pos 所在视觉行的行顶与视口顶部之差(px,正 = 在视口顶部之下)。 */
function offsetOf(window: Page, pos: number): Promise<number> {
  return window.locator('.cm-content').first().evaluate((content, p) => {
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const r = view.coordsAtPos(p, 1)!;
    return r.top - view.scrollDOM.getBoundingClientRect().top;
  }, pos);
}

const lineHeight = (window: Page) =>
  window.locator('.cm-content').first().evaluate((content) => {
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    return view.defaultLineHeight;
  });

/** 滚到第 31 行(长行)的中间。 */
async function scrollIntoLongLine(window: Page): Promise<void> {
  await window.locator('.cm-content').first().evaluate((content) => {
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const b = view.lineBlockAt(view.state.doc.line(31).from);
    view.scrollDOM.scrollTop = b.top + b.height / 2;
  });
  await expect.poll(async () => (await top(window)).line).toBe(31);
}

test('顶部落在长折行中间:关换行后该行仍在顶部;换行时改字号,顶部仍是原来那段文字所在的视觉行', async ({ window }) => {
  await openWorkspaceFile(window, ['v.txt']);
  await expect(window.locator('.cm-content').first()).toContainText('short 1');
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await expect(window.locator('.cm-content').first()).toHaveClass(/cm-lineWrapping/);

  await scrollIntoLongLine(window);
  const before = await top(window);
  expect(before.scrollTop).toBeGreaterThan(0);

  // 关换行:第 31 行仍是顶部那一行(行顶贴视口顶)
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', false));
  await expect(window.locator('.cm-content').first()).not.toHaveClass(/cm-lineWrapping/);
  await expect.poll(async () => (await top(window)).line).toBe(31);
  await window.waitForTimeout(300);
  expect((await top(window)).line).toBe(31);
  expect(Math.abs(await offsetOf(window, SRC.indexOf(LONG)))).toBeLessThan(await lineHeight(window));

  // 再开换行:第 31 行的第一个视觉行在顶部
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await expect(window.locator('.cm-content').first()).toHaveClass(/cm-lineWrapping/);
  await expect.poll(async () => (await top(window)).line).toBe(31);
  await window.waitForTimeout(300);
  expect((await top(window)).pos).toBe(SRC.indexOf(LONG));

  // 换行时改字号:原顶部那段文字所在的视觉行仍在顶部(偏移不超过一行)
  await scrollIntoLongLine(window);
  const mid = await top(window);
  await window.waitForTimeout(300); // 让滚动后的记录先落地
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.fontSize', 20));
  await expect.poll(() => lineHeight(window)).toBeGreaterThan(24);
  const lh = await lineHeight(window);
  await expect.poll(async () => Math.abs(await offsetOf(window, mid.pos + 5))).toBeLessThan(lh);
  await window.waitForTimeout(300);
  expect((await top(window)).line).toBe(31);
  expect(Math.abs(await offsetOf(window, mid.pos + 5))).toBeLessThan(lh);
});

// 第 155 轮:换行切换时该 tab 没挂载(同组切到了别的文件),切回后按像素快照恢复 → 顶部跳到第 54 行。
// VSCode saveViewState 存 firstPosition + firstPositionDeltaTop,恢复时按新布局落到同一视觉行。
test('长折行中间切到别的文件、关换行再切回:第 31 行仍在顶部', async ({ window }) => {
  await openWorkspaceFile(window, ['v.txt']);
  await expect(window.locator('.cm-content').first()).toContainText('short 1');
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await expect(window.locator('.cm-content').first()).toHaveClass(/cm-lineWrapping/);
  await scrollIntoLongLine(window);
  await window.waitForTimeout(300);

  // 同组打开另一个文件(v.txt 的编辑器卸载),此时关换行
  await openWorkspaceFile(window, ['other.txt']);
  await expect(window.locator('.cm-content').first()).toContainText('other file');
  await expect(editorTabItem(window, 'v.txt')).toBeVisible();
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', false));
  await expect(window.locator('.cm-content').first()).not.toHaveClass(/cm-lineWrapping/);

  // 切回:第 31 行行顶贴视口顶
  await editorTabItem(window, 'v.txt').click();
  await expect(window.locator('.cm-content').first()).toContainText('short');
  await expect(window.locator('.cm-content').first()).not.toHaveClass(/cm-lineWrapping/);
  await expect.poll(async () => (await top(window)).line).toBe(31);
  await window.waitForTimeout(300);
  expect((await top(window)).line).toBe(31);
  expect(Math.abs(await offsetOf(window, SRC.indexOf(LONG)))).toBeLessThan(await lineHeight(window));

  // 布局不变时照旧按像素快照:滚到第 40 行附近,切走切回,scrollTop 不变
  await window.locator('.cm-content').first().evaluate((content) => {
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    view.scrollDOM.scrollTop = view.lineBlockAt(view.state.doc.line(40).from).top + 7;
  });
  await window.waitForTimeout(300);
  const still = await top(window);
  await editorTabItem(window, 'other.txt').click();
  await expect(window.locator('.cm-content').first()).toContainText('other file');
  await editorTabItem(window, 'v.txt').click();
  await expect(window.locator('.cm-content').first()).toContainText('short');
  await expect.poll(async () => Math.round((await top(window)).scrollTop)).toBe(Math.round(still.scrollTop));
});
