// 窗口 / 布局尺寸(第 170 轮 B 组;BDD: src/__tests__/explorer-sidebar/、icon-sidebar/、workspace-search/ 1a、dock-group-sizes/):
//  1. 显隐活动栏(窗口宽不变、侧栏左边缘移动)后资源管理器侧栏按新可用宽重算,不把编辑区挤到窗口外
//  2. 最小窗口里活动栏图标多时,底部「设置」齿轮仍在活动栏内可点(上半部分纵向滚动)
//  3. 活动栏收起再展开搜索:侧栏组保持收起前的宽
//  4. 窗口变窄时资源管理器侧栏先让位,编辑组至少 220(搜索组 170 + 编辑组)
//  5. 最小高度窗口纵向三组都在 dock 区内(组最小高 70)
//  第 171 轮 A1:活动栏溢出时裁剪框不压齿轮;搜索关着时重置布局清记住的宽;调试组已开时 ⇧⌘F 搜索加入该组
//  第 172 轮 A1:重置布局不换侧栏前台视图;窗口变窄用例按缩小后的几何轮询
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';

const SEARCH = /^(搜索|Search|검색)$/;
const SETTINGS_NAME = /^(设置|Settings|설정)$/;
const activityBar = (window: Page) => window.locator('aside[data-workbench-part="activitybar"]');
const sidebar = (window: Page) => window.locator('aside[data-workbench-part="sidebar"]');
const separator = (window: Page) => sidebar(window).locator('[role=separator]');

const setSize = (app: ElectronApplication, w: number, h: number) =>
  app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setSize(width!, height!), [w, h]);

async function resize(app: ElectronApplication, window: Page, w: number, h: number): Promise<void> {
  await setSize(app, w, h);
  await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBe(w);
  await expect.poll(() => window.evaluate(() => globalThis.innerHeight)).toBeLessThanOrEqual(h);
}

const runCommand = (window: Page, id: string) =>
  window.evaluate((commandId) => globalThis.__continuoTest!.executeCommand(commandId), id);

const mainBox = (window: Page) =>
  window.evaluate(() => {
    const r = document.querySelector('main')!.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
  });

const groupRects = (window: Page) =>
  window.evaluate(() =>
    [...document.querySelectorAll('main .dv-groupview')].map((g) => {
      const r = g.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    }),
  );

async function openReadme(window: Page): Promise<void> {
  await waitForTestHooks(window);
  await window.locator('text=README.md').first().dblclick();
  await expect(window.locator('[data-editor-panel-root] .cm-content').first()).toBeVisible({ timeout: 15_000 });
}

test('显隐活动栏后侧栏按新可用宽重算:aria-valuemax 随之变化,dock 区至少留两组(编辑组 220 + 100)', async ({
  window,
  electronApp,
}) => {
  await openReadme(window);
  await resize(electronApp, window, 1200, 800);
  await window.locator('[data-editor-panel-root] .cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2, { timeout: 10_000 });
  await separator(window).focus();
  await window.keyboard.press('End');
  await runCommand(window, 'workbench.action.toggleActivityBarVisibility');
  await expect(activityBar(window)).toHaveCount(0);
  await resize(electronApp, window, 650, 800);
  // 活动栏隐藏:可用 650,两编辑组最小 200 → 留 320
  await expect(separator(window)).toHaveAttribute('aria-valuemax', String(650 - 320));

  await runCommand(window, 'workbench.action.toggleActivityBarVisibility');
  await expect(activityBar(window)).toBeVisible();
  await expect(separator(window)).toHaveAttribute('aria-valuemax', String(650 - 48 - 320));
  await expect.poll(async () => Math.round((await mainBox(window)).width)).toBeGreaterThanOrEqual(320);
  for (const g of await groupRects(window)) expect(g.right).toBeLessThanOrEqual(650.5);
});

test('最小窗口 + 活动栏图标多:底部「设置」齿轮仍在活动栏内,点击打开设置', async ({ window, electronApp }) => {
  await waitForTestHooks(window);
  await resize(electronApp, window, 400, 270);
  // 克隆 3 个图标进上半部分(模拟插件 ribbon;去掉名称免与内置按钮混淆)
  await window.evaluate(() => {
    const bar = document.querySelector('aside[data-workbench-part="activitybar"]')!;
    const top = bar.firstElementChild!;
    const source = top.querySelector('button')!;
    for (let i = 0; i < 3; i += 1) {
      const clone = source.cloneNode(true) as HTMLElement;
      clone.removeAttribute('title');
      clone.removeAttribute('aria-label');
      clone.setAttribute('aria-hidden', 'true');
      clone.tabIndex = -1;
      top.appendChild(clone);
    }
  });
  const gear = activityBar(window).getByRole('button', { name: SETTINGS_NAME });
  const hit = await gear.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const bar = el.closest('aside')!.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { inside: r.bottom <= bar.bottom + 0.5 && r.top >= bar.top - 0.5, hit: at !== null && el.contains(at) };
  });
  expect(hit).toEqual({ inside: true, hit: true });
  // 图标不被压扁
  const heights = await activityBar(window)
    .locator('button')
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  for (const h of heights) expect(h).toBe(36);
  await gear.click();
  await expect(window.locator('[role=tab][data-panel-id="settings"]')).toBeVisible({ timeout: 10_000 });
});

// 第 171 轮 A1-1:溢出时上半部分的裁剪框不伸进齿轮(-my-1 的 -mb-1 让它压住齿轮顶部 4px),滚到底时最后一个图标与齿轮有间距;
// 正常高度图标位置不变
test('最小窗口 + 活动栏图标多:上半部分裁剪框底 ≤ 齿轮顶 − 4,滚到底时最后图标与齿轮有 4px 间距;正常高度首个图标不动', async ({
  window,
  electronApp,
}) => {
  await waitForTestHooks(window);
  await resize(electronApp, window, 1200, 800);
  const firstOffset = () =>
    window.evaluate(() => {
      const bar = document.querySelector('aside[data-workbench-part="activitybar"]')!;
      return Math.round(bar.querySelector('button')!.getBoundingClientRect().top - bar.getBoundingClientRect().top);
    });
  expect(await firstOffset()).toBe(8);
  await resize(electronApp, window, 400, 270);
  await window.evaluate(() => {
    const bar = document.querySelector('aside[data-workbench-part="activitybar"]')!;
    const top = bar.firstElementChild!;
    const source = top.querySelector('button')!;
    for (let i = 0; i < 4; i += 1) {
      const clone = source.cloneNode(true) as HTMLElement;
      clone.removeAttribute('title');
      clone.removeAttribute('aria-label');
      clone.setAttribute('aria-hidden', 'true');
      clone.tabIndex = -1;
      top.appendChild(clone);
    }
  });
  const gear = activityBar(window).getByRole('button', { name: SETTINGS_NAME });
  const measure = () =>
    gear.evaluate((el) => {
      const top = el.closest('aside')!.firstElementChild as HTMLElement;
      top.scrollTop = top.scrollHeight;
      const last = top.lastElementChild!.getBoundingClientRect();
      return {
        overflowing: top.scrollHeight > top.clientHeight,
        boxBottom: top.getBoundingClientRect().bottom,
        lastBottom: last.bottom,
        gearTop: el.getBoundingClientRect().top,
        first: Math.round(top.firstElementChild!.getBoundingClientRect().top),
      };
    });
  const m = await measure();
  expect(m.overflowing).toBe(true);
  expect(m.boxBottom).toBeLessThanOrEqual(m.gearTop - 4 + 0.5);
  // 滚到底:最后图标下方 4px 焦点描边在裁剪框内,与齿轮间距 ≥ 4
  expect(m.lastBottom).toBeLessThanOrEqual(m.boxBottom - 4 + 0.5);
  expect(m.lastBottom).toBeLessThanOrEqual(m.gearTop - 4 + 0.5);
});

// 第 171 轮 A1-2:搜索关着时「重置布局」→ 再打开回到默认宽 280(此前仍是记住的宽)
test('搜索组拖宽后收起,重置布局,再打开:侧栏组回到 280', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1400, 800);
  const searchButton = activityBar(window).getByRole('button', { name: SEARCH });
  await searchButton.click();
  await expect(window.getByRole('textbox', { name: SEARCH })).toBeVisible({ timeout: 10_000 });
  const searchGroup = () =>
    window.evaluate(() => {
      const g = document.querySelector('[role=tab][data-panel-id="search"]')?.closest('.dv-groupview');
      return g ? Math.round(g.getBoundingClientRect().width) : -1;
    });
  await expect.poll(searchGroup).toBe(280);
  const sash = await window.evaluate(() => {
    const g = document.querySelector('[role=tab][data-panel-id="search"]')!.closest('.dv-groupview')!.getBoundingClientRect();
    return { x: g.right, y: g.top + g.height / 2 };
  });
  await window.mouse.move(sash.x, sash.y);
  await window.mouse.down();
  await window.mouse.move(sash.x + 85, sash.y, { steps: 5 });
  await window.mouse.move(sash.x + 170, sash.y, { steps: 5 });
  await window.mouse.up();
  await expect.poll(searchGroup).toBe(450);
  await searchButton.click();
  await expect(window.locator('[role=tab][data-panel-id="search"]')).toHaveCount(0);
  await runCommand(window, 'workbench.action.resetViewLocations');
  await searchButton.click();
  await expect(window.locator('[role=tab][data-panel-id="search"]')).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(searchGroup).toBe(280);
});

// 第 171 轮 A1-3:调试侧栏组已开时 ⇧⌘F → 搜索作为 tab 加入该组(与调试加入已有搜索组对称),不另起一列侧栏组
test('调试侧栏组已开时 ⇧⌘F:搜索加入调试所在组', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1400, 800);
  await activityBar(window).getByRole('button', { name: /^(运行和调试|Run and Debug|실행 및 디버그)$/ }).click();
  await expect(window.locator('[role=tab][data-panel-id^="debug"]')).toHaveCount(1, { timeout: 10_000 });
  await window.locator('[data-editor-panel-root] .cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.getByRole('textbox', { name: SEARCH })).toBeFocused({ timeout: 10_000 });
  const sameGroup = await window.evaluate(() => {
    const group = (sel: string) => document.querySelector(sel)?.closest('.dv-groupview') ?? null;
    const s = group('[role=tab][data-panel-id="search"]');
    return s !== null && s === group('[role=tab][data-panel-id^="debug"]');
  });
  expect(sameGroup).toBe(true);
  expect(await window.locator('main .dv-groupview').count()).toBe(2);
});

// 第 172 轮 A1-2:先开搜索再开调试(调试在前台),重置布局 → 此前前台换成搜索、活动栏按下状态随之变;VSCode 重置不换侧栏正显示的视图
test('重置布局不换侧栏前台视图:调试在前台时重置后仍在前台', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1400, 800);
  const searchButton = activityBar(window).getByRole('button', { name: SEARCH });
  const debugButton = activityBar(window).getByRole('button', { name: /^(运行和调试|Run and Debug|실행 및 디버그)$/ });
  await searchButton.click();
  await expect(window.getByRole('textbox', { name: SEARCH })).toBeVisible({ timeout: 10_000 });
  await debugButton.click();
  const debugTab = window.locator('[role=tab][data-panel-id^="debug"]');
  await expect(debugTab).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(debugButton).toHaveAttribute('aria-pressed', 'true');
  await runCommand(window, 'workbench.action.resetViewLocations');
  await expect(window.locator('main .dv-groupview')).toHaveCount(2);
  await expect(debugTab).toHaveAttribute('aria-selected', 'true');
  await expect(window.locator('[role=tab][data-panel-id="search"]')).toHaveAttribute('aria-selected', 'false');
  await expect(debugButton).toHaveAttribute('aria-pressed', 'true');
  await expect(searchButton).not.toHaveAttribute('aria-pressed', 'true');
});

test('活动栏收起再展开搜索:侧栏组保持收起前的宽', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1400, 800);
  const searchButton = activityBar(window).getByRole('button', { name: SEARCH });
  await searchButton.click();
  await expect(window.getByRole('textbox', { name: SEARCH })).toBeVisible({ timeout: 10_000 });
  const searchGroup = () =>
    window.evaluate(() => {
      const g = document.querySelector('[role=tab][data-panel-id="search"]')?.closest('.dv-groupview');
      return g ? Math.round(g.getBoundingClientRect().width) : -1;
    });
  await expect.poll(searchGroup).toBe(280);
  // 拖搜索组右侧分隔条到 400
  const sashX = await window.evaluate(() => {
    const g = document.querySelector('[role=tab][data-panel-id="search"]')!.closest('.dv-groupview')!.getBoundingClientRect();
    return { x: g.right, y: g.top + g.height / 2 };
  });
  await window.mouse.move(sashX.x, sashX.y);
  await window.mouse.down();
  await window.mouse.move(sashX.x + 60, sashX.y, { steps: 5 });
  await window.mouse.move(sashX.x + 120, sashX.y, { steps: 5 });
  await window.mouse.up();
  await expect.poll(searchGroup).toBe(400);

  await searchButton.click();
  await expect(window.locator('[role=tab][data-panel-id="search"]')).toHaveCount(0);
  await searchButton.click();
  await expect(window.locator('[role=tab][data-panel-id="search"]')).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(searchGroup).toBe(400);
});

test('窗口变窄:资源管理器侧栏先让位,搜索组 + 编辑组时编辑组至少 220', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1200, 800);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.getByRole('textbox', { name: SEARCH })).toBeVisible({ timeout: 10_000 });
  await resize(electronApp, window, 700, 800);
  await expect(sidebar(window)).toBeVisible();
  const editorWidth = () =>
    window.evaluate(() => {
      const g = document.querySelector('[data-editor-panel-root]')?.closest('.dv-groupview');
      return g ? Math.round(g.getBoundingClientRect().width) : -1;
    });
  // 一起轮询:编辑组在缩小前已宽于 220,只等它会在 dock 按新窗口宽重新布局前就通过,接着读到旧尺寸(组右边界 1182)
  await expect
    .poll(async () => {
      const groups = await groupRects(window);
      return (await editorWidth()) >= 220 && groups.length > 0 && groups.every((g) => g.right <= 700.5);
    })
    .toBe(true);
});

test('最小高度窗口纵向三组:三组都在 dock 区内', async ({ window, electronApp }) => {
  await openReadme(window);
  await resize(electronApp, window, 1000, 270);
  // 向下拆分作用于活动组(拆出的新组成为活动组),不点编辑区:最小高度下拆出的组很矮
  for (let i = 0; i < 2; i += 1) {
    await runCommand(window, 'workbench.action.splitEditorDown');
    await expect(window.locator('[data-editor-panel-root]')).toHaveCount(i + 2, { timeout: 10_000 });
  }
  await expect
    .poll(async () => {
      const main = await mainBox(window);
      const groups = await groupRects(window);
      return groups.length === 3 && groups.every((g) => g.bottom <= main.bottom + 0.5 && g.height >= 69.5);
    })
    .toBe(true);
});
