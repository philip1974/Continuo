// tab 宽度在提交之外变化(git 装饰字母随外部修改出现)时,tab 栏自身尺寸不变、只有内容宽变:激活 tab 仍滚入可见区、
// 两侧渐隐按新的内容宽更新(VSCode 标签重绘后 layout → doLayoutTabsNonWrapping 滚入活动 tab、更新滚动阴影)。
// BDD: src/__tests__/editor-header/(tab 栏溢出)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_TABS } from './helpers/editor';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';

const NAMES = Array.from({ length: 14 }, (_, i) => `overflow-file-${String(i + 1).padStart(2, '0')}.ts`);

function initRepo(root: string): void {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', '-c', 'commit.gpgsign=false', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
}

interface TabBarState {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  activeFullyVisible: boolean;
  fadeEndShown: boolean;
  fadeStartShown: boolean;
}

function tabBarState(window: Page): Promise<TabBarState> {
  return window
    .getByRole('tablist', { name: EDITOR_TABS })
    .evaluate((list) => {
      const active = list.querySelector('[role=tab][aria-selected="true"]')!;
      const item = active.closest('.wm-tab-nav-item') ?? active;
      const view = list.getBoundingClientRect();
      const tab = item.getBoundingClientRect();
      const wrapper = list.parentElement!;
      const shown = (id: string) => !wrapper.querySelector(`[data-testid="${id}"]`)!.classList.contains('opacity-0');
      return {
        scrollLeft: list.scrollLeft,
        clientWidth: list.clientWidth,
        scrollWidth: list.scrollWidth,
        activeFullyVisible: tab.left >= view.left - 0.5 && tab.right <= view.right + 0.5,
        fadeEndShown: shown('tab-overflow-fade-end'),
        fadeStartShown: shown('tab-overflow-fade-start'),
      };
    });
}

test('14 个 tab 溢出,外部修改后 tab 出现 M 变宽:激活 tab 仍完全可见,渐隐按新内容宽更新', async ({ window, workspaceRoot }) => {
  test.setTimeout(120_000);
  for (const name of NAMES) writeFileSync(path.join(workspaceRoot, name), `export const v = 0;\n`);
  initRepo(workspaceRoot);
  await expect(explorerTreeItem(window, /^README\.md$/)).toBeVisible({ timeout: 10_000 });
  for (const name of NAMES) await openTreeItem(window, new RegExp(`^${name.replace(/\./g, '\\.')}$`));
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.getByRole('tab')).toHaveCount(NAMES.length, { timeout: 10_000 });
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText(new RegExp(`^${NAMES.at(-1)!.replace(/\./g, '\\.')}`));

  // 前提:溢出,激活的最后一个 tab 完全可见(已滚到底:右侧无渐隐、左侧有)
  await expect.poll(async () => (await tabBarState(window)).activeFullyVisible, { timeout: 5_000 }).toBe(true);
  const before = await tabBarState(window);
  expect(before.scrollWidth).toBeGreaterThan(before.clientWidth);
  expect(before.fadeEndShown).toBe(false);
  expect(before.fadeStartShown).toBe(true);

  // 外部修改全部文件 → 每个 tab 出现 M(变宽),tab 栏自身尺寸不变
  for (const name of NAMES) writeFileSync(path.join(workspaceRoot, name), `export const v = 1;\n`);
  await expect(tabs.locator('[data-git-letter]')).toHaveCount(NAMES.length, { timeout: 15_000 });
  await expect.poll(async () => (await tabBarState(window)).scrollWidth, { timeout: 5_000 }).toBeGreaterThan(before.scrollWidth);
  expect((await tabBarState(window)).clientWidth).toBe(before.clientWidth);

  await expect.poll(async () => (await tabBarState(window)).activeFullyVisible, { timeout: 5_000 }).toBe(true);
  const after = await tabBarState(window);
  // 渐隐与滚动位置一致(右缘贴齐 → 右侧无遮挡)
  expect(after.fadeEndShown).toBe(after.scrollLeft + after.clientWidth < after.scrollWidth - 1);
  expect(after.fadeEndShown).toBe(false);
  expect(after.fadeStartShown).toBe(true);

  // 滚到最左:右侧确有被遮住的 tab → 右渐隐显示(按变宽后的内容宽)
  await tabs.evaluate((list) => {
    list.scrollLeft = 0;
  });
  await expect.poll(async () => (await tabBarState(window)).fadeEndShown, { timeout: 5_000 }).toBe(true);
});
