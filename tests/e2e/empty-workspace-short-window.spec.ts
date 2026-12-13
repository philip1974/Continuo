// 很矮的窗口(400×270):资源管理器空态内容高于可用高度时,不得居中溢出到上方(标题栏)或被下方「大纲」盖住 —— 空态自身纵向滚动、
// 放不下时从顶端开始(safe 居中);Tab 到被挤到下面的最近项时它滚入可见区域。BDD: src/__tests__/empty-workspace/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { waitForAppReady } from './helpers/app-ready';
import { explorerSidebar } from './helpers/explorer';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('400×270:空态不溢出到标题栏 / 大纲之外,可滚动,Tab 到的最后一个最近项可见', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui359-short-ud-'));
  const base = mkdtempSync(path.join(tmpdir(), 'ui359-short-rec-'));
  dirs.push(ud, base);
  const recents = [1, 2, 3, 4, 5].map((i) => path.join(base, `proj-${i}`));
  for (const r of recents) mkdirSync(r);
  writeFileSync(
    path.join(ud, 'explorer.json'),
    JSON.stringify({
      version: 1,
      workspace: { root: null, recentRoots: recents },
      explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
      pinned: { paths: [] },
    }),
  );
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await expect(explorerSidebar(win).locator('[data-recent-open]')).toHaveCount(5, { timeout: 15_000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(400, 270));

  // 空态根 = 「打开文件夹」所在的那层容器;它的可见区域(clip)夹在 wrapper 的上下边之间,内容顶端不高于可见区域
  const measure = () =>
    win.evaluate(() => {
      const btn = document.querySelector('[data-workbench-part="sidebar"] [data-open-folder]')!;
      const ew = btn.parentElement!;
      const wrap = ew.parentElement!;
      const r = ew.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      const first = ew.firstElementChild!.getBoundingClientRect();
      return {
        overflowY: getComputedStyle(ew).overflowY,
        scrollable: ew.scrollHeight > ew.clientHeight,
        withinWrap: r.top >= w.top - 0.5 && r.bottom <= w.bottom + 0.5,
        firstTopVisible: first.top >= r.top - 0.5,
      };
    });
  await expect.poll(async () => (await measure()).scrollable, { timeout: 10_000 }).toBe(true);
  expect(await measure()).toEqual({ overflowY: 'auto', scrollable: true, withinWrap: true, firstTopVisible: true });

  // 键盘聚焦最后一个最近项 → 滚入空态的可见区域
  const last = explorerSidebar(win).locator('[data-recent-open]').last();
  await last.focus();
  await expect
    .poll(() =>
      last.evaluate((el) => {
        const ew = document.querySelector('[data-workbench-part="sidebar"] [data-open-folder]')!.parentElement!;
        const r = el.getBoundingClientRect();
        const c = ew.getBoundingClientRect();
        return r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
      }),
    )
    .toBe(true);
});
