// 切走过的 Markdown tab 经「打开并定位」重新打开(在文件中查找结果 / other.md#标题 链接 / 后退)→ 停在定位处,不被切回时的
// 阅读位置守住(markdown-scroll-hold)拉回旧位置(第 143 轮:定位与恢复同帧,ResizeObserver 首次回调按旧锚点拉回)。
// VSCode Markdown 预览打开时以定位行为初始行,之后的定位不被恢复覆盖(preview-src/index.ts)。
// BDD: src/__tests__/editor-view-state/(README「切 tab 回来」)、src/__tests__/search-open-markdown/
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';

const QUERY = /^(搜索|Search|검색)$/;
const STATUS = '[data-testid=search-panel] [data-search-status]';
const BACK = process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft';

const LONG = ['# Long doc', ''];
for (let i = 0; i < 80; i++) LONG.push(`Paragraph ${i} ${i === 70 ? 'has the zebra word' : 'is filler text'}.`, '');
const DOC = ['[other](./sub/other.md#section-b) · [Section 50](#section-50)', ...Array.from({ length: 60 }, (_, i) => ['', `## Section ${i + 1}`, '', `text ${i + 1}`]).flat(), ''];
const OTHER = ['# Other', '', ...Array.from({ length: 120 }, (_, i) => `filler ${i + 1}\n`), '## Section B', '', 'b body', ''];

const pm = (win: Page) => win.locator('main .milkdown .ProseMirror');
const scrollerOf = (win: Page) => win.locator('main .milkdown').locator('xpath=ancestor::div[contains(@class,"overflow-auto")][1]');

/** 打开 Markdown 文件、切到 mode、滚到 300(切走时记下的阅读位置)。 */
async function openAt300(win: Page, segments: string[], mode: 'preview' | 'edit', firstText: string): Promise<void> {
  await openWorkspaceFile(win, segments);
  await editorModeButton(win, mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW).click();
  await expect(pm(win).locator('h1, h2').first()).toHaveText(firstText, { timeout: 10_000 });
  await scrollerOf(win).evaluate((el) => {
    el.scrollTop = 300;
  });
  await win.waitForTimeout(400);
}

/** 守住若误拉回会在恢复后的几帧内发生:等过这段再量,目标须在滚动容器视口内。 */
async function expectInScroller(win: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible({ timeout: 10_000 });
  await win.waitForTimeout(1000);
  const t = (await target.boundingBox())!;
  const s = (await scrollerOf(win).boundingBox())!;
  expect(t.y).toBeGreaterThanOrEqual(s.y);
  expect(t.y + t.height).toBeLessThanOrEqual(s.y + s.height);
}

for (const mode of ['preview', 'edit'] as const) {
  test(`${mode}:切走后经搜索结果重新打开到第 70 段 → 匹配在视口内`, async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'long.md'), LONG.join('\n'));
    await openAt300(window, ['long.md'], mode, 'Long doc');
    await openWorkspaceFile(window, ['src', 'a.ts']);
    await expect(window.locator('main .cm-content')).toBeVisible();

    await waitForTestHooks(window);
    await window.keyboard.press('ControlOrMeta+Shift+KeyF');
    const input = window.getByRole('textbox', { name: QUERY });
    await expect(input).toBeFocused({ timeout: 10_000 });
    await input.fill('zebra');
    await expect(window.locator(STATUS)).toContainText(/1/, { timeout: 10_000 });
    await window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ }).getByRole('treeitem').nth(1).click();

    await expect(pm(window).locator('h1')).toHaveText('Long doc', { timeout: 10_000 });
    await expectInScroller(window, pm(window).getByText(/Paragraph 70 has the zebra word/));
  });

  test(`${mode}:切走过的 other.md 经 doc.md 里的 other.md#section-b 链接重新打开 → 标题在视口内`, async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'doc.md'), DOC.join('\n'));
    mkdirSync(path.join(workspaceRoot, 'sub'));
    writeFileSync(path.join(workspaceRoot, 'sub', 'other.md'), OTHER.join('\n'));
    await openAt300(window, ['sub', 'other.md'], mode, 'Other');
    await openWorkspaceFile(window, ['doc.md']);
    await editorModeButton(window, mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW).click();
    const link = window.locator('main .milkdown a', { hasText: 'other' });
    await expect(link).toBeVisible({ timeout: 10_000 });
    await link.click(mode === 'edit' ? { modifiers: ['ControlOrMeta'] } : {});

    await expect(window.locator('header').first()).toContainText('other.md', { timeout: 10_000 });
    await expectInScroller(window, window.locator('main .milkdown h2[id="section-b"]'));
  });

  test(`${mode}:锚点跳到 Section 50 后滚回、切到别的 tab,⌃- 后退回 doc.md → 回到 Section 50`, async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'doc.md'), DOC.join('\n'));
    await openWorkspaceFile(window, ['doc.md']);
    await editorModeButton(window, mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW).click();
    const link = window.locator('main .milkdown a', { hasText: 'Section 50' });
    await expect(link).toBeVisible({ timeout: 10_000 });
    await link.click(mode === 'edit' ? { modifiers: ['ControlOrMeta'] } : {});
    const heading = window.locator('main .milkdown h2[id="section-50"]');
    await expect(heading).toBeInViewport({ timeout: 10_000 });
    // 滚回 300 后切走:切回时守住的是 300 一带,后退要定位的是 Section 50
    await scrollerOf(window).evaluate((el) => {
      el.scrollTop = 300;
    });
    await window.waitForTimeout(400);
    await expect(heading).not.toBeInViewport();
    await openWorkspaceFile(window, ['src', 'a.ts']);
    await expect(window.locator('main .cm-content')).toBeVisible();

    await window.locator('main .cm-content').click();
    await window.keyboard.press(BACK);
    await expect(window.locator('header').first()).toContainText('doc.md', { timeout: 10_000 });
    await expectInScroller(window, heading);
  });
}
