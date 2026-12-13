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

// 第 199 轮 A1 复审:树的右键菜单开着(含空白处根菜单,挂在树外层滚动容器上)时树仍是活动列表;Esc 关闭后到焦点还原之间
// (Radix 卸载后 setTimeout 才还原)不闪一帧非活动色(VSCode 无中间帧)。
test('空白处右键菜单开着 → 选中行仍是活动选中色;Esc 关闭后焦点回行', async ({ window }) => {
  const row = window.locator('[role=treeitem]').filter({ hasText: /^README\.md$/ }).first();
  await expect(row).toBeVisible();
  const accent15 = await resolve(window, 'color-mix(in oklab, var(--md-primary) 15%, transparent)');
  await row.click();
  await expect.poll(() => style(row).then((s) => s.bg)).toBe(accent15);

  // 滚动容器(树容器的父元素)底部的空白处
  const scroll = window.locator('[data-explorer-file-tree]').locator('xpath=..');
  const box = (await scroll.boundingBox())!;
  const lastRow = (await window.locator('[role=treeitem]').last().boundingBox())!;
  expect(box.y + box.height - 6).toBeGreaterThan(lastRow.y + lastRow.height);
  await window.mouse.click(box.x + box.width / 2, box.y + box.height - 6, { button: 'right' });
  await expect(window.getByRole('menu')).toBeVisible();
  expect((await style(row)).bg).toBe(accent15);

  // 右键空白处焦点进树(VSCode 列表含空白区),Esc 后还原到行
  await window.keyboard.press('Escape');
  await expect(window.getByRole('menu')).toHaveCount(0);
  await expect(row).toBeFocused();
  expect((await style(row)).bg).toBe(accent15);

  // 单击空白处清除选中(侧栏 <aside role="none"> 是树的祖先,不能被当成行)
  await window.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
  await expect(row).toHaveAttribute('aria-selected', 'false');
});

test('行右键菜单 Esc 关闭:关闭到焦点还原之间逐帧 / 逐次 DOM 变更采样,选中行始终是活动选中色', async ({ window }) => {
  const row = window.locator('[role=treeitem]').filter({ hasText: /^README\.md$/ }).first();
  await expect(row).toBeVisible();
  const accent15 = await resolve(window, 'color-mix(in oklab, var(--md-primary) 15%, transparent)');
  await row.click();
  await row.click({ button: 'right' });
  await expect(window.getByRole('menu')).toBeVisible();
  await expect.poll(() => style(row).then((s) => s.bg)).toBe(accent15);

  // 每帧(rAF)与每批 DOM 变更(MutationObserver 微任务,早于 Radix 的 setTimeout 焦点还原)记下选中行底色,采到焦点回行后再 10 帧
  await row.evaluate((el) => {
    const w = window as unknown as { __rowSamples?: string[] };
    const samples: string[] = [];
    const sample = () => samples.push(getComputedStyle(el).backgroundColor);
    const mo = new MutationObserver(sample);
    mo.observe(document, { subtree: true, childList: true, attributes: true });
    let after = -1;
    const tick = () => {
      sample();
      if (after < 0 && document.activeElement === el && document.querySelector('[role=menu]') === null) after = 0;
      if (after >= 0 && ++after > 10) {
        mo.disconnect();
        w.__rowSamples = samples;
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await window.keyboard.press('Escape');
  await expect(window.getByRole('menu')).toHaveCount(0);
  await expect.poll(() => window.evaluate(() => (window as unknown as { __rowSamples?: string[] }).__rowSamples !== undefined)).toBe(true);
  const samples = await window.evaluate(() => (window as unknown as { __rowSamples: string[] }).__rowSamples);
  expect(samples.length).toBeGreaterThan(10);
  expect(samples.filter((bg) => bg !== accent15)).toEqual([]);
  await expect(row).toBeFocused();
});
