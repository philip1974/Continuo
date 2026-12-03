// 资源管理器 ⌘A / 空格(VSCode list.selectAll / filesExplorer.openFilePreserveFocus):⌘A 选中全部显示中的行且不选中页面文字;
// 文件上按空格预览打开,焦点留在树里。BDD: src/__tests__/explorer-tree/(README「键盘操作」)
import { test, expect } from './fixtures/with-workspace';
import { expandTreeItem, explorerTreeItem } from './helpers/explorer';
import { EDITOR_TABS } from './helpers/editor';

test('⌘A:选中全部显示中的行,页面文字不被选中', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  await expect(explorerTreeItem(window, /^b\.ts$/)).toBeVisible({ timeout: 10_000 });
  await explorerTreeItem(window, /^README\.md$/).click();
  await window.keyboard.press('ControlOrMeta+A');
  const rows = window.getByRole('treeitem');
  await expect(rows).toHaveCount(4);
  await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(4);
  expect(await window.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('');
});

test('空格:文件预览打开,焦点留在树里', async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await expandTreeItem(window, /^src$/);
  const a = explorerTreeItem(window, /^a\.ts$/);
  await expect(a).toBeVisible({ timeout: 10_000 });
  // 键盘把焦点移到 a.ts(不单击:单击文件本身就会预览打开)
  await expect(explorerTreeItem(window, /^src$/)).toBeActiveElement();
  await window.keyboard.press('ArrowDown');
  await expect(a).toBeActiveElement();
  await window.keyboard.press('Space');
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.getByRole('tab', { name: /a\.ts/ })).toBeVisible({ timeout: 10_000 });
  await expect(a).toBeActiveElement();
  await expect(window.locator('.cm-content')).not.toBeActiveElement();
});

// 第七十五轮审计 A2:⌘A 连展开文件夹里的子项一起选中,删除确认只数 / 列最外层项(VSCode deleteFiles 先 distinctParents)
test('⌘A 后删除:确认框只数 / 列最外层项(展开文件夹里的子项不另算)', async ({ window }) => {
  await expandTreeItem(window, /^src$/);
  await expect(explorerTreeItem(window, /^b\.ts$/)).toBeVisible({ timeout: 10_000 });
  await explorerTreeItem(window, /^README\.md$/).click();
  await window.keyboard.press('ControlOrMeta+A');
  await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(4);
  await window.keyboard.press('Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading')).toContainText('2');
  expect((await dialog.locator('li').allTextContents()).sort()).toEqual(['README.md', 'src']);
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(explorerTreeItem(window, /^a\.ts$/)).toBeVisible();
});
