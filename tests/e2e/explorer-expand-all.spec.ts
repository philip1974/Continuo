// 点 ⋯ → 展开全部 → 默认折叠的 src 子目录展开,a.ts/b.ts 可见.
//
// 初始提交起一直 test.skip(当时 expandAll 逐项 setOpen + virtualizer 重排,点击流程中主进程偶发崩溃);
// 「全部展开」批量期改造后不再复现(第九十三轮连跑 10 次 + CPU 6 倍节流 10 次全过),恢复运行。
import { test, expect } from './fixtures/with-workspace';
import {
  EXPLORER_EXPAND_ALL,
  explorerMoreActionsButton,
} from './helpers/explorer';

test('「展开全部」 → src/a.ts 出现(无须先点 src)', async ({ window }) => {
  // 默认 src 折叠 → a.ts 不显
  await expect(
    window.locator('[role=treeitem]').filter({ hasText: /^a\.ts$/ }),
  ).toHaveCount(0);

  // 点 ⋯ 菜单 → 展开全部
  await explorerMoreActionsButton(window).click();
  await window
    .getByRole('menu')
    .getByRole('menuitem', { name: EXPLORER_EXPAND_ALL })
    .click();

  // src/a.ts 现在可见
  await expect(
    window.locator('[role=treeitem]').filter({ hasText: /^a\.ts$/ }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    window.locator('[role=treeitem]').filter({ hasText: /^b\.ts$/ }),
  ).toBeVisible();
});
