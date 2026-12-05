// 唯一的编辑器组在 popout 子窗里变空 → 子窗关闭(第 285 轮 B 组;VSCode AuxiliaryEditorPart.removeGroup:辅助窗口最后一个组被
// 移除即关窗)。此前「组变空且不是唯一组才关闭」→ 子窗留成空「编辑器」窗口,之后主窗打开文件另建 editor:2、空子窗一直留着。
// BDD: src/__tests__/editor-groups/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DOCK_POPOUT } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const base = process.env.CONTINUO_E2E_TMPDIR ?? tmpdir();
  const ud = mkdtempSync(path.join(base, 'pleg-ud-'));
  const ws = mkdtempSync(path.join(base, 'pleg-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(ws, 'b.ts'), 'export const b = 2;\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  return { app, win };
}

/** 打开 a.ts,把唯一的编辑器组弹出到子窗(主窗 dock 无编辑器组)。 */
async function popOutOnlyEditorGroup(app: ElectronApplication, win: Page): Promise<Page> {
  await openTreeItem(win, /^a\.ts$/);
  const editorTab = win.locator('[role=tab][data-panel-id="editor"]');
  await expect(editorTab).toBeVisible({ timeout: 10_000 });
  await editorTab.click();
  await editorTab.locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await expect(win.locator('[data-editor-panel-root]')).toHaveCount(0);
  return child;
}

test('子窗里关掉唯一编辑器组的最后一个编辑器 → 子窗关闭;之后主窗打开文件落在主窗的「编辑器」组', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  const child = await popOutOnlyEditorGroup(app, win);

  await child.locator('.cm-content').click();
  await child.keyboard.press('ControlOrMeta+w').catch((err: unknown) => {
    if (!child.isClosed()) throw err;
  });
  await expect.poll(() => child.isClosed(), { timeout: 15_000 }).toBe(true);
  expect(app.windows()).toEqual([win]);

  await openTreeItem(win, /^b\.ts$/);
  await expect(win.locator('[role=tab][data-panel-id="editor"]')).toBeVisible({ timeout: 10_000 });
  await expect(win.locator('[role=tab][data-panel-id^="editor:"]')).toHaveCount(0);
  await expect(win.locator('[data-editor-panel-root] .cm-content')).toContainText('export const b', { timeout: 10_000 });
  expect(app.windows()).toEqual([win]);
});

test('唯一编辑器组在子窗时主窗「关闭文件夹」→ 子窗关闭', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  const child = await popOutOnlyEditorGroup(app, win);

  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.closeFolder'))).toBe(true);
  await expect.poll(() => child.isClosed(), { timeout: 15_000 }).toBe(true);
  expect(app.windows()).toEqual([win]);
});
