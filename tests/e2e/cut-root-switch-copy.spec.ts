// 在文件夹 A 剪切文件 → 换到文件夹 B 后粘贴 = 复制(A 原文件保留);切回 A 无剪切样式。VSCode 切文件夹重载窗口,
// pasteShouldMove / cutItems 丢失,系统剪贴板资源列表仍在 → 粘贴为复制。BDD: src/__tests__/explorer-batch-transfer/ 规则 12b
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { explorerSidebar, explorerTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function openRecent(win: Page, dir: string, marker: string): Promise<void> {
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.openRecent'));
  const input = win.getByRole('combobox');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.fill(path.basename(dir));
  await expect(win.getByRole('option')).toHaveCount(1, { timeout: 5_000 });
  await win.keyboard.press('Enter');
  await expect(explorerSidebar(win)).toContainText(marker, { timeout: 10_000 });
}

test('A 里剪切 → 切到 B 粘贴为复制,A 原文件保留;切回 A 无剪切样式', async () => {
  test.setTimeout(90_000);
  const ud = tempDir('ui958-ud-');
  const wsA = tempDir('ui958-wsA-');
  const wsB = tempDir('ui958-wsB-');
  writeFileSync(path.join(wsA, 'cutme.txt'), 'cut\n');
  writeFileSync(path.join(wsB, 'b.txt'), 'b\n');
  seedExplorerJson(ud, { root: wsA, recentRoots: [wsA, wsB] });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);
  await expect(explorerSidebar(win)).toContainText('cutme.txt', { timeout: 15_000 });

  const cutRow = explorerTreeItem(win, /^cutme\.txt$/);
  await cutRow.click();
  await win.keyboard.press('Meta+x');
  await expect(cutRow).toHaveClass(/opacity-50/);

  // A → B → A 未粘贴:剪切样式不在
  await openRecent(win, wsB, 'b.txt');
  await openRecent(win, wsA, 'cutme.txt');
  await expect(explorerTreeItem(win, /^cutme\.txt$/)).not.toHaveClass(/opacity-50/);

  // 再到 B 粘贴:复制,A 原文件保留
  await openRecent(win, wsB, 'b.txt');
  await explorerTreeItem(win, /^b\.txt$/).click();
  await win.keyboard.press('Meta+v');
  await expect.poll(() => existsSync(path.join(wsB, 'cutme.txt')), { timeout: 10_000 }).toBe(true);
  await win.waitForTimeout(500);
  expect(existsSync(path.join(wsA, 'cutme.txt'))).toBe(true);
});
