// 长时间运行不累积已销毁的编辑器视图:同一文件反复「拆分编辑器 → 合并所有组」、多 tab 反复切换后,DOM 节点 / 监听器持平。
// 此前 CodeEditor 挂载 effect 里的扩展闭包(updateListener 等)与引用 view 的闭包同一作用域,进了 state.config;状态经视图状态缓存
// 交给新视图(语言字段仍指旧 state)→ 旧 config 闭包 → 旧 view → 旧 DOM,逐轮成链(每轮约 600 节点)。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { dispatchModKey } from './helpers/hotkeys';
import { launchContinuo } from './helpers/launch';
import { quickOpenInput } from './helpers/palette';
import { seedExplorerJson } from './helpers/seed-explorer';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launchWith(files: readonly string[]): Promise<{ page: Page; cdp: CDPSession }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ed-leak-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ed-leak-ws-'));
  dirs.push(ud, ws);
  mkdirSync(path.join(ws, 'src'));
  for (const f of files) writeFileSync(path.join(ws, 'src', f), `export const ${f.replace(/\W/g, '_')} = 1;\n`.repeat(30));
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const page = await app.firstWindow();
  await waitForAppReady(page);
  await waitForTestHooks(page);
  const cdp = await page.context().newCDPSession(page);
  return { page, cdp };
}

async function counters(cdp: CDPSession): Promise<{ nodes: number; jsEventListeners: number }> {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  // queryObjects 前先做一次精确的完整 GC(collectGarbage 之后仍残留可回收的监听器,计数有抖动);结果组随即释放,不留引用
  const proto = (await cdp.send('Runtime.evaluate', { expression: 'MediaQueryList.prototype', objectGroup: 'leak-gc' })) as {
    result: { objectId: string };
  };
  await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId, objectGroup: 'leak-gc' });
  await cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'leak-gc' });
  return (await cdp.send('Memory.getDOMCounters')) as { nodes: number; jsEventListeners: number };
}

const exec = (page: Page, id: string) => page.evaluate((i) => globalThis.__continuoTest!.executeCommand(i), id);

async function quickOpen(page: Page, name: string): Promise<void> {
  await dispatchModKey(page, 'p');
  await quickOpenInput(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-content')).toBeVisible();
}

test('同一文件反复拆分 → 合并所有组:节点 / 监听器不逐轮增长', async () => {
  test.setTimeout(120_000);
  const { page, cdp } = await launchWith(['f1.ts']);
  await quickOpen(page, 'f1.ts');
  await expect(page.locator('.cm-content')).toHaveCount(1);
  const cycle = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await exec(page, 'workbench.action.splitEditor');
      await expect(page.locator('.cm-content')).toHaveCount(2);
      await exec(page, 'workbench.action.joinAllGroups');
      await expect(page.locator('.cm-content')).toHaveCount(1);
    }
  };
  // 预热(组 / 面板首次创建的缓存等一次性开销)
  await cycle(10);
  const a = await counters(cdp);
  await cycle(20);
  const b = await counters(cdp);
  // 修复前 20 轮 nodes +~12300、listeners +~8900
  expect(b.nodes - a.nodes, JSON.stringify({ a, b })).toBeLessThan(2000);
  expect(b.jsEventListeners - a.jsEventListeners, JSON.stringify({ a, b })).toBeLessThan(1500);
});

test('20 个 tab 反复切换:已销毁的视图不随视图状态缓存留存', async () => {
  test.setTimeout(180_000);
  const files = Array.from({ length: 20 }, (_, i) => `t${String(i + 1).padStart(2, '0')}.ts`);
  const { page, cdp } = await launchWith(files);
  await page.evaluate(() => globalThis.__continuoTest!.setSettingValue('workbench.editor.enablePreview', false));
  for (const f of files) await quickOpen(page, f);
  await expect(page.getByRole('tab', { name: /t\d\d\.ts/ })).toHaveCount(20);
  const switches = async (n: number) => {
    for (let i = 0; i < n; i++) await exec(page, 'workbench.action.nextEditor');
    await expect(page.locator('.cm-content')).toHaveCount(1);
  };
  const a = await counters(cdp);
  await switches(300);
  const b = await counters(cdp);
  expect(b.nodes - a.nodes, JSON.stringify({ a, b })).toBeLessThan(2000);
});
