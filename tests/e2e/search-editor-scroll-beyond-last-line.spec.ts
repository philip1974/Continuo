// 搜索编辑器结果区跟随 editor.scrollBeyondLastLine(默认开;VSCode 搜索编辑器沿用 editor.*):真实滚轮滚到底时最后一行可以到达视口顶部;
// 关掉设置后最后一行停在底部。BDD: src/__tests__/editor-scroll-beyond-last-line/、src/__tests__/search-editor/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';

const SCROLLER = '[data-search-editor] .cm-scroller';
const LINES = Array.from({ length: 200 }, (_, i) => `  ${i + 1}: row ${i + 1} qzxj`);

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui637-se-ws-'));
    const results = ['# Query: qzxj', '', '200 results - 1 file', '', 'long.txt:', ...LINES, ''].join('\n');
    writeFileSync(path.join(root, 's.code-search'), results);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

/** 最后一行相对滚动区的位置:顶部距离 / 底部距离(px)。 */
function lastLineOffsets(window: Page): Promise<{ fromTop: number; fromBottom: number }> {
  return window.locator(SCROLLER).evaluate((scroller) => {
    const lines = scroller.querySelectorAll('.cm-line');
    const last = lines[lines.length - 1]!.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    return { fromTop: last.top - box.top, fromBottom: box.bottom - last.bottom };
  });
}

async function wheelToEnd(window: Page): Promise<void> {
  const box = (await window.locator(SCROLLER).boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 40; i++) await window.mouse.wheel(0, 2000);
  await expect
    .poll(() => window.locator(SCROLLER).evaluate((s) => s.scrollHeight - s.clientHeight - s.scrollTop))
    .toBeLessThan(2);
}

test('默认:结果区滚轮滚到底,最后一行到达视口顶部;关掉设置后最后一行停在视口底部', async ({ window }) => {
  await openTreeItem(window, /^s\.code-search$/);
  await expect(window.locator('[data-search-editor] .cm-content')).toContainText('row 1 qzxj', { timeout: 10_000 });
  await wheelToEnd(window);
  await expect(window.locator('[data-search-editor] .cm-line').last()).toHaveText('');
  const on = await lastLineOffsets(window);
  expect(on.fromTop).toBeLessThan(40);

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.scrollBeyondLastLine', false));
  await wheelToEnd(window);
  const off = await lastLineOffsets(window);
  expect(off.fromBottom).toBeLessThan(40);
  expect(off.fromTop).toBeGreaterThan(100);
});
