// 应用路径变化后 popout 子窗照常恢复(mac 未签名包 App Translocation、移动 .app、Windows portable、dev 端口变化):dockview 把
// 建窗时的完整 popout url 存进布局,原样 window.open 会被主进程「与当前 renderer 入口完全一致」的校验拒绝,popout 被并回主窗。
// 这里把构建复制到另一目录后启动,模拟应用被移动。BDD: src/__tests__/window-state-restore/popout-restore-position.spec.ts
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchContinuo, REPO_ROOT } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { DOCK_POPOUT, editorTab, openWorkspaceFile } from './helpers/editor';
import { SETTINGS } from './helpers/settings';
import { readPersistedExplorer } from './helpers/persisted-explorer';

let userData = '';
let workspace = '';
let moved = '';
let app: ElectronApplication | null = null;

test.beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-popmove-'));
  workspace = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-popmove-ws-'));
  writeFileSync(path.join(workspace, 'a.ts'), 'export const a = 1;\n');
  seedExplorerJson(userData, { root: workspace });
  // 复制到 out/ 下的另一目录:main 按自身位置找 ../preload、../renderer,依赖仍从仓库 node_modules 解析。
  moved = mkdtempSync(path.join(REPO_ROOT, 'out', 'e2e-moved-'));
  for (const dir of ['main', 'preload', 'renderer']) {
    cpSync(path.join(REPO_ROOT, 'out', dir), path.join(moved, dir), { recursive: true });
  }
});

test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  app = null;
  rmSync(userData, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
  rmSync(moved, { recursive: true, force: true });
});

async function launch(mainEntry?: string): Promise<Page> {
  app = await launchContinuo(userData, mainEntry === undefined ? {} : { mainEntry });
  const main = await app.firstWindow();
  await expect(main.getByRole('button', { name: SETTINGS })).toBeVisible({ timeout: 15_000 });
  return main;
}

const popoutWindowCount = (a: ElectronApplication) =>
  a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes('popout=1')).length);

test('构建移到另一目录后启动:上次的 popout 子窗照常恢复,不被并回主窗', async () => {
  test.setTimeout(120_000);
  let main = await launch();
  await openWorkspaceFile(main, ['a.ts']);
  await main.getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => popoutWindowCount(app!), { timeout: 10_000 }).toBe(1);
  // 等 popout 组落盘(存下的是本次构建目录的绝对 url)
  await expect
    .poll(
      () => {
        const persisted = readPersistedExplorer(userData) as {
          windows?: Array<{ windowSeq: number; layout?: { popoutGroups?: Array<{ url?: string }> } }>;
        };
        return persisted.windows?.find((w) => w.windowSeq === 0)?.layout?.popoutGroups?.[0]?.url ?? null;
      },
      { timeout: 10_000 },
    )
    .toContain(`${path.join(REPO_ROOT, 'out', 'renderer')}`.split(path.sep).join('/'));
  await app!.close();
  app = null;

  main = await launch(path.join(moved, 'main', 'index.js'));
  // 主窗确实来自复制后的目录
  expect(await main.evaluate(() => location.pathname)).toContain(path.basename(moved));
  await expect.poll(() => popoutWindowCount(app!), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => app!.windows().some((w) => w.url().includes('popout=1')), { timeout: 10_000 }).toBe(true);
  const child = app!.windows().find((w) => w.url().includes('popout=1'))!;
  await expect(editorTab(child, 'a.ts')).toBeVisible({ timeout: 10_000 });
  // 面板留在子窗,没被并回主窗
  await expect(editorTab(main, 'a.ts')).toHaveCount(0);
});
