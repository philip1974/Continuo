// 改 settings.toggle hotkey override → CommandPalette 列表中的 hotkey 后缀同步更新.
import { test, expect } from './fixtures/electron-app';
import {
  commandPaletteInput,
  openCommandPalette,
  filterToToggleSettingsCommand,
} from './helpers/palette';
import { waitForTestHooks } from './helpers/app-ready';
import { KEYBINDINGS_TAB, openSettingsTab } from './helpers/settings';

test('改 settings.toggle hotkey override → CommandPalette 显示新 hotkey', async ({
  window,
}) => {
  await waitForTestHooks(window);

  // override settings.toggle 的 hotkey 为 mod+shift+y
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setHotkey('settings.toggle', 'mod+shift+y');
  });

  // 打开命令面板
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  await expect(input).toBeVisible();

  // 该项含 KeyCap Y(新 hotkey 的 key 部分)
  const item = await filterToToggleSettingsCommand(window);
  await expect(item).toBeVisible();
  // 'mod+shift+y' 切片含 'Y' 字符 — 用 textContent 验证
  const text = await item.textContent();
  expect(text).toMatch(/Y/i);
  // 不再含旧 hotkey ',' 的 KeyCap('settings.toggle' default 是 'mod+,')
  const keycaps = await item.locator('kbd').allTextContents();
  expect(keycaps.length).toBeGreaterThan(0);
  expect(keycaps.join('')).not.toContain(',');
});

const MAC = process.platform === 'darwin';

// VSCode keybindingLabels.ts:修饰键各平台同为 Ctrl-Shift-Alt-Meta;macLinuxKeyboardMapper 只把 a–z 转大写
test('修饰键显示顺序 ⇧ 在 ⌥ 前;非 ASCII 主键原样(ß 不显示成 SS)', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setHotkey('settings.toggle', 'alt+shift+y'));
  await openCommandPalette(window);
  const item = await filterToToggleSettingsCommand(window);
  await expect(item.locator('kbd')).toHaveText(MAC ? ['⇧', '⌥', 'Y'] : ['Shift', 'Alt', 'Y']);
  await window.keyboard.press('Escape');

  await window.evaluate(() => globalThis.__continuoTest!.setHotkey('settings.toggle', 'mod+ß'));
  await openCommandPalette(window);
  const item2 = await filterToToggleSettingsCommand(window);
  await expect(item2.locator('kbd')).toHaveText(MAC ? ['⌘', 'ß'] : ['Ctrl', 'ß']);
  await window.keyboard.press('Escape');
});

test('快捷键设置页「恢复默认」提示的默认键与 tooltip 同一格式(⌘, / Ctrl+,)', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setHotkey('settings.toggle', 'mod+shift+y'));
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const row = window.locator('main li').filter({ has: window.locator('[data-keybinding-edit="settings.toggle"]') });
  const reset = row.locator('button[aria-label*="恢复默认"], button[aria-label*="default"], button[aria-label*="기본값"]');
  await expect(reset).toHaveAttribute('title', MAC ? /[（(]⌘,[）)]/ : /[（(]Ctrl\+,[）)]/);
});
