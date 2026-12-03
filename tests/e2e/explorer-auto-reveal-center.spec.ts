// 资源管理器跟随活动编辑器(explorer.autoReveal)的滚动:照 VSCode explorerView.selectResource ——
// 目标行未完整可见 → 居中(tree.reveal(item, 0.5));已完整可见 → 不滚动。
// BDD: src/__tests__/explorer-auto-reveal/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect } from './fixtures/with-workspace';
import { openQuickOpen, quickOpenInput } from './helpers/palette';

const name = (i: number) => `f${String(i).padStart(3, '0')}.txt`;
// 150 个文件在应用启动前建好(启动后再建会触发大量 watcher 刷新,与本规范无关)
const test = base.extend({
  workspaceRoot: async ({ workspaceRoot }, use) => {
    for (let i = 0; i < 150; i++) writeFileSync(path.join(workspaceRoot, name(i)), `${i}\n`);
    await use(workspaceRoot);
  },
});

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);

async function quickOpen(window: Page, file: string): Promise<void> {
  await openQuickOpen(window);
  await window.keyboard.type(file);
  await expect(window.getByRole('option', { name: new RegExp(file.replace('.', '\\.')) }).first()).toBeVisible();
  await window.keyboard.press('Enter');
  await expect(quickOpenInput(window)).toBeHidden();
}

/** 行顶(列表内偏移)、行高、滚动位置、可视高度、最大滚动位置。 */
function geometry(window: Page, p: string) {
  return rowOf(window, p).evaluate((row) => {
    const scroller = row.closest('[role="tree"]')!.parentElement!;
    const m = /translateY\(([-\d.]+)px\)/.exec((row as HTMLElement).style.transform);
    return {
      top: Number(m?.[1]),
      height: (row as HTMLElement).offsetHeight,
      scrollTop: scroller.scrollTop,
      viewport: scroller.clientHeight,
      max: scroller.scrollHeight - scroller.clientHeight,
    };
  });
}

/** VSCode list.reveal(index, 0.5):scrollTop = 行顶 − (可视高 − 行高) / 2,夹在 [0, 最大滚动]。 */
const centered = (g: { top: number; height: number; viewport: number; max: number }) =>
  Math.min(g.max, Math.max(0, g.top - (g.viewport - g.height) / 2));

test('⌘P 打开视口外的文件 → 树里该行居中;再打开已完整可见的文件 → 不滚动', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible({ timeout: 10_000 });

  const far = path.join(workspaceRoot, name(120));
  await quickOpen(window, name(120));
  await expect(rowOf(window, far)).toHaveAttribute('aria-selected', 'true');
  await expect(async () => {
    const g = await geometry(window, far);
    expect(g.max).toBeGreaterThan(0);
    expect(Math.abs(g.scrollTop - centered(g))).toBeLessThanOrEqual(1);
    // 真正在中间(不是贴底):行顶离视口上沿 > 行高
    expect(g.top - g.scrollTop).toBeGreaterThan(g.height);
  }).toPass({ timeout: 5_000 });

  const back = path.join(workspaceRoot, name(10));
  await quickOpen(window, name(10));
  await expect(rowOf(window, back)).toHaveAttribute('aria-selected', 'true');
  await expect(async () => {
    const g = await geometry(window, back);
    expect(Math.abs(g.scrollTop - centered(g))).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5_000 });

  // 已完整可见(紧邻的下一行)→ 选中跟过去,滚动位置不变
  const before = (await geometry(window, back)).scrollTop;
  const near = path.join(workspaceRoot, name(11));
  await quickOpen(window, name(11));
  await expect(rowOf(window, near)).toHaveAttribute('aria-selected', 'true');
  await window.waitForTimeout(200);
  expect((await geometry(window, near)).scrollTop).toBe(before);
});
