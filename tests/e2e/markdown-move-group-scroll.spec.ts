// 第 340 轮:Markdown 编辑 / 预览 tab 移到别的组再移回原组,视口先显示移回时的位置,下一帧又跳回第一次移走前的位置(源组卸载时
// 仍记下切模式 / 守位锚点,移回时像素恢复后又被它守回)。VSCode 移动编辑器时视图状态跟着编辑器走,移回显示最后的位置。
// BDD: src/__tests__/editor-view-state-groups/、src/__tests__/markdown-mode-position/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, openWorkspaceFile } from './helpers/editor';

const README = Array.from({ length: 300 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} body text.\n`).join('\n');
const SCROLLER = '.milkdown >> xpath=ancestor::div[contains(@class,"overflow-auto")][1]';
const groups = (page: Page) => page.locator('[data-editor-panel-root]');
const exec = (page: Page, id: string) => page.evaluate((cmd) => globalThis.__continuoTest!.executeCommand(cmd), id);

async function scrollTo(group: Locator, top: number): Promise<void> {
  const scroller = group.locator(SCROLLER);
  await expect(group.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
  await scroller.evaluate((el, t) => {
    el.scrollTop = t;
  }, top);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(top);
  await group.page().waitForTimeout(300); // 滚动事件落入缓存
}

/**
 * 执行 run,随后约 1.5s 内逐帧记下第 groupIndex 个编辑器组(在 DOM 里的)里 Milkdown 滚动容器的 scrollTop(尚未挂载的帧不记)。
 * popout 子窗里的多个编辑器组是同一 dock 组的 tab,只有活动的那个在 DOM 里 → 传 0。
 */
async function sampleFrames(page: Page, groupIndex: number, run: () => Promise<unknown>): Promise<number[]> {
  await page.evaluate((index) => {
    const w = window as unknown as { __ui1099Samples: number[] };
    w.__ui1099Samples = [];
    const end = performance.now() + 1500;
    const tick = () => {
      const group = document.querySelectorAll('[data-editor-panel-root]')[index];
      const scroller = group?.querySelector('.milkdown')?.closest('div.overflow-auto') as HTMLElement | null | undefined;
      if (scroller && group!.querySelector('.milkdown .ProseMirror')) w.__ui1099Samples.push(scroller.scrollTop);
      if (performance.now() < end) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, groupIndex);
  await run();
  await page.waitForTimeout(1800);
  return page.evaluate(() => (window as unknown as { __ui1099Samples: number[] }).__ui1099Samples);
}

/** t.txt 打开后 ⌘\ 拆成两组,回到组 1 打开 README.md 并切到 mode。 */
async function setup(window: Page, workspaceRoot: string, mode: RegExp): Promise<void> {
  writeFileSync(path.join(workspaceRoot, 'README.md'), README);
  writeFileSync(path.join(workspaceRoot, 't.txt'), 'text\n');
  await openWorkspaceFile(window, ['t.txt']);
  await window.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups(window)).toHaveCount(2, { timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+1');
  await openWorkspaceFile(window, ['README.md']);
  const g1 = groups(window).nth(0);
  await g1.getByRole('radio', { name: mode }).click();
  await expect(g1.getByRole('radio', { name: mode })).toHaveAttribute('aria-checked', 'true');
}

function expectNoJumpBack(samples: number[]): void {
  expect(samples.length).toBeGreaterThan(3);
  expect(samples.filter((v) => Math.abs(v - 1500) <= 50)).toEqual([]);
  expect(samples.at(-1)).toBe(4000);
}

for (const [label, mode] of [
  ['编辑', EDITOR_MODE_EDIT],
  ['预览', EDITOR_MODE_PREVIEW],
] as const) {
  test(`${label}模式:移到下一组 → 滚动 → 移回上一组,逐帧不跳回第一次移走前的位置`, async ({ window, workspaceRoot }) => {
    await setup(window, workspaceRoot, mode);
    await scrollTo(groups(window).nth(0), 1500);
    await exec(window, 'workbench.action.moveEditorToNextGroup');
    const g2 = groups(window).nth(1);
    await expect(g2.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => g2.locator(SCROLLER).evaluate((el) => el.scrollTop)).toBe(1500);
    await scrollTo(g2, 4000);
    const samples = await sampleFrames(window, 0, () => exec(window, 'workbench.action.moveEditorToPreviousGroup'));
    expectNoJumpBack(samples);
  });
}

// 第 341 轮:在组 1 关掉 README(文件仍开在拆分出的组 2)时组 1 的旧锚点 / 像素滚动没丢;再把组 2 的 README 移回组 1,先显示转交来的
// 位置,下一帧被组 1 关闭前的旧锚点拉回 1500。复现 A:组 1 切到 t.txt(README 卸载记锚点)后中键关掉后台 README,组 2 滚到 4000 移回;
// 复现 B:组 1「关闭编辑器」关掉活动的 README,组 2 不滚动(0)移回。VSCode moveEditor 视图状态跟着被移动的编辑器走。
for (const [label, mode] of [
  ['编辑', EDITOR_MODE_EDIT],
  ['预览', EDITOR_MODE_PREVIEW],
] as const) {
  for (const repro of ['A', 'B'] as const) {
    test(`${label}模式(复现 ${repro}):组 1 关掉 README 后把拆分出的副本移回组 1,不被组 1 的旧位置拉回`, async ({
      window,
      workspaceRoot,
    }) => {
      await setup(window, workspaceRoot, mode);
      const g1 = groups(window).nth(0);
      await scrollTo(g1, 1500);
      await exec(window, 'workbench.action.splitEditor');
      await expect(groups(window)).toHaveCount(3, { timeout: 10_000 });
      const g2 = groups(window).nth(1);
      await expect(g2.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
      const g1Readme = g1.getByRole('tab').filter({ hasText: 'README.md' });
      if (repro === 'A') {
        await g1.getByRole('tab').filter({ hasText: 't.txt' }).click();
        await expect(g1.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
        await g1Readme.click({ button: 'middle' });
      } else {
        await g1Readme.click();
        await expect(g1.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
        await exec(window, 'workbench.action.closeActiveEditor');
      }
      await expect(g1Readme).toHaveCount(0);
      const target = repro === 'A' ? 4000 : 0;
      if (repro === 'A') await scrollTo(g2, target);
      await g2.getByRole('tab').filter({ hasText: 'README.md' }).click();
      await expect.poll(() => g2.locator(SCROLLER).evaluate((el) => el.scrollTop)).toBe(target);
      const samples = await sampleFrames(window, 0, () => exec(window, 'workbench.action.moveEditorToPreviousGroup'));
      expect(samples.length).toBeGreaterThan(3);
      expect(samples.filter((v) => Math.abs(v - 1500) <= 50)).toEqual([]);
      // 移走后组 2 变空关闭,组 1 随之变宽重新排版(浏览器滚动锚定可差几像素):终值在转交位置附近即可
      expect(Math.abs(samples.at(-1)! - target), JSON.stringify(samples)).toBeLessThanOrEqual(30);
    });
  }
}

// 复制(拆分)不是移动:同一文件在两组各自独立,组 1 切走再切回仍是组 1 自己的位置(锚点照常记、不被另一组的滚动带走)
test('编辑模式:拆分到另一组后两组各自滚动,组 1 切走再切回仍是自己的位置', async ({ window, workspaceRoot }) => {
  await setup(window, workspaceRoot, EDITOR_MODE_EDIT);
  const g1 = groups(window).nth(0);
  await scrollTo(g1, 1500);
  await exec(window, 'workbench.action.splitEditor');
  await expect(groups(window)).toHaveCount(3, { timeout: 10_000 });
  const g2 = groups(window).nth(1);
  await expect(g2.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
  await scrollTo(g2, 4000);
  await g1.getByRole('tab').filter({ hasText: 't.txt' }).click();
  await expect(g1.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  const samples = await sampleFrames(window, 0, () => g1.getByRole('tab').filter({ hasText: 'README.md' }).click());
  expect(samples.length).toBeGreaterThan(3);
  // 拆分后组 1 变窄重新排版:按组 1 自己的锚点守住阅读位置,像素可差几像素
  expect(Math.abs(samples.at(-1)! - 1500)).toBeLessThanOrEqual(30);
  expect(await g2.locator(SCROLLER).evaluate((el) => el.scrollTop)).toBe(4000);
});

// 移动编辑器的目标组限于所在窗口(同 VSCode 按窗口的编辑器部件):在 popout 子窗里的两个组之间往返。子窗的多个编辑器组是同一
// dock 组的 tab,移走时源组随之被切到后台,修复前也不留可用锚点(本用例在修复前同样通过),作为子窗路径的回归守护。
test('编辑模式:popout 子窗里移到下一组 → 滚动 → 移回,逐帧不跳回', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await setup(window, workspaceRoot, EDITOR_MODE_EDIT);
  // 组 1(t.txt + README.md)移到新窗口
  const before = electronApp.windows().length;
  await exec(window, 'workbench.action.moveEditorGroupToNewWindow');
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(before + 1);
  const popout = electronApp.windows().find((w) => w !== window)!;
  await expect(groups(popout)).toHaveCount(1, { timeout: 10_000 });
  const p1 = groups(popout).nth(0);
  await scrollTo(p1, 1500);

  // 子窗里没有下一组 → 向右拆出新组再移过去(命令作用于触发它的窗口;子窗无测试钩子,原生按键触发:⌃⌘→ / ⌃⌥→)
  const nativeMove = (key: 'ArrowRight' | 'ArrowLeft') =>
    popout.evaluate(
      ([key, mac]) => {
        const target = document.activeElement ?? document.body;
        const init = { key, code: key, ctrlKey: true, metaKey: mac, altKey: !mac, bubbles: true, cancelable: true };
        target.dispatchEvent(new KeyboardEvent('keydown', init));
        target.dispatchEvent(new KeyboardEvent('keyup', init));
      },
      [key, process.platform === 'darwin'] as const,
    );
  await p1.locator('.milkdown .ProseMirror').evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
  await expect.poll(() => p1.locator(SCROLLER).evaluate((el) => el.scrollTop)).toBe(1500);
  await nativeMove('ArrowRight');
  // 子窗只有一个 dock 组:新编辑器组成为它的第二个 tab(「编辑器 2」),README.md 在其中
  const dockTabs = popout.locator('.dv-tab');
  await expect(dockTabs).toHaveCount(2, { timeout: 10_000 });
  const p2 = groups(popout).first();
  await expect(p2.getByRole('tab').filter({ hasText: 'README.md' })).toHaveCount(1, { timeout: 10_000 });
  await expect(p2.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => p2.locator(SCROLLER).evaluate((el) => el.scrollTop)).toBe(1500);
  await scrollTo(p2, 4000);
  await expect(p2.locator('.milkdown .ProseMirror')).toBeFocused();
  const samples = await sampleFrames(popout, 0, () => nativeMove('ArrowLeft'));
  expectNoJumpBack(samples);
});
