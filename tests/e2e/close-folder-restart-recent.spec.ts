// 关闭文件夹 + 重启 → EmptyWorkspace 显「最近打开」 + ws basename.
import {
  expect,
  test,
  type ElectronApplication,
} from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const MORE_ACTIONS = /^(更多操作|More Actions|기타 작업)…$/;
const CLOSE_FOLDER = /^(关闭文件夹|Close Folder|폴더 닫기)$/;
const NO_FOLDER_OPEN = /^(未打开文件夹|No folder open|열린 폴더 없음)$/;
const EXPLORER_SIDEBAR = 'aside[data-workbench-part="sidebar"]';
const RECENT = /^(最近打开|Recent|최근 열기)$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('关 folder + 重启 → EmptyWorkspace 显「最近打开」+ ws', async () => {
  test.setTimeout(60_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-cfr-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-cfr-ws-'));
  let app1: ElectronApplication | undefined;
  let app2: ElectronApplication | undefined;
  try {
    writeFileSync(path.join(ws, 'a.md'), '# 1\n');
    seedExplorerJson(ud, { root: ws });

    // 第一次:关 folder
    app1 = await launchContinuo(ud);
    const win1 = await app1.firstWindow();
    await win1.waitForLoadState('domcontentloaded');

    const explorerSidebar = win1
      .locator('aside')
      .filter({ has: win1.getByTitle(ws, { exact: true }) });
    await explorerSidebar.getByRole('button', { name: MORE_ACTIONS }).click();
    await win1
      .getByRole('menu')
      .getByRole('menuitem', { name: CLOSE_FOLDER })
      .click();
    // 限定在资源管理器侧栏:状态栏也显示同一文案「未打开文件夹」(faec83fa)
    await expect(win1.locator(EXPLORER_SIDEBAR).getByText(NO_FOLDER_OPEN)).toBeVisible({
      timeout: 5_000,
    });

    // 等持久化
    await win1.waitForTimeout(800);
    await app1.close();
    app1 = undefined;

    // 第二次:重启
    app2 = await launchContinuo(ud);
    const win2 = await app2.firstWindow();
    await win2.waitForLoadState('domcontentloaded');

    // 仍 EmptyWorkspace
    await expect(win2.locator(EXPLORER_SIDEBAR).getByText(NO_FOLDER_OPEN)).toBeVisible({
      timeout: 10_000,
    });
    // 「最近打开」 list 含 ws
    await expect(win2.getByRole('list', { name: RECENT })).toBeVisible();
    await expect(
      // 只匹配「打开最近」按钮:名称「名称，父路径」(同一条目右侧的「从最近打开中删除」× 的名字也含路径)
      win2.getByRole('button', {
        name: new RegExp(`^${escapeRegExp(path.basename(ws))}[，,]\\s*${escapeRegExp(path.dirname(ws))}$`),
      }),
    ).toBeVisible();
  } finally {
    await app2?.close();
    await app1?.close();
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
