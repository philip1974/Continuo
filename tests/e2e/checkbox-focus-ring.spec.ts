// 原生复选框的键盘焦点环与其它控件同为 --md-focus-ring 实线(VSCode focusBorder),不落回系统强调色(Chromium outline: auto)。
// BDD: src/__tests__/design-system/(原生按钮键盘焦点环)
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';

test('权限对话框的复选框:Tab 聚焦后轮廓为 1px solid --md-focus-ring', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => {
    void globalThis.__continuoTest!.requestPermissions('com.focus.ring', ['fs', 'network']);
  });
  const modal = window.locator('.wm-modal-content');
  await expect(modal).toBeVisible();
  const box = modal.locator('input[type=checkbox]').first();
  // 键盘走到第一个复选框(真实 Tab 序列,:focus-visible 生效)
  for (let i = 0; i < 12 && !(await box.evaluate((el) => el === document.activeElement)); i++) {
    await window.keyboard.press('Shift+Tab');
  }
  await expect(box).toBeFocused();
  const ring = await box.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--md-focus-ring)';
    document.body.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const cs = getComputedStyle(el);
    return { focusVisible: el.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, expected };
  });
  expect(ring).toEqual({ focusVisible: true, style: 'solid', width: '1px', color: ring.expected, expected: ring.expected });
  await window.keyboard.press('Escape');
});
