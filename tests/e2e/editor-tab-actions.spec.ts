// 编辑器文件 tab 的动作与宽度(BDD: src/__tests__/editor-header/ README「tab 动作(关闭 / 未保存)」「tab 宽度」):
//   1. 未保存 tab 的 ● 与 ✕ 是同一个控件:不悬停关闭按钮画 ●,悬停换 ✕(VSCode multieditortabscontrol.css tab.dirty)
//   2. 关闭按钮常显只给活动编辑器组的活动 tab;非活动组的活动 tab 0.5(悬停 tab 同),非活动 tab 悬停才显示
//   3. tab 宽度照 tabSizing=fit:长文件名完整显示,不截断
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { editorTabItem, openWorkspaceFile } from './helpers/editor';

const style = (el: Locator, prop: string): Promise<string> =>
  el.evaluate((n, p) => getComputedStyle(n).getPropertyValue(p), prop);

test('未保存 tab:关闭位置只画 ●,悬停关闭按钮换 ✕;关闭按钮常显只在活动编辑器组的活动 tab', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const aItem = editorTabItem(window, 'a.ts');
  const readmeItem = editorTabItem(window, 'README.md');
  // 双击转常驻,避免下面打开 / 拆分时被预览 tab 替换
  await aItem.dblclick();

  const cm = window.locator('.cm-content').first();
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await cm.click();
  await window.keyboard.type(' // dirty');
  await expect(aItem).toHaveAttribute('data-dirty', 'true', { timeout: 5_000 });

  const close = aItem.locator('.wm-tab-nav-item__close');
  const dot = close.locator('.wm-tab-nav-item__dirty-dot');
  const icon = close.locator('.wm-tab-nav-item__close-icon');
  await expect(aItem.locator('.wm-tab-nav-item__dirty-dot')).toHaveCount(1);
  await expect(dot).toHaveCount(1);
  // 悬停状态每次取值前重新 hover(真实指针移动也会改 :hover,只 hover 一次在并发环境下不稳)
  const shown = (el: Locator): Promise<boolean> => el.evaluate((n) => getComputedStyle(n).display !== 'none');
  const whileHovering = <T,>(target: Locator, read: () => Promise<T>) => async (): Promise<T> => {
    await target.hover();
    return read();
  };
  await expect.poll(whileHovering(cm, () => style(close, 'opacity'))).toBe('1');
  await expect.poll(whileHovering(cm, async () => [await shown(dot), await shown(icon)])).toEqual([true, false]);
  // 悬停 tab 本身(不在关闭按钮上)仍画 ●(VSCode `.action-label:not(:hover)`)
  const aLabel = aItem.locator('.wm-tab-nav-item__label');
  await expect.poll(whileHovering(aLabel, async () => [await shown(dot), await shown(icon)])).toEqual([true, false]);
  await expect.poll(whileHovering(close, async () => [await shown(dot), await shown(icon)])).toEqual([false, true]);

  // 非活动且干净的 tab:不悬停不显示关闭,悬停显示
  const readmeClose = readmeItem.locator('.wm-tab-nav-item__close');
  await expect.poll(whileHovering(cm, () => style(readmeClose, 'opacity'))).toBe('0');
  await expect.poll(whileHovering(readmeItem, () => style(readmeClose, 'opacity'))).toBe('1');

  // 拆成两组:新组(活动组)的活动 tab 关闭按钮不透明;原组(非活动组)的活动 tab 0.5(修复前:常驻 1)
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.splitEditor'));
  const navs = window.locator('.wm-tab-nav');
  await expect(navs).toHaveCount(2, { timeout: 10_000 });
  const unfocused = window.locator('.wm-tab-nav[data-unfocused="true"]');
  const focused = window.locator('.wm-tab-nav:not([data-unfocused="true"])');
  await expect(unfocused).toHaveCount(1);
  const activeClose = (nav: Locator): Locator => nav.locator('[role="tab"][aria-selected="true"] .wm-tab-nav-item__close');
  await expect.poll(whileHovering(cm, () => style(activeClose(focused), 'opacity'))).toBe('1');
  await expect.poll(whileHovering(cm, () => style(activeClose(unfocused), 'opacity'))).toBe('0.5');
});

test('长文件名 tab 完整显示(tabSizing=fit,不截成固定宽度)', async ({ window, workspaceRoot }) => {
  const name = 'a-really-long-file-name-that-used-to-be-cut-off-by-the-tab-width-limit.ts';
  writeFileSync(path.join(workspaceRoot, name), 'export const long = 1;\n');
  await openWorkspaceFile(window, [name]);
  const item = editorTabItem(window, name);
  await expect(item).toBeVisible();
  const label = item.locator('.wm-tab-nav-item__label');
  const { scroll, client } = await label.evaluate((n) => ({ scroll: n.scrollWidth, client: n.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client);
  expect((await item.boundingBox())!.width).toBeGreaterThan(220);
});
