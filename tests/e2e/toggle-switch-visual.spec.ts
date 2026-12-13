// 设置页布尔开关用 design Switch(wm-switch):data-checked 跟随值,打开态轨道 / 滑块颜色区分可见
// (旧实现打开态 bg-accent 轨道 + bg-fg 滑块暗色仅 1.32:1)。键盘 Space 可切换。
import { test, expect } from './fixtures/electron-app';
import { EDITOR_TAB, SETTINGS, SETTINGS_NAV, settingSwitch } from './helpers/settings';

test('显示行号 Switch: 默认打开 → 点击关闭 → Space 再打开,滑块与轨道颜色不同', async ({
  window,
}) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: EDITOR_TAB })
    .click();

  const toggle = settingSwitch(window, 'editor.lineNumbers');
  await expect(toggle).toHaveClass(/\bwm-switch\b/);
  await expect(toggle).toHaveAttribute('data-checked', 'true');
  const colors = await toggle.evaluate((el) => ({
    track: getComputedStyle(el).backgroundColor,
    thumb: getComputedStyle(el.querySelector('.wm-switch__thumb')!).backgroundColor,
  }));
  expect(colors.thumb).not.toBe(colors.track);

  await toggle.click();
  await expect(toggle).toHaveAttribute('data-checked', 'false', { timeout: 3_000 });

  await toggle.focus();
  await window.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('data-checked', 'true', { timeout: 3_000 });
});

// 减少动态效果下点开关:状态变化后的下一帧滑块已在终点、无进行中的过渡(VSCode switch.css
// `.monaco-reduce-motion .monaco-switch, .monaco-switch-thumb { transition: none }`;此前滑块仍 140ms 滑动)。
test('减少动态效果:点击开关后下一帧滑块即到终点,无过渡动画', async ({ window }) => {
  await window.emulateMedia({ reducedMotion: 'reduce' });
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: EDITOR_TAB })
    .click();

  const toggle = settingSwitch(window, 'editor.lineNumbers');
  await expect(toggle).toHaveAttribute('data-checked', 'true');

  for (const expected of ['false', 'true'] as const) {
    const frame = await toggle.evaluate(
      (el, want) =>
        new Promise<{ running: number; thumb: string }>((resolve) => {
          const thumb = el.querySelector('.wm-switch__thumb')!;
          const observer = new MutationObserver(() => {
            if (el.getAttribute('data-checked') !== want) return;
            observer.disconnect();
            requestAnimationFrame(() =>
              resolve({
                running: el.getAnimations({ subtree: true }).length,
                thumb: getComputedStyle(thumb).transform,
              }),
            );
          });
          observer.observe(el, { attributes: true, attributeFilter: ['data-checked'] });
          (el as HTMLElement).click();
        }),
      expected,
    );
    expect(frame.running).toBe(0);
    // 关:translateX(2px);开:translateX(18px)
    expect(frame.thumb).toBe(`matrix(1, 0, 0, 1, ${expected === 'true' ? 18 : 2}, 0)`);
  }
});
