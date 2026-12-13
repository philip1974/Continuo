// 切换工作区根后再切回:资源管理器 ⌘Z 不撤销上次打开时的文件操作(VSCode 换文件夹重载窗口,撤销历史清空)。
// BDD: src/__tests__/explorer-file-undo/(README 规则 1)
import { expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { explorerMoreActionsButton } from './helpers/explorer';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

test('A 里改名 → 切到 B → 切回 A,树里 ⌘Z 不撤销那次改名', async () => {
  test.setTimeout(60_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-fur-'));
  const wsA = mkdtempSync(path.join(tmpdir(), 'continuo-fur-a-'));
  const wsB = mkdtempSync(path.join(tmpdir(), 'continuo-fur-b-'));
  try {
    mkdirSync(path.join(wsA, 'src'), { recursive: true });
    writeFileSync(path.join(wsA, 'src/a.ts'), 'export const a = 1;\n');
    writeFileSync(path.join(wsB, 'CHANGELOG.md'), '# B\n');
    seedExplorerJson(ud, { root: wsA, recentRoots: [wsA, wsB], expandedPaths: [wsA, path.join(wsA, 'src')] });

    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      const rowOf = (p: string) => win.locator(`[role=treeitem][title="${p}"]`);
      const aPath = path.join(wsA, 'src/a.ts');
      const renamedPath = path.join(wsA, 'src/renamed.ts');

      const a = rowOf(aPath);
      await expect(a).toBeVisible({ timeout: 10_000 });
      await a.click();
      await a.press('F2');
      const input = win.locator('[role=treeitem] input');
      await expect(input).toBeVisible({ timeout: 5_000 });
      await input.fill('renamed.ts');
      await input.press('Enter');
      await expect.poll(() => exists(renamedPath)).toBe(true);

      const switchTo = async (ws: string) => {
        await explorerMoreActionsButton(win).click();
        await win.getByRole('menu').getByRole('menuitem', { name: path.basename(ws), exact: false }).click();
      };
      await switchTo(wsB);
      await expect(rowOf(path.join(wsB, 'CHANGELOG.md'))).toBeVisible({ timeout: 10_000 });
      await switchTo(wsA);

      const renamed = rowOf(renamedPath);
      await expect(renamed).toBeVisible({ timeout: 10_000 });
      await renamed.click();
      await renamed.press('ControlOrMeta+z');
      await win.waitForTimeout(800);
      expect(await exists(renamedPath)).toBe(true);
      expect(await exists(aPath)).toBe(false);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(wsA, { recursive: true, force: true });
    rmSync(wsB, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
