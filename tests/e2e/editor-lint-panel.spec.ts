// 诊断面板(⇧⌘M / Ctrl+Shift+M,CodeMirror lint 面板;BDD: src/__tests__/editor-language-commands/ 诊断面板):
// 列表获焦有可见焦点环;点 ×(键盘 Space / 鼠标)、列表获焦时再按 ⇧⌘M 关闭后焦点回编辑器正文,接着打字进编辑器(第 241 轮 B 组)。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const content = (window: Page) => window.locator('main .cm-content').first();
const panel = (window: Page) => window.locator('main .cm-panel-lint');

async function openPanel(window: Page): Promise<void> {
  await content(window).click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(panel(window).locator('ul[role=listbox]')).toBeFocused();
}

/** 焦点在编辑器正文:打一个字符进文档。 */
async function expectTypingIntoEditor(window: Page, ch: string): Promise<void> {
  await expect(content(window)).toBeFocused();
  await window.keyboard.type(ch);
  await expect(content(window)).toContainText(ch);
}

test('诊断面板:列表焦点环;× / ⇧⌘M 关闭后焦点回编辑器', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'a.ts'), 'export const a = 1;\n');
  await openWorkspaceFile(window, ['a.ts']);
  await expect(content(window)).toBeVisible({ timeout: 10_000 });

  await openPanel(window);
  const ring = await panel(window)
    .locator('ul')
    .evaluate((el) => {
      const s = getComputedStyle(el);
      const probe = document.createElement('div');
      probe.style.color = 'var(--md-focus-ring)';
      document.body.appendChild(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, token };
    });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBe('1px');
  expect(ring.color).toBe(ring.token);

  // Tab 到 × → Space
  await window.keyboard.press('Tab');
  await expect(panel(window).locator('button[name=close]')).toBeFocused();
  await window.keyboard.press('Space');
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'x');

  // 鼠标点 ×
  await openPanel(window);
  await panel(window).locator('button[name=close]').click();
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'y');

  // 列表获焦再按 ⇧⌘M → 关闭
  await openPanel(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'z');
});
