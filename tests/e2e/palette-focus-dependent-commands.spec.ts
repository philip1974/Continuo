// 从命令面板执行依赖焦点的命令,结果与按快捷键一致:面板先关闭、焦点还给打开前的元素,再执行命令(VSCode Quick Input 先 hide
// 还焦点再 run)。此前面板关闭与执行在同一批更新里,命令执行时焦点仍在面板输入框 → 切换终端 / 聚焦下一·上一部分按「焦点不在任何
// 区域」判断。BDD: src/__tests__/command-palette/(执行)
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { commandPaletteInput, COMMAND_LIST, openCommandPalette } from './helpers/palette';
import { TERMINAL_PANEL_TAB } from './helpers/editor';

const FOCUS_NEXT_PART = /(聚焦到下一部分|Focus Next Part|다음 부분에 포커스)/;
const FOCUS_PREVIOUS_PART = /(聚焦到上一部分|Focus Previous Part|이전 부분에 포커스)/;
const TOGGLE_TERMINAL = /(切换终端|Toggle Terminal|터미널 설정\/해제)/;
const SHOW_EXPLORER = /(显示资源管理器|Show Explorer|탐색기 표시)/;

/** 命令面板按英文原名筛出命令,点击标题恰为 title 的那一项(「Toggle Terminal Zoom」等同前缀命令可能排在前面)执行。 */
async function runFromPalette(window: Page, query: string, title: RegExp): Promise<void> {
  await openCommandPalette(window);
  await commandPaletteInput(window).fill(query);
  const exact = new RegExp(`^${title.source}$`);
  await window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ has: window.locator('span.truncate', { hasText: exact }) })
    .click();
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
}

const focusArea = (window: Page): Promise<string> =>
  window.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'body';
    if (el.closest('.xterm')) return 'terminal';
    if (el.closest('.cm-editor')) return 'editor';
    const part = el.closest('[data-workbench-part]')?.getAttribute('data-workbench-part');
    if (part === 'sidebar' && el.getAttribute('role') === 'treeitem') return 'sidebar:treeitem';
    return part ?? el.tagName;
  });

async function focusEditor(window: Page): Promise<void> {
  const cm = window.locator('.cm-content');
  await cm.click();
  await expect(cm).toBeFocused();
}

test('聚焦下一部分 / 上一部分:从编辑器经命令面板执行 → 状态栏 / 侧栏,与 F6 / ⇧F6 一致', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  await expect(window.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });

  for (const [key, query, title, expected] of [
    ['F6', 'Focus Next Part', FOCUS_NEXT_PART, 'statusbar'],
    ['Shift+F6', 'Focus Previous Part', FOCUS_PREVIOUS_PART, 'sidebar:treeitem'],
  ] as const) {
    await focusEditor(window);
    await window.keyboard.press(key);
    await expect.poll(() => focusArea(window), { message: key }).toBe(expected);

    await focusEditor(window);
    await runFromPalette(window, query, title);
    await expect.poll(() => focusArea(window), { message: query }).toBe(expected);
  }

  // 状态栏里再执行「聚焦下一部分」→ 活动栏(F6 同)
  await focusEditor(window);
  await window.keyboard.press('F6');
  await expect.poll(() => focusArea(window)).toBe('statusbar');
  await runFromPalette(window, 'Focus Next Part', FOCUS_NEXT_PART);
  await expect.poll(() => focusArea(window)).toBe('activitybar');
});

test('切换终端:编辑器里执行 → 终端获焦;终端里执行 → 回到编辑器(与 ⌃` 一致)', async ({ window }) => {
  test.setTimeout(90_000);
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  await expect(window.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await focusEditor(window);

  await runFromPalette(window, 'Toggle Terminal', TOGGLE_TERMINAL);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(() => focusArea(window), { timeout: 15_000 }).toBe('terminal');

  // 焦点在终端:命令面板执行与 ⌃` 一样回到编辑器(此前判成「不在终端」→ 留在终端)
  await runFromPalette(window, 'Toggle Terminal', TOGGLE_TERMINAL);
  await expect.poll(() => focusArea(window)).toBe('editor');

  await window.keyboard.press('Control+Backquote');
  await expect.poll(() => focusArea(window)).toBe('terminal');
  await window.keyboard.press('Control+Backquote');
  await expect.poll(() => focusArea(window)).toBe('editor');
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1);
});

test('显示资源管理器:从编辑器经命令面板执行 → 文件树获焦(与 ⇧⌘E 一致)', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  await expect(window.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });

  await focusEditor(window);
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect.poll(() => focusArea(window)).toBe('sidebar:treeitem');

  await focusEditor(window);
  await runFromPalette(window, 'Show Explorer', SHOW_EXPLORER);
  await expect.poll(() => focusArea(window)).toBe('sidebar:treeitem');
});
