// 每窗口活动编辑器组(BDD: src/__tests__/editor-groups/ README「每窗口活动组」):⌘\ 拆两组、第二组移到新窗口后,点子窗编辑器
// (全局活动组到子窗)主窗自己的活动组 tab 栏仍无 data-unfocused、活动 tab 关闭按钮不透明、高对比下 solid;点回主窗子窗同理。
// VSCode:主窗与辅助窗口的 EditorPart 各自维护 _activeGroup,`.editor-group-container.active` 按窗口判定。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { openWorkspaceFile } from './helpers/editor';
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

function tempDir(kind: string): string {
  const dir = mkdtempSync(path.join(process.env['CONTINUO_E2E_TMPDIR'] ?? tmpdir(), `pegu-${kind}-`));
  dirs.push(dir);
  return dir;
}

const css = (el: Locator, prop: string): Promise<string> =>
  el.evaluate((n, p) => getComputedStyle(n).getPropertyValue(p), prop);

const nav = (page: Page): Locator => page.locator('.wm-tab-nav');
const activeTab = (page: Page): Locator => nav(page).locator('[role="tab"][aria-selected="true"]');

/** 本窗口的编辑器组 tab 栏是活动组样式:无 data-unfocused、活动 tab 关闭按钮不透明(指针停在编辑区,不悬停 tab)。 */
async function expectWindowActiveGroup(page: Page): Promise<void> {
  await expect(nav(page)).toHaveCount(1);
  await expect(nav(page)).not.toHaveAttribute('data-unfocused', 'true');
  const cm = page.locator('.cm-content').first();
  await expect
    .poll(async () => {
      await cm.hover();
      return css(activeTab(page).locator('.wm-tab-nav-item__close'), 'opacity');
    })
    .toBe('1');
}

test('拆组 → 移到新窗口 → 点子窗 / 点回主窗:两窗各自的活动组都不显示为非活动组(含高对比轮廓)', async () => {
  test.setTimeout(120_000);
  const ud = tempDir('ud');
  const ws = tempDir('ws');
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);

  await openWorkspaceFile(win, ['a.ts']);
  await expect(win.locator('.cm-content').first()).toContainText('export const a', { timeout: 10_000 });
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.splitEditor'))).toBe(true);
  await expect(nav(win)).toHaveCount(2, { timeout: 10_000 });

  // 第二组(活动组)移到新窗口
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => app.windows().length, { timeout: 10_000 }).toBe(2);
  const child = app.windows().find((w) => w !== win)!;
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  await expect(child.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });

  // 点子窗编辑器:全局活动组在子窗;主窗自己的活动组仍是活动样式(修复前:data-unfocused、关闭按钮 0.5)
  await child.locator('.cm-content').click();
  await expectWindowActiveGroup(child);
  await expectWindowActiveGroup(win);

  // 点回主窗:子窗的组同样不变暗
  await win.locator('.cm-content').first().click();
  await expectWindowActiveGroup(win);
  await expectWindowActiveGroup(child);

  // 高对比:两窗活动 tab 都 1px solid(修复前:非全局活动组那一窗 dashed)
  await win.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'hcDark'));
  for (const page of [win, child]) {
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('hc-black'))).toBe(true);
  }
  await child.locator('.cm-content').click();
  for (const page of [win, child]) {
    await expect.poll(() => css(activeTab(page), 'outline-style')).toBe('solid');
    expect(await css(activeTab(page), 'outline-width')).toBe('1px');
  }
  await win.locator('.cm-content').first().click();
  for (const page of [win, child]) await expect.poll(() => css(activeTab(page), 'outline-style')).toBe('solid');
});
