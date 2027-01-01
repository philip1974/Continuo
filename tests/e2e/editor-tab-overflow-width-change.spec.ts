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
import { openQuickOpen, quickOpenInput } from './helpers/palette';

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

/**
 * 等到激活 tab 完全可见、两侧渐隐与当前滚动位置一致后返回状态。渐隐经 React state 在滚动之后的下一次提交才更新,
 * 激活 tab 一滚入就立即读渐隐会偶发读到旧值;渐隐始终不更新则轮询超时失败。
 */
async function settledTabBar(page: Page): Promise<TabBarState> {
  let state: TabBarState | undefined;
  await expect
    .poll(
      async () => {
        state = await tabBarState(page);
        return (
          state.activeFullyVisible &&
          state.fadeEndShown === state.scrollLeft + state.clientWidth < state.scrollWidth - 1 &&
          state.fadeStartShown === state.scrollLeft > 0
        );
      },
      { timeout: 5_000 },
    )
    .toBe(true);
  return state!;
}

const nameRe = (name: string) => name.replace(/\./g, '\\.');

/** 建 git 仓库、按顺序打开 14 个文件(最后一个激活),返回编辑器 tab 栏。 */
async function openOverflowTabs(window: Page, workspaceRoot: string) {
  for (const name of NAMES) writeFileSync(path.join(workspaceRoot, name), `export const v = 0;\n`);
  initRepo(workspaceRoot);
  await expect(explorerTreeItem(window, /^README\.md$/)).toBeVisible({ timeout: 10_000 });
  for (const name of NAMES) await openTreeItem(window, new RegExp(`^${nameRe(name)}$`));
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.getByRole('tab')).toHaveCount(NAMES.length, { timeout: 10_000 });
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText(new RegExp(`^${nameRe(NAMES.at(-1)!)}`));
  return tabs;
}

/** 外部修改全部文件 → 每个 tab 出现 M(变宽,tab 栏自身尺寸不变)。page:tab 栏所在窗口(popout 子窗时传子窗)。 */
async function modifyAllExternally(page: Page, workspaceRoot: string, widthBefore: number): Promise<void> {
  for (const name of NAMES) writeFileSync(path.join(workspaceRoot, name), `export const v = 1;\n`);
  const tabs = page.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.locator('[data-git-letter]')).toHaveCount(NAMES.length, { timeout: 15_000 });
  await expect.poll(async () => (await tabBarState(page)).scrollWidth, { timeout: 5_000 }).toBeGreaterThan(widthBefore);
}

test('14 个 tab 溢出,外部修改后 tab 出现 M 变宽:激活 tab 仍完全可见,渐隐按新内容宽更新', async ({ window, workspaceRoot }) => {
  test.setTimeout(120_000);
  const tabs = await openOverflowTabs(window, workspaceRoot);

  // 前提:溢出,激活的最后一个 tab 完全可见(已滚到底:右侧无渐隐、左侧有)
  const before = await settledTabBar(window);
  expect(before.scrollWidth).toBeGreaterThan(before.clientWidth);
  expect(before.fadeEndShown).toBe(false);
  expect(before.fadeStartShown).toBe(true);

  await modifyAllExternally(window, workspaceRoot, before.scrollWidth);
  expect((await tabBarState(window)).clientWidth).toBe(before.clientWidth);

  // 渐隐与滚动位置一致(settledTabBar 等到一致);右缘贴齐 → 右侧无遮挡
  const after = await settledTabBar(window);
  expect(after.fadeEndShown).toBe(false);
  expect(after.fadeStartShown).toBe(true);

  // 滚到最左:右侧确有被遮住的 tab → 右渐隐显示(按变宽后的内容宽)
  await tabs.evaluate((list) => {
    list.scrollLeft = 0;
  });
  await expect.poll(async () => (await tabBarState(window)).fadeEndShown, { timeout: 5_000 }).toBe(true);
});

// popout 子窗里的 tab 栏:观察须用子窗自己的 ResizeObserver(主窗的观察者要等主窗下一次渲染才派发)。主窗收起侧栏与状态栏、
// 只剩空编辑器组,外部修改后主窗不重绘;子窗里 tab 变宽,激活 tab 仍滚入、渐隐随之更新。
test('编辑器组移到新窗口后 tab 变宽(主窗空闲):子窗里激活 tab 仍完全可见,渐隐随之更新', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  test.setTimeout(120_000);
  await openOverflowTabs(window, workspaceRoot);
  const run = (id: string) => window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);
  await run('workbench.action.moveEditorGroupToNewWindow');
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  const tabs = child.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.getByRole('tab')).toHaveCount(NAMES.length, { timeout: 10_000 });
  await expect.poll(async () => (await tabBarState(child)).activeFullyVisible, { timeout: 5_000 }).toBe(true);
  const before = await tabBarState(child);
  expect(before.scrollWidth).toBeGreaterThan(before.clientWidth);

  // 主窗收起会随 git 状态重绘的部分(资源管理器装饰、状态栏)
  await run('explorer.toggleSidebar');
  await run('workbench.action.toggleStatusbarVisibility');
  await expect(window.locator('[role=tree]')).toBeHidden({ timeout: 5_000 });

  // 只在子窗里改 tab 宽(不经任何应用状态,主窗必然不重绘):各 tab 加宽 → 激活 tab 被挤出后仍滚入
  await tabs.evaluate((list) => {
    for (const item of list.querySelectorAll<HTMLElement>('.wm-tab-nav-item')) item.style.minWidth = `${item.offsetWidth + 24}px`;
  });
  await expect.poll(async () => (await tabBarState(child)).scrollWidth, { timeout: 5_000 }).toBeGreaterThan(before.scrollWidth);
  expect((await settledTabBar(child)).fadeEndShown).toBe(false);
  await tabs.evaluate((list) => {
    for (const item of list.querySelectorAll<HTMLElement>('.wm-tab-nav-item')) item.style.minWidth = '';
  });
  await expect.poll(async () => (await tabBarState(child)).scrollWidth, { timeout: 5_000 }).toBe(before.scrollWidth);

  // 外部修改 → 子窗 tab 出现 M 变宽
  await modifyAllExternally(child, workspaceRoot, before.scrollWidth);
  expect((await settledTabBar(child)).fadeEndShown).toBe(false);

  // 滚到最左:子窗 tab 栏的滚动更新渐隐
  await tabs.evaluate((list) => {
    list.scrollLeft = 0;
  });
  await expect.poll(async () => (await tabBarState(child)).fadeEndShown, { timeout: 5_000 }).toBe(true);
});

// 标签栏隐藏再显示:tab 栏是新挂的 DOM、tab 列表没变。滚入与渐隐要绑到新挂的 tab 栏 —— 隐藏期间快速打开切过去的 tab
// 显示后滚入;之后 git 字母出现 tab 变宽,激活 tab 仍完全可见、渐隐随之更新。
test('隐藏标签栏期间切到最后一个 tab,再显示:滚入可见;之后 tab 变宽仍滚入、渐隐随之更新', async ({ window, workspaceRoot }) => {
  test.setTimeout(120_000);
  const tabs = await openOverflowTabs(window, workspaceRoot);
  // 切到第一个 tab:tab 栏滚到最左
  await tabs.getByRole('tab', { name: new RegExp(`^${nameRe(NAMES[0]!)}`) }).click();
  await expect.poll(async () => (await tabBarState(window)).scrollLeft, { timeout: 5_000 }).toBe(0);

  const run = (id: string) => window.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);
  await run('workbench.action.hideEditorTabs');
  await expect(tabs).toHaveCount(0, { timeout: 5_000 });
  // 隐藏期间用快速打开切到最后一个文件
  const last = NAMES.at(-1)!;
  await openQuickOpen(window);
  await quickOpenInput(window).fill(last);
  await expect(window.locator(`.wm-modal-content li[title="${last}"]`)).toHaveCount(1, { timeout: 15_000 });
  await window.keyboard.press('Enter');
  await expect(quickOpenInput(window)).toBeHidden({ timeout: 5_000 });

  await run('workbench.action.showMultipleEditorTabs');
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText(new RegExp(`^${nameRe(last)}`), { timeout: 5_000 });
  await expect.poll(async () => (await tabBarState(window)).activeFullyVisible, { timeout: 5_000 }).toBe(true);
  const shown = await tabBarState(window);
  expect(shown.fadeStartShown).toBe(true);
  expect(shown.fadeEndShown).toBe(false);

  // 外部修改全部文件 → tab 变宽:激活 tab 仍完全可见
  await modifyAllExternally(window, workspaceRoot, shown.scrollWidth);
  await expect.poll(async () => (await tabBarState(window)).activeFullyVisible, { timeout: 5_000 }).toBe(true);

  // 滚到最左:渐隐跟随新 tab 栏的滚动
  await tabs.evaluate((list) => {
    list.scrollLeft = 0;
  });
  await expect.poll(async () => (await tabBarState(window)).fadeEndShown, { timeout: 5_000 }).toBe(true);
  expect((await tabBarState(window)).fadeStartShown).toBe(false);
});
