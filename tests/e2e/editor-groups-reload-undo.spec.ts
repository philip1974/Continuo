// 外部重载 / 多组撤销(第 92 轮审计):1 万行文件被外部改了上千处后重载不卡住主线程;同一文件拆在两组,重载差异落点有歧义时
// (`ab` → `abab`)别组删掉一份后,记下重载的组 ⌘Z 不删掉原有文字;把 tab 移到另一组后 ⌘Z 与光标随之过去。
// BDD: src/__tests__/editor-groups/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady } from './helpers/app-ready';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launchWith(files: Record<string, string>): Promise<{ win: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui296-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui296-ws-'));
  dirs.push(ud, ws);
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(ws, name), text);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  return { win, ws };
}

const groups = (win: Page): Locator => win.locator('[data-editor-panel-root]');
const cmOf = (win: Page, i: number): Locator => groups(win).nth(i).locator('.cm-content');

type CmView = {
  state: { doc: { toString(): string; length: number }; selection: { main: { head: number } } };
  dispatch(spec: unknown): void;
};
const docOf = (cm: Locator): Promise<string> =>
  cm.evaluate((el) => (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view.state.doc.toString());
const headOf = (cm: Locator): Promise<number> =>
  cm.evaluate((el) => (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view.state.selection.main.head);
const select = (cm: Locator, anchor: number, head: number): Promise<void> =>
  cm.evaluate(
    (el, [a, h]) => (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view.dispatch({ selection: { anchor: a, head: h } }),
    [anchor, head] as const,
  );

async function split(win: Page, file: string, text: string): Promise<void> {
  await openWorkspaceFile(win, [file]);
  await expect.poll(() => docOf(cmOf(win, 0))).toBe(text);
  await cmOf(win, 0).click();
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(win)).toHaveCount(2, { timeout: 10_000 });
}

test('1 万行文件被外部每 10 行改一处:两组都显示时重载不卡住主线程', async () => {
  test.setTimeout(120_000);
  const lines = Array.from({ length: 10_000 }, (_, i) => `  const value${i} = compute(${i}, "item ${i % 97}");`);
  const before = `${lines.join('\n')}\n`;
  const { win, ws } = await launchWith({ 'big.ts': before });
  await split(win, 'big.ts', before);
  // 记下最长的主线程长任务
  await win.evaluate(() => {
    const w = window as unknown as { __longest: number };
    w.__longest = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__longest = Math.max(w.__longest, e.duration);
    }).observe({ type: 'longtask', buffered: false });
  });
  const after = `${lines.map((l, i) => (i % 10 === 0 ? l.replace('compute', 'calc') : l)).join('\n')}\n`;
  const t0 = Date.now();
  writeFileSync(path.join(ws, 'big.ts'), after);
  await expect.poll(() => docOf(cmOf(win, 0)), { timeout: 30_000 }).toBe(after);
  await expect.poll(() => docOf(cmOf(win, 1)), { timeout: 30_000 }).toBe(after);
  const visible = Date.now() - t0;
  const longest = await win.evaluate(() => (window as unknown as { __longest: number }).__longest);
  console.log(`[e2e] 1 万行外部重载:${visible}ms 后两组都显示新内容,最长主线程长任务 ${Math.round(longest)}ms`);
  expect(longest).toBeLessThan(1500); // 修复前 19s
  // 记下重载的组 ⌘Z 撤回重载
  await cmOf(win, 1).click();
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(cmOf(win, 0)), { timeout: 10_000 }).toBe(before);
});

test('两组同一文件:外部 ab → abab,右组删掉第二个 ab 后,左组 ⌘Z 不删掉原有的 ab;右组 ⌘Z 照常撤自己的删除', async () => {
  test.setTimeout(90_000);
  const { win, ws } = await launchWith({ 'a.txt': 'ab\n' });
  await split(win, 'a.txt', 'ab\n');
  await cmOf(win, 0).click(); // 左组为活动组 → 重载记在左组
  writeFileSync(path.join(ws, 'a.txt'), 'abab\n');
  await expect.poll(() => docOf(cmOf(win, 1)), { timeout: 10_000 }).toBe('abab\n');
  await cmOf(win, 1).click();
  await select(cmOf(win, 1), 2, 4);
  await win.keyboard.press('Backspace');
  await expect.poll(() => docOf(cmOf(win, 0))).toBe('ab\n');
  await cmOf(win, 0).click();
  await win.keyboard.press('ControlOrMeta+z');
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(cmOf(win, 0))).toBe('ab\n'); // 修复前 `\n`
  await cmOf(win, 1).click();
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(cmOf(win, 0))).toBe('abab\n');
});

test('把 tab 移到下一组(⌃⌘→):目标组里光标在原处,⌘Z 撤回移动前的输入', async () => {
  test.setTimeout(90_000);
  const { win } = await launchWith({ 'a.ts': 'export const a = 1;\n' });
  await openWorkspaceFile(win, ['a.ts']);
  const cm = cmOf(win, 0);
  await expect.poll(() => docOf(cm)).toBe('export const a = 1;\n');
  await cm.click();
  await select(cm, 19, 19);
  await win.keyboard.type(' // typed');
  await select(cm, 7, 7);
  await win.keyboard.press(process.platform === 'darwin' ? 'Control+Meta+ArrowRight' : 'Control+Alt+ArrowRight');
  // 源组只有这一个文件 → 移走后关闭,只剩目标组
  await expect(groups(win)).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => docOf(cmOf(win, 0))).toBe('export const a = 1; // typed\n');
  expect(await headOf(cmOf(win, 0))).toBe(7);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => docOf(cmOf(win, 0))).toBe('export const a = 1;\n');
});
