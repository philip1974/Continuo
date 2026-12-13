// 资源管理器深层缩进不横向滚动(VSCode workbench.list.horizontalScrolling 默认 false:`.monaco-list-row { overflow: hidden }`,
// 缩进超出侧栏宽度的部分裁掉)。侧栏默认 280、缩进 16,25 层嵌套的最深行缩进 404px > 列表宽:展开到最深、聚焦最深行后
// 列表 scrollLeft 仍为 0、scrollWidth ≤ clientWidth;Home 回首行,首行完整在视口内。
// BDD: src/__tests__/explorer-tree/explorer-no-horizontal-scroll.spec.tsx
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect } from './fixtures/with-workspace';

const DEPTH = 24;
const dirs = Array.from({ length: DEPTH }, (_, i) => `d${String(i + 1).padStart(2, '0')}`);
const LEAF = 'deepest-file-with-a-rather-long-name.ts';

const test = base.extend({
  workspaceRoot: async ({ workspaceRoot }, use) => {
    const deepest = path.join(workspaceRoot, 'deep', ...dirs);
    mkdirSync(deepest, { recursive: true });
    writeFileSync(path.join(deepest, LEAF), '');
    await use(workspaceRoot);
  },
});

const SCROLLER = '[data-explorer-file-tree]';
const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
const scrollState = (window: Page) =>
  window.locator(SCROLLER).evaluate((tree) => {
    const s = tree.parentElement as HTMLElement;
    return { scrollLeft: s.scrollLeft, scrollWidth: s.scrollWidth, clientWidth: s.clientWidth };
  });

test('25 层嵌套:展开到最深并聚焦最深行,列表不横向滚动;Home 回首行完整可见', async ({ window, workspaceRoot }) => {
  let p = path.join(workspaceRoot, 'deep');
  for (const d of ['', ...dirs]) {
    if (d !== '') p = path.join(p, d);
    const row = rowOf(window, p);
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click(); // 单击目录 = 展开
    await expect(row).toHaveAttribute('aria-expanded', 'true');
  }
  const leaf = rowOf(window, path.join(p, LEAF));
  await expect(leaf).toBeVisible({ timeout: 10_000 });
  await leaf.click();
  await expect(leaf).toBeFocused();
  // 最深行确实缩进超出列表宽(否则本用例无鉴别力)
  const padding = await leaf.evaluate((el) => parseFloat((el as HTMLElement).style.paddingLeft));
  const before = await scrollState(window);
  expect(padding).toBeGreaterThan(before.clientWidth);
  await window.waitForTimeout(200);
  const s = await scrollState(window);
  expect(s.scrollLeft).toBe(0);
  expect(s.scrollWidth).toBeLessThanOrEqual(s.clientWidth);

  await window.keyboard.press('Home');
  const first = window.locator('[role=treeitem]').first();
  await expect(first).toBeFocused();
  await window.waitForTimeout(200);
  expect((await scrollState(window)).scrollLeft).toBe(0);
  const inView = await first.evaluate((el, sel) => {
    const box = document.querySelector(sel)!.parentElement!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  }, SCROLLER);
  expect(inView).toBe(true);
});
