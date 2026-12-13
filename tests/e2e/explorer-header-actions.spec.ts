// ExplorerHeader 顶栏 hover 工具条 + ⋯ 菜单的「展开全部 / 关闭文件夹」.
import { test, expect } from './fixtures/with-workspace';
import {
  EXPLORER_CLOSE_FOLDER,
  EXPLORER_COLLAPSE_ALL,
  EXPLORER_EXPAND_ALL,
  EXPLORER_NEW_FILE,
  EXPLORER_NEW_FOLDER,
  EXPLORER_NO_FOLDER_OPEN,
  EXPLORER_REFRESH,
  explorerMoreActionsButton,
  explorerSidebar,
  explorerTreeItem,
} from './helpers/explorer';

test('hover header → 显新建文件 / 新建文件夹 / 刷新 / 折叠全部 4 个 IconButton', async ({
  window,
}) => {
  const aside = explorerSidebar(window);
  // hover header 让浮现工具条 — playwright hover 触发 group-hover
  await aside.locator('div.group').first().hover();

  await expect(
    aside.getByRole('button', { name: EXPLORER_NEW_FILE }),
  ).toBeVisible({ timeout: 5_000 });
  await expect(
    aside.getByRole('button', { name: EXPLORER_NEW_FOLDER }),
  ).toBeVisible();
  await expect(
    aside.getByRole('button', { name: EXPLORER_REFRESH }),
  ).toBeVisible();
  await expect(
    aside.getByRole('button', { name: EXPLORER_COLLAPSE_ALL }),
  ).toBeVisible();
});

// 第 301 轮 B 组:VSCode paneview.css `.pane:hover` / `.pane:focus-within`:悬停视图里的树行、或焦点在树里(鼠标已移开)
// 时同样显示标题栏操作;鼠标在视图外、焦点也不在视图里时隐藏。
test('悬停树行 / 焦点在树内(鼠标移开)→ 标题栏操作可见;都不在 → 隐藏', async ({ window }) => {
  const aside = explorerSidebar(window);
  // 透明度在操作条容器上(按钮自身恒为 1)
  const newFile = aside.getByRole('button', { name: EXPLORER_NEW_FILE }).locator('..');
  const readme = explorerTreeItem(window, 'README.md');
  await expect(readme).toBeVisible({ timeout: 10_000 });
  const box = (await aside.boundingBox())!;
  const away = async () => window.mouse.move(box.x + box.width + 200, box.y + box.height / 2);

  await away();
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(newFile).toHaveCSS('opacity', '0');

  await readme.hover();
  await expect(newFile).toHaveCSS('opacity', '1');

  await readme.click();
  await expect(readme).toBeFocused();
  await away();
  await expect(newFile).toHaveCSS('opacity', '1');
});

test('⋯ 菜单可 toggle:再点 ⋯ 关菜单', async ({ window }) => {
  const moreBtn = explorerMoreActionsButton(window);
  await moreBtn.click();
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  // 「展开全部」存在(prop 注入),不点它(避免大量 DOM 更新打 race)
  await expect(
    menu.getByRole('menuitem', { name: EXPLORER_EXPAND_ALL }),
  ).toBeVisible();
  // 再点 ⋯ 关菜单
  await moreBtn.click();
  await expect(menu).toBeHidden();
});

test('点 ⋯ → 关闭文件夹 → 退回 EmptyWorkspace', async ({ window }) => {
  await explorerMoreActionsButton(window).click();
  await window
    .getByRole('menu')
    .getByRole('menuitem', { name: EXPLORER_CLOSE_FOLDER })
    .click();

  await expect(explorerSidebar(window).getByText(EXPLORER_NO_FOLDER_OPEN)).toBeVisible({
    timeout: 5_000,
  });
});
