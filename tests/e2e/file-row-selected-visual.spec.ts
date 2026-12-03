// 单击 file → row 选中视觉。树获焦时活动选中色(accent 15%)+ 焦点竖条;双击打开(焦点进编辑器)后非活动选中色
// (bg-hover = --md-surface-container-high)、不画竖条(VSCode list.inactiveSelectionBackground,focusOutline 只在 :focus 下)。
// BDD: src/__tests__/explorer-tree/(README「行的选中 / 焦点样式」)
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';

const style = (row: Locator) =>
  row.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, border: cs.borderLeftColor };
  });
/** 把 CSS 颜色表达式解析成计算值(rgb / color(srgb …) 形式与行的计算值一致)。 */
const resolve = (window: Page, value: string) =>
  window.evaluate((v) => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = v;
    document.body.appendChild(probe);
    const out = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return out;
  }, value);

test('点 README.md → row 高亮(bg-hover)', async ({ window }) => {
  const row = window
    .locator('[role=treeitem]')
    .filter({ hasText: 'README.md' })
    .first();
  await expect(row).toBeVisible();

  // 默认未选中
  const before = (await row.getAttribute('class')) ?? '';
  expect(before).not.toContain('bg-hover');

  await row.click();
  await expect(async () => {
    const after = (await row.getAttribute('class')) ?? '';
    expect(after).toContain('bg-hover');
  }).toPass({ timeout: 3_000 });
});

test('树获焦:选中行 accent 15% 底 + accent 竖条;双击打开后焦点进编辑器 → 非活动选中色、无竖条', async ({ window }) => {
  const row = window.locator('[role=treeitem]').filter({ hasText: /^README\.md$/ }).first();
  await expect(row).toBeVisible();
  const accent = await resolve(window, 'var(--md-primary)');
  const accent15 = await resolve(window, 'color-mix(in oklab, var(--md-primary) 15%, transparent)');
  const inactive = await resolve(window, 'var(--md-surface-container-high)');

  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => style(row)).toEqual({ bg: accent15, border: accent });

  await row.dblclick();
  await expect(window.locator('.cm-content')).toBeFocused({ timeout: 10_000 });
  await expect(row).toHaveAttribute('aria-selected', 'true');
  const s = await style(row);
  expect(s.bg).toBe(inactive);
  expect(s.border).not.toBe(accent);
  expect(s.bg).not.toBe(accent15);
});
