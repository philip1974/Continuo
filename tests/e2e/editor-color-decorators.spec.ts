// CSS 颜色色块与取色器(editor.colorDecorators,默认开):真实渲染的色块在颜色值前、背景为该颜色;点色块打开取色器(不动光标),
// 改色按原格式写回,撤销一次还原;关掉设置色块消失。系统取色面板不在测试里弹出:showPicker 换成计数桩,直接改原生 input 的值。
// BDD: src/__tests__/editor-color-decorators/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
import { cmSelection } from './helpers/codemirror';

const CSS = '.a {\n  color: #ff0000;\n  background: rgba(0, 0, 255, 0.5);\n  border-color: hsl(120, 50%, 50%);\n  outline-color: rebeccapurple;\n}\n';

// 审计截图同款:一行 40 个颜色,自动换行时总有色块落在折行处
const WRAP_CSS = `.a { box-shadow: ${Array.from({ length: 40 }, (_, i) => `0 0 ${i}px #${(i * 6).toString(16).padStart(2, '0')}0000`).join(', ')}; }\n`;

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui234-cd-ws-'));
    writeFileSync(path.join(root, 'b.css'), CSS);
    writeFileSync(path.join(root, 'c.css'), '.a { color: #ff0000; }\n');
    writeFileSync(path.join(root, 'd.css'), '.a { color: #ff0000; }\n');
    writeFileSync(path.join(root, 'e.css'), WRAP_CSS);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const lineText = (window: Page, n: number) => window.locator('.cm-line').nth(n - 1).innerText();

/** 改原生取色器的值并派发事件(模拟系统取色面板的拖动 / 结束)。 */
const pick = (window: Page, value: string, event: 'input' | 'change') =>
  window.evaluate(
    ([v, e]) => {
      const input = document.querySelector<HTMLInputElement>('input.cm-color-picker-input')!;
      input.value = v;
      input.dispatchEvent(new Event(e, { bubbles: true }));
    },
    [value, event] as const,
  );

test('色块在颜色值前、背景为该颜色;点色块不动光标,取色按原格式写回,撤销一次还原;关设置消失', async ({ window }) => {
  await openWorkspaceFile(window, ['b.css']);
  const content = window.locator('.cm-content').first();
  await expect(content).toContainText('rebeccapurple');
  const swatches = window.locator('.cm-content .cm-color-swatch');
  await expect(swatches).toHaveCount(4);
  expect(await swatches.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))).toEqual([
    'rgb(255, 0, 0)',
    'rgba(0, 0, 255, 0.5)',
    'rgb(64, 191, 64)',
    'rgb(102, 51, 153)',
  ]);
  // 色块紧贴颜色值左侧、带边框(浅色也看得清)
  const geo = await swatches.first().evaluate((el) => {
    const box = el.getBoundingClientRect();
    // 色块与颜色值第一个字符同在不可断开的 span 里
    const target = el.closest('.cm-color-value')!.lastChild!.firstChild!;
    const range = document.createRange();
    range.setStart(target, 0);
    range.setEnd(target, 1);
    const hash = range.getBoundingClientRect();
    return { right: box.right, width: box.width, hashLeft: hash.left, border: getComputedStyle(el).borderTopWidth };
  });
  expect(geo.right).toBeLessThanOrEqual(geo.hashLeft);
  expect(geo.hashLeft - geo.right).toBeLessThan(6);
  expect(geo.width).toBeGreaterThan(6);
  expect(parseFloat(geo.border)).toBeGreaterThan(0);

  // 光标放在第 1 行末尾;系统取色面板换成计数桩
  await window.locator('.cm-line').first().click();
  await window.keyboard.press('End');
  const before = await cmSelection(content);
  await window.evaluate(() => {
    const g = globalThis as unknown as { __pickerShown: number };
    g.__pickerShown = 0;
    HTMLInputElement.prototype.showPicker = function showPicker() {
      g.__pickerShown++;
    };
  });
  await swatches.first().click();
  expect(await window.evaluate(() => (globalThis as unknown as { __pickerShown: number }).__pickerShown)).toBe(1);
  expect(await cmSelection(content)).toEqual(before);
  await expect(window.locator('input.cm-color-picker-input')).toHaveValue('#ff0000');

  await pick(window, '#00ff00', 'input');
  await pick(window, '#0080ff', 'input');
  expect(await lineText(window, 2)).toContain('color: #0080ff;');
  await pick(window, '#0080ff', 'change');
  await expect(window.locator('input.cm-color-picker-input')).toHaveCount(0);

  // rgba 写回仍是 rgba,alpha 保留
  await swatches.nth(1).click();
  await pick(window, '#ffffff', 'input');
  await pick(window, '#ffffff', 'change');
  expect(await lineText(window, 3)).toContain('background: rgba(255, 255, 255, 0.5);');

  // 撤销一次还原一次取色
  await window.keyboard.press('ControlOrMeta+z');
  expect(await lineText(window, 3)).toContain('background: rgba(0, 0, 255, 0.5);');
  expect(await lineText(window, 2)).toContain('color: #0080ff;');
  await window.keyboard.press('ControlOrMeta+z');
  expect(await lineText(window, 2)).toContain('color: #ff0000;');

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.colorDecorators', false));
  await expect(swatches).toHaveCount(0);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.colorDecorators', true));
  await expect(swatches).toHaveCount(4);
});

/** 系统取色面板换成桩(不弹出)。 */
const stubPicker = (window: Page) =>
  window.evaluate(() => {
    HTMLInputElement.prototype.showPicker = function showPicker() {};
  });

test('取色面板开着时 ⌘Z 撤掉的是这次取色,⌘⇧Z 重做;取色前的编辑照常可撤销 / 重做', async ({ window }) => {
  await openWorkspaceFile(window, ['c.css']);
  const content = window.locator('.cm-content').first();
  await expect(content).toContainText('#ff0000');
  // 审计场景:先在第二行打 `.b{}`
  await window.locator('.cm-line').nth(1).click();
  await window.keyboard.type('.b{}');
  await expect.poll(() => lineText(window, 2)).toBe('.b{}');
  await stubPicker(window);
  await window.locator('.cm-content .cm-color-swatch').first().click();
  await pick(window, '#00ff00', 'input');
  await pick(window, '#0000ff', 'input');
  expect(await lineText(window, 1)).toBe('.a { color: #0000ff; }');

  const redo = process.platform === 'win32' ? 'Control+y' : 'ControlOrMeta+Shift+z';
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lineText(window, 1)).toBe('.a { color: #ff0000; }');
  expect(await lineText(window, 2)).toBe('.b{}');
  // 撤销结束了取色
  await expect(window.locator('input.cm-color-picker-input')).toHaveCount(0);
  await window.keyboard.press(redo);
  await expect.poll(() => lineText(window, 1)).toBe('.a { color: #0000ff; }');
  expect(await lineText(window, 2)).toBe('.b{}');
  // 再往前:取色 → 取色前的编辑;重做依次回来
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lineText(window, 1)).toBe('.a { color: #ff0000; }');
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lineText(window, 2)).not.toBe('.b{}');
  expect(await lineText(window, 1)).toBe('.a { color: #ff0000; }');
  await window.keyboard.press(redo);
  await expect.poll(() => lineText(window, 2)).toBe('.b{}');
  await window.keyboard.press(redo);
  await expect.poll(() => lineText(window, 1)).toBe('.a { color: #0000ff; }');
});

// 第二百六十轮 B 组:冲突比较左侧(磁盘版本,只读)点色块取色改写了左侧文本。VSCode 只读编辑器照样可开取色器,executeEdits 不改模型
test('冲突比较:只读的磁盘侧取色不改文本;你的版本一侧照常写回', async ({ window, workspaceRoot }) => {
  const COMPARE = /^(比较|Compare|비교)$/;
  await openWorkspaceFile(window, ['d.css']);
  await expect(window.locator('.cm-content').first()).toContainText('#ff0000');
  await window.locator('.cm-line').nth(1).click();
  await window.keyboard.type('/* mine */');
  await expect.poll(() => lineText(window, 2)).toBe('/* mine */');
  writeFileSync(path.join(workspaceRoot, 'd.css'), '.a { color: #ff0000; }\n.b { color: red; }\n');
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: COMPARE }).click();
  const panel = window.locator('[data-conflict-diff-panel]');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const disk = panel.locator('.cm-merge-a');
  const mine = panel.locator('.cm-merge-b');
  await expect(disk.locator('.cm-color-swatch')).toHaveCount(2);
  await stubPicker(window);

  await disk.locator('.cm-color-swatch').first().click();
  await expect(window.locator('input.cm-color-picker-input')).toHaveValue('#ff0000');
  await pick(window, '#0000ff', 'input');
  await pick(window, '#0000ff', 'change');
  await expect(window.locator('input.cm-color-picker-input')).toHaveCount(0);
  await expect(disk.locator('.cm-line').first()).toHaveText('.a { color: #ff0000; }');

  await mine.locator('.cm-color-swatch').first().click();
  await pick(window, '#0000ff', 'input');
  await pick(window, '#0000ff', 'change');
  await expect(mine.locator('.cm-line').first()).toHaveText('.a { color: #0000ff; }');
  await expect(disk.locator('.cm-line').first()).toHaveText('.a { color: #ff0000; }');
});

test('自动换行时色块不和颜色值拆到两行', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await openWorkspaceFile(window, ['e.css']);
  const swatches = window.locator('.cm-content .cm-color-swatch');
  await expect(swatches).toHaveCount(40);
  const rows = await swatches.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      // 色块后面第一个文字(颜色值第一个字符 `#`)
      const walker = document.createTreeWalker(el.closest('.cm-line')!, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !((el.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && text.textContent)) text = walker.nextNode();
      const range = document.createRange();
      range.setStart(text!, 0);
      range.setEnd(text!, 1);
      const hash = range.getBoundingClientRect();
      return { swatchMid: (box.top + box.bottom) / 2, hashTop: hash.top, hashBottom: hash.bottom, gap: hash.left - box.right };
    }),
  );
  // 自动换行确实生效(折成多行)
  const tops = new Set(rows.map((r) => Math.round(r.hashTop)));
  expect(tops.size).toBeGreaterThan(2);
  for (const r of rows) {
    expect(r.swatchMid).toBeGreaterThan(r.hashTop);
    expect(r.swatchMid).toBeLessThan(r.hashBottom);
    expect(r.gap).toBeGreaterThanOrEqual(0);
    expect(r.gap).toBeLessThan(6);
  }
  await window.locator('main').first().screenshot({ path: test.info().outputPath('swatch-wrap.png') });
});
