// 视口上方有很多折行(每行都折成几个视觉行)时改字号 / 放大编辑器字体 / 切换自动换行,原顶部视觉行仍在顶部。
// 第 295 轮 B 组:200 行每行 100–500 字符,滚到 31% / 50% / 73% 后字号 14 → 17,偏移 −63 / −29 / +84 px(行高 20,
// 有时顶部换成上一逻辑行)—— 恢复滚到目标后,上方刚渲染的行量出实际高度,CodeMirror 在同一轮测量末尾按恢复前的滚动锚点
// 再挪一次。关 / 开自动换行(⌥Z)同理(修前开换行后偏一行多)。
// BDD: src/__tests__/editor-word-wrap-viewport/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const WORDS = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor ';
const SRC =
  Array.from({ length: 200 }, (_, i) => {
    const len = 100 + ((i * 137) % 401);
    return `/* ${i + 1} */ ` + WORDS.repeat(Math.ceil(len / WORDS.length)).slice(0, len);
  }).join('\n') + '\n';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui966-mw-ws-'));
    writeFileSync(path.join(root, 'many.txt'), SRC);
    writeFileSync(path.join(root, 'jump.ts'), Array.from({ length: 620 }, (_, i) => `const v${i + 1} = ${i + 1};`).join('\n'));
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

type View = {
  state: { doc: { lineAt(pos: number): { from: number } } };
  scrollDOM: HTMLElement;
  contentDOM: HTMLElement;
  defaultLineHeight: number;
  posAtCoords(c: { x: number; y: number }, precise: false): number;
  coordsAtPos(pos: number, side?: number): { top: number; bottom: number } | null;
};

const content = (window: Page) => window.locator('.cm-content').first();

/** 滚到滚动高度的 frac 处,等滚动后的记录落地,返回视口顶部那一视觉行最左侧的文档位置。 */
async function scrollTo(window: Page, frac: number): Promise<number> {
  await content(window).evaluate((el, f) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    view.scrollDOM.scrollTop = (view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight) * f;
  }, frac);
  await window.waitForTimeout(600);
  return content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const y = view.scrollDOM.getBoundingClientRect().top + 2;
    return view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left, y }, false);
  });
}

/** 文档位置 pos 所在视觉行与视口顶部之差(px,正 = 在视口顶部之下);pos 没渲染 → null。 */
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
const zoom = (window: Page, id: 'editor.action.fontZoomIn' | 'editor.action.fontZoomReset') =>
  window.evaluate((c) => globalThis.__continuoTest!.executeCommand(c), id);

const CHANGES = {
  'editor.fontSize 14 → 17': (window: Page) => setFontSize(window, 17),
  放大编辑器字体: (window: Page) => zoom(window, 'editor.action.fontZoomIn'),
};

for (const [name, change] of Object.entries(CHANGES)) {
  test(`视口上方多行折行,滚到 31% / 50% / 73% 后${name},原顶部视觉行仍在顶部`, async ({ window }) => {
    test.setTimeout(90_000);
    await openWorkspaceFile(window, ['many.txt']);
    await expect(content(window)).toContainText('/* 1 */');
    await waitForTestHooks(window);
    await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
    await expect(content(window)).toHaveClass(/cm-lineWrapping/);
    const misses: string[] = [];
    for (const frac of [0.31, 0.5, 0.73]) {
      await setFontSize(window, 14);
      await zoom(window, 'editor.action.fontZoomReset');
      await expect.poll(() => lineHeight(window)).toBeLessThan(20);
      await window.waitForTimeout(600);
      const pos = await scrollTo(window, frac);
      const lh0 = await lineHeight(window);
      const before = (await offsetOf(window, pos)) ?? Infinity;
      expect(Math.abs(before)).toBeLessThan(lh0);
      await change(window);
      await expect.poll(() => lineHeight(window)).toBeGreaterThan(lh0 + 1);
      const lh = await lineHeight(window);
      // 等恢复与后续测量落地(超时不在此失败,下面统一收集三个位置的结果),再稳定一会儿
      await expect
        .poll(async () => Math.abs(((await offsetOf(window, pos)) ?? Infinity) - before), { timeout: 3000 })
        .toBeLessThan(lh / 2)
        .catch(() => {});
      await window.waitForTimeout(1000);
      // 顶部相对该视觉行的偏移(px)保持不变(字形在行框里的位置随字号只差 1px 上下)
      const after = await offsetOf(window, pos);
      if (after === null || Math.abs(after - before) >= lh / 2) {
        misses.push(`${frac}: pos ${pos} 偏移 ${before} → ${after}(行高 ${lh})`);
      }
    }
    expect(misses).toEqual([]);
  });
}

const setWrap = (window: Page, on: boolean) =>
  window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', v), on);

test('视口上方多行折行,滚到 31% / 50% / 73% 后关、再开自动换行,原顶部视觉行仍在顶部', async ({ window }) => {
  test.setTimeout(90_000);
  await openWorkspaceFile(window, ['many.txt']);
  await expect(content(window)).toContainText('/* 1 */');
  await waitForTestHooks(window);
  const misses: string[] = [];
  for (const frac of [0.31, 0.5, 0.73]) {
    await setWrap(window, true);
    await expect(content(window)).toHaveClass(/cm-lineWrapping/);
    await window.waitForTimeout(600);
    const pos = await scrollTo(window, frac);
    const lh = await lineHeight(window);
    const before = (await offsetOf(window, pos)) ?? Infinity;
    expect(Math.abs(before)).toBeLessThan(lh);
    await setWrap(window, false);
    await expect(content(window)).not.toHaveClass(/cm-lineWrapping/);
    await window.waitForTimeout(600);
    // 关换行:该视觉行所在逻辑行在顶部
    const line = await content(window).evaluate((el, p) => {
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      return view.state.doc.lineAt(p).from;
    }, pos);
    const off = await offsetOf(window, line);
    if (off === null || Math.abs(off) >= lh) misses.push(`${frac} 关:行首 ${line} 偏移 ${off}`);
    // 再开:关换行后顶部是该逻辑行(行首),开换行后行首所在视觉行仍在顶部
    await setWrap(window, true);
    await expect(content(window)).toHaveClass(/cm-lineWrapping/);
    await window.waitForTimeout(1000);
    const back = await offsetOf(window, line);
    if (back === null || Math.abs(back) >= lh) misses.push(`${frac} 开:行首 ${line} 偏移 ${back}`);
  }
  expect(misses).toEqual([]);
});

// 第 296 轮 A1 复审:恢复后的逐帧复核没有「用户操作即停」,改字号恢复滚动后同一帧跳到文末(选区 + scrollIntoView),
// 下一帧被拉回恢复位置(620 行不折行,滚到第 200 行,字号 → 19:文末光标在视口下 11186px)。
test('改字号恢复视口后立即跳到文末:光标留在视口内(复核不把跳转拉回)', async ({ window }) => {
  test.setTimeout(60_000);
  await openWorkspaceFile(window, ['jump.ts']);
  await expect(content(window)).toContainText('const v1 = 1;');
  await waitForTestHooks(window);
  await setWrap(window, false);
  await expect(content(window)).not.toHaveClass(/cm-lineWrapping/);
  await content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: JumpView } } }).cmTile.root.view;
    view.scrollDOM.scrollTop = view.lineBlockAt(view.state.doc.line(200).from).top;
  });
  await window.waitForTimeout(600);
  const lh0 = await lineHeight(window);
  // 恢复写 scrollTop 后的那一帧:先把视口挪开几像素(同 CodeMirror 按旧锚点的修正,让复核还要再校正一轮),再跳到文末
  await content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: JumpView } } }).cmTile.root.view;
    const top = view.scrollDOM.scrollTop;
    const t0 = performance.now();
    const tick = () => {
      if (Math.abs(view.scrollDOM.scrollTop - top) >= 1) {
        view.scrollDOM.scrollTop += 7;
        view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
      } else if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await setFontSize(window, 19);
  await expect.poll(() => lineHeight(window)).toBeGreaterThan(lh0 + 1);
  await window.waitForTimeout(1000);
  const below = await content(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: JumpView } } }).cmTile.root.view;
    if (view.state.selection.main.head !== view.state.doc.length) return 'not jumped';
    const r = view.coordsAtPos(view.state.doc.length, 1);
    const box = view.scrollDOM.getBoundingClientRect();
    return r ? Math.max(0, r.bottom - box.bottom, box.top - r.top) : 'not rendered';
  });
  expect(below).toBe(0);
});

type JumpView = View & {
  state: { doc: { length: number; line(n: number): { from: number } }; selection: { main: { head: number } } };
  lineBlockAt(pos: number): { top: number };
  dispatch(spec: { selection: { anchor: number }; scrollIntoView: boolean }): void;
};
