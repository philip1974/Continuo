// ⌘P / ⇧⌘P 输入框固定在顶部(标题栏下),不随结果数上下跳(VSCode quickInputController.layout:top = titleBarOffset,
// 无命令中心时即标题栏高度)。此前 Modal 垂直居中:⌘P 空查询 y≈178 → 1 个结果 y≈370。
// BDD: src/__tests__/design-system-modal/(Modal placement="top")
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { commandPaletteInput, openCommandPalette, openQuickOpen, quickOpenInput } from './helpers/palette';

const topOf = async (l: Locator): Promise<number> => Math.round((await l.boundingBox())!.y);
/** 弹窗内容区上沿到窗口上方应用内标题栏底边(无应用内标题栏为 0)的距离。 */
const gapBelowTitleBar = (window: Page): Promise<number> =>
  window.evaluate(() => {
    const bar = document.querySelector('[data-titlebar]')?.getBoundingClientRect().bottom ?? 0;
    return Math.round(document.querySelector('.wm-modal-content')!.getBoundingClientRect().top - bar);
  });

test('Quick Open:输入框位置与结果数无关,紧贴标题栏下方', async ({ window }) => {
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await expect(window.locator('.wm-modal-content')).toContainText('README.md', { timeout: 10_000 });
  const many = await topOf(input);
  await input.fill('README.md');
  await expect(window.locator('.wm-modal-content li')).toHaveCount(1);
  expect(await topOf(input)).toBe(many);
  await input.fill('zzzz-no-such-file');
  await expect(window.locator('.wm-modal-content li')).toHaveCount(0);
  expect(await topOf(input)).toBe(many);
  expect(await gapBelowTitleBar(window)).toBe(0);
});

test('命令面板:有结果与无匹配时输入框位置不变,紧贴标题栏下方', async ({ window }) => {
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  const full = await topOf(input);
  await input.fill('zzzz-no-such-command');
  await expect(window.locator('.wm-modal-content [role="option"]')).toHaveCount(0);
  expect(await topOf(input)).toBe(full);
  expect(await gapBelowTitleBar(window)).toBe(0);
});
