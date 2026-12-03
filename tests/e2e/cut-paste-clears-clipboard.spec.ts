// cut + paste 后 → clipboard 自动清 → 再右键文件夹「粘贴」仍在但置灰
// (VSCode when ExplorerFolderContext、precondition FileCopiedContext:文件夹上常显、无剪贴板时禁用).
import { access } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';

const CUT = /^(剪切|Cut|잘라내기)$/;
const PASTE = /^(粘贴|Paste|붙여넣기)$/;

test('cut README → paste 到 src → 再右键 src →「粘贴」置灰', async ({
  window,
  workspaceRoot,
}) => {
  await window.locator('text=README.md').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: CUT }).click();

  await window.locator('text=src').first().click();
  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: PASTE }).click();

  // 等 paste 完成:README.md 已移到 src/
  await expect
    .poll(() => access(path.join(workspaceRoot, 'src/README.md')).then(() => true, () => false), {
      timeout: 5_000,
    })
    .toBe(true);

  // 再右键 src →「粘贴」仍显示但禁用(clipboard 已清)
  await window.locator('text=src').first().click({ button: 'right' });
  const menu = window.getByRole('menu').last();
  await expect(menu).toBeVisible();
  const paste = menu.getByRole('menuitem', { name: PASTE });
  await expect(paste).toHaveCount(1);
  await expect(paste).toHaveAttribute('aria-disabled', 'true');
  await expect(paste).toHaveAttribute('data-disabled', '');
});
