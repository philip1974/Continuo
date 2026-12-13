// Explorer 键盘删除(对齐 VSCode):
//   - 未显示隐藏文件时,方向键 / Home 不会把焦点落到看不见的 . 开头项,Delete 删不到 .env / .github
//   - 删除先弹确认(explorer.confirmDelete 默认开),初始焦点在「移到废纸篓」(可从废纸篓恢复):直接回车 = 移到废纸篓
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { confirmExplorerTrash, explorerTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';

const rowOf = (window: import('@playwright/test').Page, p: string) =>
  window.locator(`[role=treeitem][title="${p}"]`);

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

// 关掉 CDP 焦点模拟:焦点断言反映真实的焦点落点(不被模拟成「窗口总是聚焦」掩盖)。
test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

test('隐藏文件存在时:首个可见项上按 ↑ / Home 再 Delete → 只删可见项,.env / .github 保留', async ({
  window,
  workspaceRoot,
}) => {
  // 显示隐藏文件默认开(VSCode 同款);本用例验证关掉之后的键盘行为
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('explorer.showHiddenFiles', false));
  await mkdir(path.join(workspaceRoot, '.github'));
  await writeFile(path.join(workspaceRoot, '.github/ci.yml'), 'on: push\n');
  await writeFile(path.join(workspaceRoot, '.env'), 'SECRET=1\n');
  await writeFile(path.join(workspaceRoot, 'marker.txt'), 'marker');
  // 普通文件出现 = 树已按这批变更刷新
  await expect(explorerTreeItem(window, /^marker\.txt$/)).toBeVisible({ timeout: 10_000 });

  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await src.click(); // 展开 + 焦点(src 是首个可见项;.github 排在它前面但不显示)
  await expect(src).toBeActiveElement();
  await src.press('ArrowUp');
  await src.press('Home');
  await expect(src).toBeActiveElement();
  await expect(src).toHaveAttribute('aria-selected', 'true');

  await src.press('Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toContainText('src');
  await confirmExplorerTrash(window);

  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'src'))).toBe(false);
  }).toPass({ timeout: 5_000 });
  expect(await exists(path.join(workspaceRoot, '.env'))).toBe(true);
  expect(await exists(path.join(workspaceRoot, '.github'))).toBe(true);
});

test('Delete 弹确认,初始焦点在「移到废纸篓」:直接回车 → 移到废纸篓,焦点落到相邻项', async ({
  window,
  workspaceRoot,
}) => {
  const readme = rowOf(window, path.join(workspaceRoot, 'README.md'));
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click();
  await src.press('ArrowDown'); // a.ts(src 已展开)
  await window.keyboard.press('End'); // README.md
  await expect(readme).toBeActiveElement();

  await readme.press('Delete');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(dialog).toContainText('README.md');
  await expect(dialog.getByRole('button', { name: /^(移到废纸篓|Move to Trash|휴지통으로 이동)$/ })).toBeActiveElement();
  await window.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'README.md'))).toBe(false);
  }).toPass({ timeout: 5_000 });
  await expect(readme).toHaveCount(0);
});

test('右键「移到废纸篓」→ 确认框打开期间焦点在框内;Esc 取消 → 焦点回到右键的那一行,不删除', async ({
  window,
  workspaceRoot,
}) => {
  const readme = rowOf(window, path.join(workspaceRoot, 'README.md'));
  await expect(readme).toBeVisible({ timeout: 10_000 });
  await readme.click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(移到废纸篓|Move to Trash|휴지통으로 이동)/ }).click();
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  const trashButton = dialog.getByRole('button', { name: /^(移到废纸篓|Move to Trash|휴지통으로 이동)$/ });
  await expect(trashButton).toBeActiveElement();
  // 菜单关闭后的焦点还原(异步)不得把焦点抢回遮罩后的树行
  await window.waitForTimeout(200);
  await expect(trashButton).toBeActiveElement();

  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(readme).toBeActiveElement();
  expect(await exists(path.join(workspaceRoot, 'README.md'))).toBe(true);
});
