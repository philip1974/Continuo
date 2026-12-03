// 重启后设置面板不抢焦点:设置在非活动组时,焦点仍回到重启前的活动编辑器(VSCode 恢复后聚焦活动编辑器,设置编辑器只在
// 被打开 / 获焦时聚焦搜索框);设置是主窗活动面板时,重启后聚焦它的搜索框。
// BDD: src/__tests__/settings-panel/ 「搜索框聚焦」、src/__tests__/window-state-restore/ 第 3 条
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { readPersistedExplorer } from './helpers/persisted-explorer';
import { SETTINGS_NAV, settingsSearch } from './helpers/settings';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workspace(): string {
  const ud = mkdtempSync(path.join(tmpdir(), 'setrf-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'setrf-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  seedExplorerJson(ud, { root: ws });
  return ud;
}

async function launch(ud: string): Promise<Page> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return win;
}

async function restart(ud: string): Promise<Page> {
  // 等会话 / dock 布局(含设置面板)落盘
  await expect
    .poll(() => {
      try {
        return JSON.stringify(readPersistedExplorer(ud)).includes('"settings"');
      } catch {
        return false;
      }
    }, { timeout: 15_000 })
    .toBe(true);
  await new Promise((r) => setTimeout(r, 1000));
  const app = apps.pop()!;
  await closeDiscardingUnsaved(app);
  return launch(ud);
}

const editorContents = (win: Page) => win.locator('[data-editor-panel-root] .cm-content');

test('第一组开设置、聚焦第二组 a.ts 后重启 → 焦点仍在 a.ts,窗口标题不变成「设置」', async () => {
  test.setTimeout(120_000);
  const ud = workspace();
  let win = await launch(ud);
  await openTreeItem(win, /^a\.ts$/);
  await expect(editorContents(win).first()).toContainText('export const a = 1;', { timeout: 10_000 });
  await editorContents(win).first().click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(editorContents(win)).toHaveCount(2, { timeout: 10_000 });
  // 聚焦左组(第一组)后 ⌘, 在它所在的 dock 组里打开设置
  const leftmost = async () => {
    const boxes = await editorContents(win).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));
    return editorContents(win).nth(boxes.indexOf(Math.min(...boxes)));
  };
  await (await leftmost()).click();
  await win.keyboard.press('ControlOrMeta+Comma');
  await expect(win.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
  await expect(settingsSearch(win)).toBeFocused();
  // 第一组被设置遮住,只剩第二组的 a.ts 可见 → 聚焦它
  await expect(editorContents(win)).toHaveCount(1);
  await editorContents(win).click();
  await expect(editorContents(win)).toBeFocused();
  await expect(win).toHaveTitle(/a\.ts/);

  win = await restart(ud);
  await expect(win.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 15_000 });
  await expect(editorContents(win)).toContainText('export const a = 1;', { timeout: 10_000 });
  await expect(editorContents(win)).toBeFocused({ timeout: 10_000 });
  // 设置挂载后不再自己抢焦点(此前 autoFocus 在挂载晚于恢复聚焦时把焦点和活动组夺走)
  await win.waitForTimeout(1500);
  await expect(editorContents(win)).toBeFocused();
  await expect(settingsSearch(win)).not.toBeFocused();
  await expect(win).toHaveTitle(/a\.ts/);
});

test('设置是主窗活动面板时重启 → 聚焦设置搜索框', async () => {
  test.setTimeout(120_000);
  const ud = workspace();
  let win = await launch(ud);
  await openTreeItem(win, /^a\.ts$/);
  await expect(editorContents(win).first()).toContainText('export const a = 1;', { timeout: 10_000 });
  await editorContents(win).first().click();
  await win.keyboard.press('ControlOrMeta+Comma');
  await expect(settingsSearch(win)).toBeFocused({ timeout: 10_000 });

  win = await restart(ud);
  await expect(win.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 15_000 });
  await expect(settingsSearch(win)).toBeFocused({ timeout: 10_000 });
});
