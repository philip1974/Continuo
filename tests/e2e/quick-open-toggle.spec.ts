// 选择器开着时再按其热键:保持打开(VSCode QuickAccessController.show 同前缀直接返回;Quick Open 文件模式的 ⌘P 快速导航见
// quick-open-quick-navigate.spec.ts)。BDD: src/__tests__/picker-shared/
import { test, expect } from './fixtures/electron-app';
import {
  commandPaletteInput,
  openCommandPalette,
  openQuickOpen,
  quickOpenInput,
} from './helpers/palette';
import { dispatchModKey } from './helpers/hotkeys';

test('Ctrl+P 二次 → Quick Open 保持打开', async ({ window }) => {
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await expect(input).toBeVisible();

  await dispatchModKey(window, 'p');
  await expect(input).toBeVisible();
});

test('Ctrl+Shift+P 二次 → 命令面板保持打开', async ({ window }) => {
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  await expect(input).toBeVisible();

  await dispatchModKey(window, 'p', { shift: true });
  await expect(input).toBeVisible();
});
