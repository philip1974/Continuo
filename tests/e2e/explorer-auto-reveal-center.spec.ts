// 资源管理器跟随活动编辑器(explorer.autoReveal)的滚动:照 VSCode explorerView.selectResource ——
// 目标行未完整可见 → 居中(tree.reveal(item, 0.5));已完整可见 → 不滚动。
// BDD: src/__tests__/explorer-auto-reveal/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test as base, expect } from './fixtures/with-workspace';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette, openQuickOpen, quickOpenInput } from './helpers/palette';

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

// 侧栏隐藏时不定位(VSCode selectResource 在 !isBodyVisible() 时返回),再显示时按活动文件定位(onDidChangeBodyVisibility →
// selectActiveFile(true));「在资源管理器视图中显示」先显示侧栏再定位。两者都按显示后的视口居中。
const sidebar = (window: Page) => window.locator('aside[data-workbench-part="sidebar"]');

async function expectCentered(window: Page, p: string): Promise<void> {
  await expect(rowOf(window, p)).toHaveAttribute('aria-selected', 'true');
  await expect(async () => {
    const g = await geometry(window, p);
    expect(g.viewport).toBeGreaterThan(0);
    expect(Math.abs(g.scrollTop - centered(g))).toBeLessThanOrEqual(1);
    expect(g.top - g.scrollTop).toBeGreaterThan(g.height);
  }).toPass({ timeout: 5_000 });
}

test('侧栏隐藏时 ⌘P 打开视口外的文件 → 再显示侧栏时该行选中并居中', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+b');
  await expect(sidebar(window)).toBeHidden();
  await quickOpen(window, name(120));
  await window.keyboard.press('ControlOrMeta+b');
  await expect(sidebar(window)).toBeVisible();
  await expectCentered(window, path.join(workspaceRoot, name(120)));
});

test('树滚回顶部后隐藏侧栏,「在资源管理器视图中显示活动文件」→ 显示侧栏,该行居中(不贴上沿)', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible({ timeout: 10_000 });
  const far = path.join(workspaceRoot, name(120));
  await quickOpen(window, name(120));
  await expectCentered(window, far);
  // 树滚回顶部(f120 仍是选中项)
  await rowOf(window, path.join(workspaceRoot, name(0)))
    .or(rowOf(window, far))
    .first()
    .evaluate((row) => {
      row.closest('[role="tree"]')!.parentElement!.scrollTop = 0;
    });
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible();
  await window.keyboard.press('ControlOrMeta+b');
  await expect(sidebar(window)).toBeHidden();
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Reveal Active File in Explorer');
  await window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /(在资源管理器视图中显示活动文件|Reveal Active File in Explorer View|탐색기 보기에서 활성 파일 표시)/ })
    .first()
    .click();
  await expect(sidebar(window)).toBeVisible();
  await expectCentered(window, far);
});

// 显式「在资源管理器视图中显示」优先于跟随活动文件(VSCode REVEAL_IN_EXPLORER 在 select 期间临时 autoReveal=false):
// 侧栏显示触发的跟随不把目标换成活动文件。
test('侧栏隐藏时右键非活动 tab「在资源管理器视图中显示」→ 选中该 tab 的文件并居中,不选中活动文件', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible({ timeout: 10_000 });
  const far = path.join(workspaceRoot, name(120));
  await quickOpen(window, name(120));
  await expectCentered(window, far);
  await rowOf(window, far).evaluate((row) => {
    row.closest('[role="tree"]')!.parentElement!.scrollTop = 0;
  });
  await expect(rowOf(window, path.join(workspaceRoot, name(0)))).toBeVisible();
  await window.keyboard.press('ControlOrMeta+b');
  await expect(sidebar(window)).toBeHidden();
  await quickOpen(window, name(10));
  await window.getByRole('tab', { name: new RegExp(name(120).replace('.', '\\.')) }).first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(在资源管理器视图中显示|Reveal in Explorer View|탐색기 보기에 표시)$/ }).click();
  await expect(sidebar(window)).toBeVisible();
  // 居中且不被库聚焦定时器里的 scrollToItem(按旧滚动位置算)改成贴下沿
  await expectCentered(window, far);
  await window.waitForTimeout(200);
  await expectCentered(window, far);
  // 只有 f120 选中(跟随活动文件会改选 f010)
  await expect(window.locator('[role=treeitem][aria-selected=true]')).toHaveCount(1);
});
