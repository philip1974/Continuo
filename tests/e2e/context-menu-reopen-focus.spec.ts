// 菜单开着时右键另一处再打开新菜单,关闭新菜单后焦点回到新右键的地方,不掉到 body(VSCode:右键行把列表焦点移到该行,
// 菜单关闭后焦点回列表)。菜单开着时 body pointer-events:none(Radix 模态),locator.click 的可点检查过不了 → 用 mouse 在元素
// 中心右键(同真实鼠标)。BDD: src/__tests__/explorer-tree/(键盘操作)、src/__tests__/tab-context-menu/
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_TABS } from './helpers/editor';

test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

const row = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
async function rightClick(window: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
}

test('资源管理器:菜单开着时右键另一行 → Esc 关闭新菜单后焦点在该行,↓ 移到下一行', async ({ window, workspaceRoot }) => {
  await row(window, path.join(workspaceRoot, 'src')).click();
  const a = row(window, path.join(workspaceRoot, 'src', 'a.ts'));
  const b = row(window, path.join(workspaceRoot, 'src', 'b.ts'));
  await rightClick(window, b);
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  await rightClick(window, a);
  await expect(menu).toHaveCount(1);
  await expect(menu).toBeFocused();
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(a).toBeActiveElement();
  await window.keyboard.press('ArrowDown');
  await expect(b).toBeActiveElement();
});

test('编辑器 tab 菜单开着时右键资源管理器行 → Esc 后焦点在该行', async ({ window, workspaceRoot }) => {
  await row(window, path.join(workspaceRoot, 'README.md')).dblclick();
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(tabs).toHaveCount(1, { timeout: 10_000 });
  await tabs.first().click({ button: 'right' });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  const src = row(window, path.join(workspaceRoot, 'src'));
  await rightClick(window, src);
  await expect(menu).toHaveCount(1);
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(src).toBeActiveElement();
});

// 新菜单打开前焦点给到被右键的 tab(不掉 body);关闭后同直接右键 tab:焦点回该组活动编辑器(VSCode onTabContextMenu
// onHide → activeGroup.focus())。
test('资源管理器菜单开着时右键编辑器 tab → Esc 后焦点在该组编辑器', async ({ window, workspaceRoot }) => {
  await row(window, path.join(workspaceRoot, 'README.md')).dblclick();
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(tabs).toHaveCount(1, { timeout: 10_000 });
  // 模态菜单开着时其余内容 aria-hidden,按角色找不到 tab → 先取位置
  const box = (await tabs.first().boundingBox())!;
  await row(window, path.join(workspaceRoot, 'src')).click({ button: 'right' });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await expect(menu).toHaveCount(1);
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(window.locator('.cm-content, .ProseMirror').first()).toBeFocused();
});
