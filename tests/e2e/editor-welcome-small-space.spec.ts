// 空编辑器组欢迎内容在矮 / 窄窗口与放大后(BDD: src/__tests__/editor-welcome/):不溢出容器、不盖住 dock tab;
// 图标放不下就隐藏而不是被压扁;放不下的快捷项整行隐藏(inert),显示的行标签不被挤成 0 宽。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_NO_FILE_OPEN } from './helpers/editor';

const welcomeLayout = (window: Page) =>
  window.evaluate(() => {
    const root = document.querySelector('[data-welcome-action]')!.closest('ul')!.parentElement!;
    const r = root.getBoundingClientRect();
    const visible = [...root.children]
      .flatMap((c) => (c.tagName === 'UL' ? [...c.children] : [c]))
      .filter((el) => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && !el.hasAttribute('inert'))
      .map((el) => el.getBoundingClientRect())
      .filter((b) => b.height > 0);
    const icon = root.firstElementChild!;
    const iconBox = icon.getBoundingClientRect();
    const tab = root.closest('.dv-groupview')!.querySelector('.dv-tab')!;
    const tb = tab.getBoundingClientRect();
    const hit = document.elementFromPoint(tb.left + tb.width / 2, tb.top + tb.height / 2);
    const labels = [...root.querySelectorAll('li:not([inert]) button > span:first-child')].map((s) => {
      const el = s as HTMLElement;
      return { client: el.clientWidth, scroll: el.scrollWidth, font: parseFloat(getComputedStyle(el).fontSize) };
    });
    return {
      inside: visible.every((b) => b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5),
      tabHit: hit !== null && tab.contains(hit),
      iconShown: getComputedStyle(icon).display !== 'none',
      iconSquare: Math.abs(iconBox.width - iconBox.height) < 0.5,
      labelsOk: labels.every((l) => l.client >= Math.min(l.scroll, 3 * l.font) - 0.5),
      rows: labels.length,
    };
  });

const setZoom = (window: Page, level: number) =>
  window.evaluate((z) => globalThis.__continuoTest!.setSettingValue('window.zoomLevel', z), level);

test('400×270 与 800×600 放大 +3:欢迎内容不溢出、不盖 tab,图标不变形,显示的行标签可见;恢复大窗口后全部显示', async ({
  window,
  electronApp,
}) => {
  await expect(window.getByText(EDITOR_NO_FILE_OPEN).first()).toBeVisible({ timeout: 10_000 });
  const setSize = (w: number, h: number) =>
    electronApp.evaluate(({ BrowserWindow }, [ww, hh]) => BrowserWindow.getAllWindows()[0]!.setSize(ww!, hh!), [w, h]);

  await setSize(400, 270);
  await expect.poll(() => window.evaluate(() => globalThis.innerHeight)).toBeLessThan(300);
  await expect
    .poll(() => welcomeLayout(window))
    .toMatchObject({ inside: true, tabHit: true, iconShown: false, labelsOk: true });
  // 被截断的名称悬停可见全文:名称上 title = 全文
  const titles = await window
    .locator('[data-welcome-label]')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('title'), el.textContent]));
  expect(titles.length).toBeGreaterThan(0);
  for (const [title, text] of titles) expect(title).toBe(text);

  await setSize(800, 600);
  await setZoom(window, 3);
  await expect.poll(() => window.evaluate(() => globalThis.innerHeight)).toBeLessThan(400);
  // 缩放后 innerHeight 先到位、dock 布局随后才跟上:过渡帧欢迎区仍是旧高度、行全隐藏(rows = 0,labelsOk 空数组恒真)。
  // 等到有可见行再判,并在同一份快照上断言,不另取过渡态快照。
  let zoomed: Awaited<ReturnType<typeof welcomeLayout>> | undefined;
  await expect
    .poll(async () => {
      zoomed = await welcomeLayout(window);
      return { ...zoomed, hasRows: zoomed.rows > 0 };
    })
    .toMatchObject({ inside: true, tabHit: true, labelsOk: true, hasRows: true });
  if (zoomed!.iconShown) expect(zoomed!.iconSquare).toBe(true);

  await setZoom(window, 0);
  await setSize(1280, 900);
  await expect
    .poll(() => welcomeLayout(window))
    .toMatchObject({ inside: true, tabHit: true, iconShown: true, iconSquare: true, labelsOk: true, rows: 4 });
});
