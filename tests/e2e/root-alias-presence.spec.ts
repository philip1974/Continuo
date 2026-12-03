// 工作区根经符号链接或只差大小写打开时,外部把真实目录改名:macOS FSEvents 报的根事件 filename 是真实目录名(不是根写法的
// basename),此前检测不到根消失 —— tab 不标「(已删除)」、资源管理器仍列旧文件。现在 5 秒内 tab 标已删除、资源管理器显示根读取失败。
// BDD: src/__tests__/editor-orphaned-tab/(root-presence-main)、src/__tests__/explorer-root-unavailable/
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady } from './helpers/app-ready';
import { editorTab, openWorkspaceFile } from './helpers/editor';

test.skip(process.platform !== 'darwin', 'FSEvents 真实路径事件仅 macOS');

const DELETED = /[(（](Deleted|已删除|삭제됨)[)）]/;
const ROOT_UNREADABLE = /(Unable to read this folder|无法读取此文件夹|이 폴더를 읽을 수 없습니다)/;

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

for (const [label, spelling] of [
  ['经符号链接', 'link-ws'],
  ['只差大小写', 'Real-WS'],
] as const) {
  test(`第 228 轮:根${label}打开,外部 mv 真实目录 → 5 秒内 tab 标已删除、资源管理器显示根读取失败`, async () => {
    test.setTimeout(90_000);
    const ud = mkdtempSync(path.join(tmpdir(), 'ui747-ud-'));
    const base = mkdtempSync(path.join(tmpdir(), 'ui747-rootalias-'));
    dirs.push(ud, base);
    const real = path.join(base, 'real-ws');
    mkdirSync(real);
    writeFileSync(path.join(real, 'a.txt'), 'a\n');
    const root = path.join(base, spelling);
    if (spelling === 'link-ws') symlinkSync(real, root);
    else test.skip(!existsSync(root), '大小写敏感卷');
    seedExplorerJson(ud, { root });
    const app = await launchContinuo(ud);
    apps.push(app);
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await openWorkspaceFile(win, ['a.txt']);
    await expect(editorTab(win, 'a.txt')).not.toContainText(DELETED);

    renameSync(real, path.join(base, 'real-moved'));
    await expect(editorTab(win, 'a.txt')).toContainText(DELETED, { timeout: 5_000 });
    await expect(win.getByText(ROOT_UNREADABLE).first()).toBeVisible({ timeout: 5_000 });
  });
}
