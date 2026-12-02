// 超过 2 万字符的折行长行:CodeMirror 只渲染视口附近约 1 万字符,行内其余部分用估计高度的占位块代替(LineGap,
// LG.MarginWrap = 10000)。视口顶部深入这种长行(离行首超过 1 万字符)后改字号,顶部仍是原来那段文字所在的视觉行
//(第 157 轮:偏移 −6933 / +4865 / −11693 px —— 恢复先跳到行顶,目标位置落进占位块,按占位块坐标算行内偏移)。
// BDD: src/__tests__/editor-word-wrap-viewport/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const CHARS = 80_000;
const repeatTo = (unit: string): string => unit.repeat(Math.ceil(CHARS / unit.length)).slice(0, CHARS);
const withLongLine = (long: string): string =>
  Array.from({ length: 30 }, (_, i) => `short ${i + 1}`).join('\n') +
  `\n${long}\n` +
  Array.from({ length: 60 }, (_, i) => `after ${i + 32}`).join('\n') +
  '\n';
const FILES = {
  'plain.txt': withLongLine(repeatTo('lorem ipsum dolor sit amet ')),
  // emoji(代理对)/ tab / 右到左文字混排
  'mixed.txt': withLongLine(repeatTo('alpha 😀 beta\tשלום עולם gamma مرحبا بالعالم ')),
};

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui541-ll-ws-'));
    for (const [name, text] of Object.entries(FILES)) writeFileSync(path.join(root, name), text);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

type View = {
  state: { doc: { line(n: number): { from: number } } };
  scrollDOM: HTMLElement;
  contentDOM: HTMLElement;
  defaultLineHeight: number;
  lineBlockAt(pos: number): { top: number; height: number };
  posAtCoords(c: { x: number; y: number }, precise: false): number;
  coordsAtPos(pos: number, side?: number): { top: number; bottom: number } | null;
};

const content = (window: Page) => window.locator('.cm-content').first();

/** 滚到第 31 行(长行)内 frac 处,再滚一下(滚动后的记录落地),返回视口顶部那一视觉行里的文档位置。 */
async function scrollInto(window: Page, frac: number): Promise<number> {
  await content(window).evaluate((el, f) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const b = view.lineBlockAt(view.state.doc.line(31).from);
    view.scrollDOM.scrollTop = b.top + b.height * f;
  }, frac);
  await window.waitForTimeout(200);
  await content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    view.scrollDOM.scrollTop += 37;
  });
  await window.waitForTimeout(300);
  return content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    // 视口顶部那一视觉行最左侧的位置(视觉行开头附近:重新折行后仍与该视觉行开头同在一个视觉行)
    const y = view.scrollDOM.getBoundingClientRect().top + 2;
    return view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left, y }, false);
  });
}

/** 文档位置 pos 所在视觉行的行顶与视口顶部之差(px,正 = 在视口顶部之下);pos 没渲染 → null。 */
function offsetOf(window: Page, pos: number): Promise<number | null> {
  return content(window).evaluate((el, p) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const r = view.coordsAtPos(p, 1);
    return r ? r.top - view.scrollDOM.getBoundingClientRect().top : null;
  }, pos);
}

const lineHeight = (window: Page) =>
  content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    return view.defaultLineHeight;
  });

const setFontSize = (window: Page, size: number) =>
  window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.fontSize', s), size);

for (const file of Object.keys(FILES)) {
  test(`${file}:视口顶部深入 8 万字符折行长行(15% / 50% / 85%)后改字号,顶部仍是原来那段文字所在的视觉行`, async ({
    window,
  }) => {
    await openWorkspaceFile(window, [file]);
    await expect(content(window)).toContainText('short 1');
    await waitForTestHooks(window);
    await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
    await expect(content(window)).toHaveClass(/cm-lineWrapping/);
    const misses: string[] = [];
    for (const frac of [0.15, 0.5, 0.85]) {
      await setFontSize(window, 14);
      await expect.poll(() => lineHeight(window)).toBeLessThan(22);
      await window.waitForTimeout(300);
      const pos = await scrollInto(window, frac);
      expect(Math.abs((await offsetOf(window, pos)) ?? Infinity)).toBeLessThan(await lineHeight(window));
      await setFontSize(window, 20);
      await expect.poll(() => lineHeight(window)).toBeGreaterThan(24);
      const lh = await lineHeight(window);
      // 等恢复落地(两轮测量;超时不在此失败,下面统一收集三个位置的结果),再稳定一会儿
      await expect
        .poll(async () => Math.abs((await offsetOf(window, pos)) ?? Infinity), { timeout: 3000 })
        .toBeLessThan(lh)
        .catch(() => {});
      await window.waitForTimeout(300);
      const after = await offsetOf(window, pos);
      if (after === null || Math.abs(after) >= lh) misses.push(`${frac}: pos ${pos} 偏移 ${after}`);
    }
    expect(misses).toEqual([]);
  });
}
