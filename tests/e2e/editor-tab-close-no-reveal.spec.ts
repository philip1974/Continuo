// 点 × / 中键关闭 tab、活动 tab 变脏不把滚开的 tab 栏跳回活动 tab;⌘W 仍滚入新的活动 tab(VSCode multiEditorTabsControl
// blockRevealActiveTabOnce / updateEditorDirty 不 layout)。关闭非活动脏 tab 时确认框弹出前先切到该 tab,取消后停在该 tab
//(VSCode editorGroupView.doHandleCloseConfirmation)。BDD: src/__tests__/editor-header/、src/__tests__/editor-dirty-close/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_CLOSE_A_TS, EDITOR_SAVE_CHANGES_TITLE, EDITOR_TABS } from './helpers/editor';

const EDITOR_TAB_LABELS = ['编辑器标签', 'Editor tabs', '편집기 탭'];

/** 编辑器 tab 栏的滚动状态与激活 tab 是否在可视区内。 */
async function tabBar(window: Page): Promise<{ scrollLeft: number; max: number; activeInView: boolean }> {
  return window.evaluate((labels) => {
    const list = [...document.querySelectorAll<HTMLElement>('[role=tablist]')].find((el) =>
      labels.includes(el.getAttribute('aria-label') ?? ''),
    )!;
    const active = list.querySelector<HTMLElement>('[role=tab][aria-selected="true"]')!;
    const l = list.getBoundingClientRect();
    const t = active.getBoundingClientRect();
    return {
      scrollLeft: list.scrollLeft,
      max: list.scrollWidth - list.clientWidth,
      activeInView: t.left >= l.left - 1 && t.right <= l.right + 1,
    };
  }, EDITOR_TAB_LABELS);
}

/** 用户把 tab 栏滚到 x(夹在滚动范围内),返回实际 scrollLeft。 */
async function scrollTabBar(window: Page, x: number): Promise<number> {
  return window.evaluate(
    ([labels, to]) => {
      const list = [...document.querySelectorAll<HTMLElement>('[role=tablist]')].find((el) =>
        labels.includes(el.getAttribute('aria-label') ?? ''),
      )!;
      list.scrollLeft = to;
      return list.scrollLeft;
    },
    [EDITOR_TAB_LABELS, x] as const,
  );
}

/** 等两帧(让 layout effect / ResizeObserver 回调都跑完)。 */
async function frames(window: Page): Promise<void> {
  await window.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
}

test('16 个 tab:滚开后点 × / 中键关闭、活动 tab 变脏 → tab 栏不跳回;⌘W 仍滚入新的活动 tab', async ({
  window,
  workspaceRoot,
  electronApp,
}) => {
  // 窗口宽 900:16 个 tab 必然溢出
  await electronApp.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const [, h] = w.getSize();
    w.setSize(900, h!);
  });
  const name = (i: number) => `file-${String(i).padStart(2, '0')}.ts`;
  for (let i = 1; i <= 16; i++) writeFileSync(path.join(workspaceRoot, 'src', name(i)), `export const f${i} = ${i};\n`);
  await window.locator('text=src').first().click();
  for (let i = 1; i <= 16; i++) {
    await window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src', name(i))}"]`).dblclick();
    await expect(window.locator('.cm-content')).toContainText(`f${i} = ${i}`, { timeout: 10_000 });
  }
  const tabs = window.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
  await expect(tabs).toHaveCount(16);
  // 激活第 1 个(DOM click,不让 Playwright 先滚动),再把 tab 栏滚到最右:激活 tab 在左侧外
  await tabs.first().evaluate((el) => (el as HTMLElement).click());
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(window)).activeInView).toBe(true);
  const before = await scrollTabBar(window, 1_000_000);
  expect(before).toBeGreaterThan(0);
  expect((await tabBar(window)).activeInView).toBe(false);

  // 点倒数第 2 个 tab 的 ×(在可视区内)
  const closeOf = (i: number) => window.getByRole('button', { name: new RegExp(`^(关闭 |Close )?${name(i).replace('.', '\\.')}( 닫기)?$`) });
  await window.getByRole('tab', { name: name(15) }).hover();
  await closeOf(15).click();
  await expect(tabs).toHaveCount(15);
  await frames(window);
  let bar = await tabBar(window);
  expect(bar.scrollLeft).toBe(Math.min(before, bar.max));
  expect(bar.activeInView).toBe(false);

  // 中键关闭倒数第 2 个(file-14)
  const afterX = bar.scrollLeft;
  await window.getByRole('tab', { name: name(14) }).click({ button: 'middle' });
  await expect(tabs).toHaveCount(14);
  await frames(window);
  bar = await tabBar(window);
  expect(bar.scrollLeft).toBe(Math.min(afterX, bar.max));
  expect(bar.activeInView).toBe(false);

  // 活动 tab(file-01)变脏:首个字符后 tab 栏不动
  const scrolled = bar.scrollLeft;
  await window.locator('.cm-content').click();
  await window.keyboard.type('x');
  await expect(tabs.first()).toHaveAttribute('data-dirty', 'true');
  await frames(window);
  bar = await tabBar(window);
  expect(bar.scrollLeft).toBe(scrolled);
  expect(bar.activeInView).toBe(false);

  // 撤销到不脏(⌘W 不弹确认框),tab 栏滚到中间(file-01 在左侧外、file-16 在右侧外):⌘W 关掉 file-01,
  // 接替的 file-16(最近使用)被滚入
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await window.keyboard.press(`${mod}+z`);
  await expect(tabs.first()).toHaveAttribute('data-dirty', 'false');
  const mid = await scrollTabBar(window, Math.floor(bar.max / 2));
  expect((await tabBar(window)).activeInView).toBe(false);
  await window.keyboard.press(`${mod}+w`);
  await expect(tabs).toHaveCount(13);
  await expect(window.getByRole('tab', { name: name(16) })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await tabBar(window)).activeInView).toBe(true);
  expect((await tabBar(window)).scrollLeft).not.toBe(mid);
});

test('a 脏、切到 b,点 a 的 × → 确认框期间 a 是活动 tab、编辑区显示 a;Esc 后停在 a', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a = 1;', { timeout: 10_000 });
  await cm.click();
  await window.keyboard.type(' // dirty');
  await window.locator('text=b.ts').first().dblclick();
  await expect(cm).toContainText('export const b = 2;', { timeout: 10_000 });
  const tabA = window.getByRole('tab', { name: 'a.ts' });
  const tabB = window.getByRole('tab', { name: 'b.ts' });
  await expect(tabB).toHaveAttribute('aria-selected', 'true');
  await expect(tabA).toHaveAttribute('data-dirty', 'true');

  await tabA.hover();
  await window.getByRole('button', { name: EDITOR_CLOSE_A_TS }).click();
  const dialog = window.locator('.wm-modal-content');
  await expect(dialog).toContainText(EDITOR_SAVE_CHANGES_TITLE);
  await expect(tabA).toHaveAttribute('aria-selected', 'true');
  await expect(cm).toContainText('// dirty');

  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: 5_000 });
  await expect(tabA).toHaveAttribute('aria-selected', 'true');
  await expect(tabB).toHaveAttribute('aria-selected', 'false');
  await expect(cm).toContainText('// dirty');
});
