// TitleBar 的 title 属性 tooltip:无 active = root 路径;有 active = filePath.
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';

test('无 active tab → TitleBar 文本「workspace」+ tooltip = root', async ({
  window,
  workspaceRoot,
}) => {
  const wsName = path.basename(workspaceRoot);
  const titleSpan = window.locator('header').first().locator('span[title]');
  await expect(titleSpan).toHaveText(wsName, { timeout: 10_000 });
  await expect(titleSpan).toHaveAttribute('title', workspaceRoot);
});

// 第 144 轮 B 组:无标题文件的标题栏悬停提示此前是内部标识「untitled:Untitled-1」(状态栏文件名项已按显示名)
test('⌘N 无标题文件 → TitleBar / 状态栏文件名 tooltip = 显示名,不露 untitled:', async ({ window }) => {
  const header = window.locator('header').first();
  await expect(header.locator('span[title]')).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+n');
  const name = /^(Untitled-1|无标题-1|제목 없음-1)$/;
  await expect(header.locator('[data-title-text]')).toHaveAttribute('title', name, { timeout: 10_000 });
  await expect(window.locator('footer[data-statusbar] span[title]').filter({ hasText: name })).toHaveAttribute('title', name);
});

test('打开 README.md → TitleBar tooltip = filePath', async ({
  window,
  workspaceRoot,
}) => {
  await window.locator('text=README.md').first().click();
  await expect(window.locator('header').first()).toContainText('README.md', {
    timeout: 10_000,
  });

  const titleSpan = window.locator('header').first().locator('span[title]');
  await expect(titleSpan).toHaveAttribute(
    'title',
    path.join(workspaceRoot, 'README.md'),
  );
});
