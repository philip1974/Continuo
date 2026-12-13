// editor.fontSize input min=6/max=100/step=1 → DOM 属性(范围同 VSCode EditorFontSize).
import { test, expect } from './fixtures/electron-app';
import { EDITOR_TAB, SETTINGS, SETTINGS_NAV, settingNumberInput } from './helpers/settings';

test('editor.fontSize input min/max/step 属性渲染', async ({ window }) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  const nav = window.getByRole('navigation', { name: SETTINGS_NAV });
  await expect(nav).toBeVisible({ timeout: 10_000 });
  await nav.getByRole('button', { name: EDITOR_TAB }).click();

  const input = settingNumberInput(window, 'editor.fontSize');
  await expect(input).toBeVisible();
  await expect(input).toHaveAttribute('min', '6');
  await expect(input).toHaveAttribute('max', '100');
  await expect(input).toHaveAttribute('step', '1');
});
