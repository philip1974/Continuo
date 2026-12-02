// 当前行高亮与折叠控件的真实计算样式(VSCode 默认 renderLineHighlight 'line'、showFoldingControls 'mouseover'):
// 有非空选区时内容区不画当前行底色,行号栏不画底色;展开态折叠标记只在鼠标停在行号栏时显示,已折叠的一直显示。
// BDD: src/__tests__/code-editor-theme/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui527-cl-ws-'));
    writeFileSync(path.join(root, 'c.ts'), 'function f() {\n  return 1;\n}\nconst x = 2;\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const css = (window: Page, selector: string, prop: string) =>
  window.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const markerOpacity = (window: Page, line: number) =>
  window
    .locator('.cm-foldGutter .cm-gutterElement')
    .nth(line) // 第 0 个是测宽用的 spacer
    .locator('span')
    .evaluate((el) => getComputedStyle(el).opacity);

test('有非空选区时不画当前行底色,行号栏不画底色;折叠标记悬停行号栏才显示,已折叠的常显', async ({ window }) => {
  await openWorkspaceFile(window, ['c.ts']);
  const content = window.locator('.cm-content').first();
  await expect(content).toContainText('return 1');

  // 光标在第 2 行:内容区有当前行底色,行号栏无底色、当前行号换色
  await window.locator('.cm-line').nth(1).click();
  await expect(window.locator('.cm-activeLine')).toHaveText('  return 1;');
  const lineBg = await css(window, '.cm-activeLine', 'background-color');
  expect(lineBg).not.toBe(TRANSPARENT);
  expect(await css(window, '.cm-activeLineGutter', 'background-color')).toBe(TRANSPARENT);
  const activeNumber = await css(window, '.cm-lineNumbers .cm-activeLineGutter', 'color');
  const otherNumber = await css(window, '.cm-lineNumbers .cm-gutterElement:not(.cm-activeLineGutter)', 'color');
  expect(activeNumber).not.toBe(otherNumber);

  // 选中文字:内容区当前行底色消失,当前行号色不变
  await window.keyboard.press('Home'); // 单击行中央落在行尾
  await window.keyboard.press('Shift+End');
  await expect(window.locator('.cm-editor').first()).toHaveClass(/cm-selectionNotEmpty/);
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(TRANSPARENT);
  expect(await css(window, '.cm-lineNumbers .cm-activeLineGutter', 'color')).toBe(activeNumber);
  // 收回空选区:底色回来
  await window.keyboard.press('End');
  await expect(window.locator('.cm-editor').first()).not.toHaveClass(/cm-selectionNotEmpty/);
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(lineBg);

  // 鼠标在正文:展开态折叠标记透明;移到行号栏:显示
  await window.locator('.cm-line').nth(3).hover();
  await expect.poll(() => markerOpacity(window, 1)).toBe('0');
  await window.locator('.cm-lineNumbers .cm-gutterElement').nth(2).hover();
  await expect.poll(() => markerOpacity(window, 1)).toBe('1');

  // 折起第 1 行,鼠标移回正文:已折叠的标记一直显示
  await window.locator('.cm-foldGutter .cm-gutterElement').nth(1).locator('span').click();
  await expect(window.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await window.locator('.cm-line').nth(1).hover();
  await window.waitForTimeout(700);
  expect(await markerOpacity(window, 1)).toBe('1');
  await expect(window.locator('.cm-foldGutter .cm-gutterElement.cm-foldClosed')).toHaveCount(1);
});
