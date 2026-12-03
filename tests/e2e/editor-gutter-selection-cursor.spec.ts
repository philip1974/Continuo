// 编辑器装饰的真实计算样式(第 199 轮 B 组):
// - 行号栏至少 5 位数字宽(VSCode editor.lineNumbersMinChars 5):行数 9 → 10、99 → 100 时正文左缘不动;
// - 编辑器失焦后选区改用更淡的未获焦选区色(VSCode editor.inactiveSelectionBackground);
// - underline / block-outline 光标宽度随光标后的字(全角字占整字宽,VSCode viewCursor)。
// BDD: src/__tests__/code-editor-theme/、src/__tests__/editor-cursor-options/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui664-deco-ws-'));
    writeFileSync(path.join(root, 'nine.txt'), lines(9));
    writeFileSync(path.join(root, 'ninety.txt'), lines(99));
    writeFileSync(path.join(root, 'cjk.txt'), '文a\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const contentLeft = (window: Page) =>
  window.locator('.cm-content').first().evaluate((el) => Math.round(el.getBoundingClientRect().left * 10) / 10);

test('行号栏至少 5 位数字宽:9 → 10 行、99 → 100 行时正文左缘不变', async ({ window }) => {
  for (const file of ['nine.txt', 'ninety.txt']) {
    await openWorkspaceFile(window, [file]);
    const content = window.locator('.cm-content').first();
    await expect(content).toContainText('line 9');
    // 行号元素宽 ≥ 「99999」的宽度(5 位数字)
    const fits = await window.locator('.cm-lineNumbers .cm-gutterElement').nth(1).evaluate((el) => {
      const probe = document.createElement('span');
      probe.textContent = '99999';
      el.appendChild(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return el.getBoundingClientRect().width >= w;
    });
    expect(fits).toBe(true);
    const before = await contentLeft(window);
    await content.click();
    await window.keyboard.press('Meta+End');
    await window.keyboard.press('Enter');
    await expect(window.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^(10|100)$/ })).toHaveCount(1);
    expect(await contentLeft(window)).toBe(before);
  }
});

test('编辑器失焦后选区改用更淡的未获焦选区色', async ({ window }) => {
  await openWorkspaceFile(window, ['nine.txt']);
  await window.locator('.cm-line').nth(1).click();
  await window.keyboard.press('Home');
  await window.keyboard.press('Shift+End');
  const editor = window.locator('.cm-editor').first();
  await expect(editor).toHaveClass(/cm-focused/);
  const alpha = () =>
    window.locator('.cm-selectionBackground').first().evaluate((el) => {
      const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/);
      const parts = m ? m[1]!.split(',').map(Number) : [];
      return parts.length === 4 ? parts[3]! : 1;
    });
  const focused = await alpha();
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(editor).not.toHaveClass(/cm-focused/);
  const unfocused = await alpha();
  expect(unfocused).toBeGreaterThan(0);
  expect(unfocused).toBeCloseTo(focused / 2, 2);
});

test('underline / block-outline 光标宽度 = 光标后的字宽(全角「文」占整字宽)', async ({ window }) => {
  await openWorkspaceFile(window, ['cjk.txt']);
  const line = window.locator('.cm-line').first();
  await expect(line).toHaveText('文a');
  /** 第 i 个字的宽度。 */
  const glyphWidth = (i: number) =>
    line.evaluate((el, idx) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const text = walker.nextNode()!;
      const range = document.createRange();
      range.setStart(text, idx);
      range.setEnd(text, idx + 1);
      return range.getBoundingClientRect().width;
    }, i);
  const cursorWidth = () =>
    window.locator('.cm-cursorLayer .cm-blockCursor-primary').evaluate((el) => el.getBoundingClientRect().width);
  for (const style of ['underline', 'block-outline'] as const) {
    await window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.cursorStyle', s), style);
    await line.click();
    await window.keyboard.press('Home');
    await expect.poll(cursorWidth).toBeCloseTo(await glyphWidth(0), 0);
    await window.keyboard.press('ArrowRight');
    await expect.poll(cursorWidth).toBeCloseTo(await glyphWidth(1), 0);
    // 「文」比半角字宽(等宽字体回退到 CJK 字体,不一定恰好两倍)
    expect(await glyphWidth(0)).toBeGreaterThan((await glyphWidth(1)) + 2);
  }
});
