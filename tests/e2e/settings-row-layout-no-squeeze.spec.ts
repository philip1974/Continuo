// 设置项一行排版不塌陷(BDD:src/__tests__/settings-narrow-layout):第八十七轮审计 B —— 1280 宽默认窗口里资源管理器「排序方式」
// 5 个长选项的分段控件把文字列挤成几像素宽,标题一字一行、id 徽标与「…」被挤没。全量扫描所有设置项(三语 × 几种窗口宽度):
// 文字列宽 ≥ min(16rem, 行宽)、控件不超出行宽。
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EXPLORER_TAB, SETTINGS, SETTINGS_NAV } from './helpers/settings';

interface RowIssue {
  readonly id: string;
  readonly row: number;
  readonly text: number;
  readonly title: number;
  readonly overflow: number;
}

/** 当前设置页里每一行:文字列 / 标题宽度、控件超出行右缘的像素;只返回有问题的行。 */
function squeezedRows(window: Page): Promise<{ count: number; issues: RowIssue[] }> {
  return window.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-setting-row]')];
    const issues: RowIssue[] = [];
    for (const row of rows) {
      // 行 > [已修改竖条 span] + 主体布局 div > 文字列 + 控件区
      const layout = row.querySelector<HTMLElement>(':scope > div')!;
      const text = layout.firstElementChild as HTMLElement;
      const title = row.querySelector<HTMLElement>('[id^="setting-title-"]')!;
      const r = row.getBoundingClientRect();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const textW = text.getBoundingClientRect().width;
      let overflow = 0;
      for (const el of layout.querySelectorAll<HTMLElement>('*')) {
        overflow = Math.max(overflow, el.getBoundingClientRect().right - r.right);
      }
      // 行窄于 32rem 时上下排列(文字列按内容取宽、可占满整行),只查不超出;并排时文字列不得被挤到 16rem 以下
      const sideBySide = getComputedStyle(layout).flexDirection === 'row';
      if ((sideBySide && textW < 16 * rem - 1) || overflow > 1) {
        issues.push({ id: row.dataset['settingRow']!, row: r.width, text: textW, title: title.getBoundingClientRect().width, overflow });
      }
    }
    return { count: rows.length, issues };
  });
}

async function setWidth(app: ElectronApplication, width: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setSize(w, 860), width);
}

test('排序方式一行:1280 宽默认窗口里标题横排、id 徽标与描述完整,选项放不下时换到文字下方', async ({ electronApp, window }, testInfo) => {
  await setWidth(electronApp, 1280);
  await window.getByRole('button', { name: SETTINGS }).click();
  await window.getByRole('navigation', { name: SETTINGS_NAV }).getByRole('button', { name: EXPLORER_TAB }).click();
  const row = window.locator('[data-setting-row="explorer.sortOrder"]');
  await expect(row).toBeVisible();
  const title = row.locator('#setting-title-explorer\\.sortOrder');
  const titleBox = (await title.boundingBox())!;
  const lineHeight = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(titleBox.height).toBeLessThanOrEqual(lineHeight + 1); // 「Sort order」一行,不是一字一行
  expect(titleBox.width).toBeGreaterThan(40);
  await expect(row.locator('code', { hasText: 'explorer.sortOrder' })).toBeVisible();
  await row.screenshot({ path: testInfo.outputPath('sort-order-1280.png') });
  expect((await squeezedRows(window)).issues).toEqual([]);
});

test('全量扫描:三语 × 窗口宽度 × 全部设置分类,没有文字列被挤窄 / 控件超出行宽的设置项', async ({ electronApp, window }) => {
  test.setTimeout(180_000);
  await waitForTestHooks(window);
  await window.getByRole('button', { name: SETTINGS }).click();
  const nav = window.getByRole('navigation', { name: SETTINGS_NAV });
  const failures: string[] = [];
  let scanned = 0;
  for (const locale of ['en', 'zh', 'ko'] as const) {
    await window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.language', v), locale);
    await expect.poll(() => window.evaluate(() => document.documentElement.lang)).toBe(locale === 'zh' ? 'zh-CN' : locale);
    for (const width of [1600, 1280, 1000, 800]) {
      await setWidth(electronApp, width);
      const categories = await nav.getByRole('button').count();
      for (let i = 0; i < categories; i += 1) {
        await nav.getByRole('button').nth(i).click();
        await window.waitForTimeout(100);
        const { count, issues } = await squeezedRows(window);
        scanned += count;
        for (const x of issues) failures.push(`${locale} ${width}px ${x.id}: row ${x.row} text ${x.text} title ${x.title} overflow ${x.overflow}`);
      }
    }
  }
  expect(scanned).toBeGreaterThan(50);
  expect(failures).toEqual([]);
});
