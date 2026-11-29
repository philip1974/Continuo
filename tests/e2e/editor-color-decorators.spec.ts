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

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui234-cd-ws-'));
    writeFileSync(path.join(root, 'b.css'), CSS);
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
    const range = document.createRange();
    const node = [...el.parentElement!.childNodes].find((n) => n.textContent?.includes('#ff0000'))!;
    const target = node.nodeType === Node.TEXT_NODE ? node : node.firstChild!;
    const at = target.textContent!.indexOf('#');
    range.setStart(target, at);
    range.setEnd(target, at + 1);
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
