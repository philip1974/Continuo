// 高对比度:实心填充状态下的选中 / 悬停轮廓(contrastActiveBorder)画在外侧 —— 叠在 primary 填充上只有 1.24:1(hcDark)/
// 1.64:1(hcLight)。市场选中标签(aria-pressed,实心强调色底)、主按钮悬停、已打开开关悬停:轮廓对其所落底色 ≥ 3:1、不被裁掉。
// BDD: src/__tests__/high-contrast-theme/(README「4. HC 专有边框」)
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_TAB, openSettings, settingSwitch, SETTINGS_NAV } from './helpers/settings';

/** = MarketplaceTab.tsx marketplaceTagButtonClassName(true)(选中的标签 chip)。 */
const TAG_ACTIVE_CLASS = 'rounded-full border px-3 py-1 text-[11px] transition border-accent bg-accent text-canvas';

/** 轮廓所落底色:内嵌(offset < 0)= 元素自身底色;外侧 = 最近的不透明祖先底色。返回对比度与是否被祖先 overflow 裁掉。 */
function probe(el: Element) {
  const parse = (c: string) => {
    const m = c.match(/[\d.]+/g)!.map(Number);
    return { r: m[0]!, g: m[1]!, b: m[2]!, a: m.length > 3 ? m[3]! : 1 };
  };
  const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const lum = (c: { r: number; g: number; b: number }) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const cs = getComputedStyle(el);
  const w = parseFloat(cs.outlineWidth);
  const off = parseFloat(cs.outlineOffset);
  let bg = 'rgb(0, 0, 0)';
  for (let e: Element | null = off < 0 ? el : el.parentElement; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (parse(c).a > 0.99) {
      bg = c;
      break;
    }
  }
  const [x, y] = [lum(parse(cs.outlineColor)), lum(parse(bg))];
  const b = el.getBoundingClientRect();
  const ring = { l: b.left - off - w, t: b.top - off - w, r: b.right + off + w, b: b.bottom + off + w };
  const clipped: string[] = [];
  for (let e = el.parentElement; e; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const c = e.getBoundingClientRect();
    if (ring.l < c.left - 0.1 || ring.t < c.top - 0.1 || ring.r > c.right + 0.1 || ring.b > c.bottom + 0.1) clipped.push(e.className.toString());
  }
  return { style: cs.outlineStyle, width: w, offset: off, contrast: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), clipped };
}

async function expectVisibleOutline(target: Locator, what: string, style: 'solid' | 'dashed'): Promise<void> {
  // toPass:标签 chip 带 Tailwind `transition`,切主题 / 悬停后轮廓色有 150ms 过渡,取过渡结束后的值
  await expect(async () => {
    const r = await target.evaluate(probe);
    expect(r.style, what).toBe(style);
    expect(r.width, what).toBeGreaterThanOrEqual(1);
    expect(r.contrast, what).toBeGreaterThanOrEqual(3);
    expect(r.clipped, what).toEqual([]);
  }).toPass({ timeout: 3_000 });
}

async function setTheme(window: Page, theme: string): Promise<void> {
  await window.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);
  await expect(window.locator('html')).toHaveClass(theme === 'hcDark' ? /\bhc-black\b/ : /\bhc-light\b/);
}

test('HC:市场选中标签、主按钮悬停、已打开开关悬停的轮廓对所落底色 ≥ 3:1、不被裁掉', async ({ window }) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  await openSettings(window);
  await window.getByRole('navigation', { name: SETTINGS_NAV }).getByRole('button', { name: EDITOR_TAB }).click();
  const sw = settingSwitch(window, 'editor.lineNumbers');
  await expect(sw).toHaveAttribute('data-checked', 'true');
  // 市场选中标签:插件市场要联网拉索引(测试不发真实请求),在同一设置页滚动容器里放一个与 TagButton 选中态同 class 的 chip
  //(MarketplaceTab.tsx marketplaceTagButtonClassName(true))
  await sw.evaluate((el, cls) => {
    const row = el.closest('[data-setting-row]')!;
    const group = document.createElement('div');
    group.id = 'e2e-hc-tag-row';
    group.setAttribute('role', 'group');
    group.className = 'flex flex-wrap items-center gap-1.5';
    group.innerHTML = `<button type="button" aria-pressed="true" class="${cls}">alpha</button>`;
    row.parentElement!.insertBefore(group, row);
  }, TAG_ACTIVE_CLASS);
  const tag = window.locator('#e2e-hc-tag-row button');

  for (const theme of ['hcDark', 'hcLight'] as const) {
    await setTheme(window, theme);

    await window.mouse.move(0, 0);
    await expectVisibleOutline(tag, `${theme} 市场选中标签`, 'solid');
    await tag.hover();
    await expectVisibleOutline(tag, `${theme} 市场选中标签(悬停)`, 'solid');

    // 已打开的开关(primary 填充)悬停
    await sw.hover();
    await expectVisibleOutline(sw, `${theme} 已打开开关(悬停)`, 'dashed');
    await window.mouse.move(0, 0);

    // 对话框主按钮悬停
    await window.evaluate(() => {
      void globalThis.__continuoTest!.requestPermissions('com.hc.outline', ['fs']);
    });
    const modal = window.locator('.wm-modal-content');
    await expect(modal).toBeVisible();
    const primary = modal.locator('.wm-button[data-variant="primary"]');
    await primary.hover();
    await expectVisibleOutline(primary, `${theme} 对话框主按钮(悬停)`, 'dashed');
    await window.mouse.move(0, 0);
    await window.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  }
});
