// 第 348 轮 B:GFM 脚注定义里的标题 —— 源码侧标题解析(大纲 / ⇧⌘O)与 Milkdown 一致后,编辑模式点大纲 / ⇧⌘O Enter 按序号跳到对应标题。
// 此前源码侧把 `[^1]: note text` + `---` 当 setext 标题、漏掉 `[^2]: # Note`,两边级别序列对不上 → 整篇放弃定位(不跳、当前节为空)。
// BDD: src/__tests__/markdown-outline/(footnote-headings.spec.ts)
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const OUTLINE = /^(大纲|Outline|개요)$/;
const FILLER = Array.from({ length: 40 }, (_, i) => `Filler paragraph ${i + 1}.\n`).join('\n');
const DOC = [
  '# Alpha',
  '',
  'Text[^1] and[^2].',
  '',
  '[^1]: note text',
  '---',
  '',
  '[^2]: # Note',
  '',
  '## Beta',
  '',
  FILLER,
  '## Gamma',
  '',
  'gamma body',
  '',
].join('\n');

/** 编辑模式选区所在的标题文字(不在标题里 → null)。 */
const selectionHeading = (window: Page): Promise<string | null> =>
  window.evaluate(() => document.getSelection()?.anchorNode?.parentElement?.closest('h1,h2,h3,h4,h5,h6')?.textContent ?? null);

/** 元素是否在其滚动容器的可视区内(同 markdown-outline.spec)。 */
function inViewport(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    let sc: HTMLElement | null = el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const box = (sc ?? document.documentElement).getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  });
}

test('编辑模式:含脚注定义的文档,大纲单击 / ⇧⌘O Enter 跳到对应标题;当前节跟随', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'README.md'), DOC);
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator('.ProseMirror h2', { hasText: /^Gamma$/ })).toHaveCount(1, { timeout: 10_000 });

  await window.getByRole('button', { name: OUTLINE }).click();
  const tree = window.getByRole('tree', { name: OUTLINE });
  await expect(tree).toBeVisible();
  const item = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  // 源码侧标题 = Milkdown 标题:没有假标题「^1: note text」,有脚注定义里的「Note」
  await expect(tree.getByRole('treeitem')).toHaveText(['# Alpha', '# Note', '## Beta', '## Gamma']);

  // 单击不聚焦编辑器:看标题滚进视口 + 当前节(按 ProseMirror 选区算)
  const gamma = window.locator('.ProseMirror h2', { hasText: /^Gamma$/ });
  const beta = window.locator('.ProseMirror h2', { hasText: /^Beta$/ });
  expect(await inViewport(gamma)).toBe(false);
  await item('Gamma').click();
  await expect.poll(() => inViewport(gamma)).toBe(true);
  await expect(item('Gamma')).toHaveAttribute('aria-selected', 'true');
  expect(await inViewport(beta)).toBe(false);
  await item('Beta').click();
  await expect.poll(() => inViewport(beta)).toBe(true);
  await expect(item('Beta')).toHaveAttribute('aria-selected', 'true');

  await window.locator('.ProseMirror').click(); // 焦点回编辑器(⇧⌘O 作用于活动编辑器)
  await window.keyboard.press('ControlOrMeta+Shift+O');
  const dialog = window.locator('[role="dialog"]');
  await window.keyboard.type('Gamma');
  await expect(dialog.getByRole('option').first()).toContainText('## Gamma');
  await window.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => selectionHeading(window)).toBe('Gamma');
});
