// 编辑器段与 dock 布局分开防抖写盘:kill -9 落在两次写盘之间时,盘上的编辑器段已有拆分出的组、dock 布局里还没有它的面板。
// 重启后该组的面板补建在已有编辑器组的右侧(左右拆分),不叠成同一 dock 组里的标签;再重启保持。
// 不依赖计时:直接把正常退出后的会话改成这种不一致的状态。BDD: src/__tests__/editor-groups/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { readPersistedExplorer } from './helpers/persisted-explorer';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(ud: string): Promise<Page> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return win;
}

const groups = (win: Page): Locator => win.locator('[data-editor-panel-root]');

type Obj = Record<string, unknown>;
const windowOf = (file: unknown): Obj => ((file as { windows: Obj[] }).windows)[0]!;

/** 两个编辑器组都可见且左右并排(第二组整个在第一组右侧)。 */
async function sideBySide(win: Page): Promise<boolean> {
  const boxes = await groups(win).evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    }),
  );
  if (boxes.length !== 2 || boxes.some((b) => b.width <= 0)) return false;
  const [a, b] = [...boxes].sort((x, y) => x.left - y.left) as [typeof boxes[0], typeof boxes[0]];
  return b.left >= a.right - 1;
}

test('编辑器段有拆分组而 dock 布局没有它的面板:重启后左右拆分,再重启保持', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui325-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui325-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'a\n');
  writeFileSync(path.join(ws, 'b.ts'), 'b\n');
  seedExplorerJson(ud, { root: ws });

  // 会话 1:只开两个文件(单组),正常退出 → 盘上的布局只有一个编辑器面板
  const win1 = await launch(ud);
  await openWorkspaceFile(win1, ['a.ts']);
  await openWorkspaceFile(win1, ['b.ts']);
  await expect(win1.locator('.cm-content')).toContainText('b', { timeout: 10_000 });
  await closeDiscardingUnsaved(apps.pop()!);

  // 构造 kill -9 间隙的盘上状态:编辑器段已写入 ⌘\ 拆出的组(活动组 editor:2),dock 布局仍是拆分前的
  const merged = readPersistedExplorer(ud);
  const editor = windowOf(merged).editor as Obj;
  const [a, b] = editor.openFilePaths as [string, string];
  expect(JSON.stringify(windowOf(merged).layout)).not.toContain('editor:2');
  const file = path.join(ud, 'explorer.json');
  const onDisk = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  Object.assign(windowOf(onDisk).editor as Obj, {
    activePath: b,
    groups: [
      { id: 'editor', openFilePaths: [a, b], activePath: b },
      { id: 'editor:2', openFilePaths: [b], activePath: b },
    ],
    activeGroup: 'editor:2',
  });
  rmSync(path.join(ud, 'explorer-ext.json'), { force: true });
  writeFileSync(file, JSON.stringify(onDisk));

  for (const round of [1, 2]) {
    const win = await launch(ud);
    await expect(groups(win)).toHaveCount(2, { timeout: 15_000 });
    await expect.poll(() => sideBySide(win), { message: `restart ${round}` }).toBe(true);
    // 等布局把补建的组面板写下来再退出(第二轮验证的是它被持久化)
    await expect
      .poll(() => {
        try {
          return JSON.stringify(windowOf(readPersistedExplorer(ud)).layout).includes('editor:2');
        } catch {
          return false;
        }
      })
      .toBe(true);
    await closeDiscardingUnsaved(apps.pop()!);
  }
});
