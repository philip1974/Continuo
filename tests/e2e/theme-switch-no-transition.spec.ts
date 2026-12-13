// 第 194 轮 B 组:切换主题时 tab 等控件的颜色 transition(--wm-duration-fast 140ms)也被主题 class 变化触发 → 编辑区已换色、
// 活动 tab 仍是旧色,约 140ms 后才到位。VSCode 换主题同一帧到位。ThemeProvider 切换那一帧给 <html> 加 .theme-switching
// 禁用过渡,下一帧移除。BDD: src/__tests__/theme-commands/
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { editorTabItem, openWorkspaceFile } from './helpers/editor';

test('切换主题后第 1 帧活动 tab 已是终态颜色(无新旧主题混杂帧);之后悬停过渡照常', async ({ window }) => {
  await waitForTestHooks(window);
  await openWorkspaceFile(window, ['README.md']);
  const tab = editorTabItem(window, 'README.md');
  await expect(tab).toHaveAttribute('data-active', 'true');
  await tab.evaluate((el) => el.setAttribute('data-ui650-probe', ''));

  for (const theme of ['light', 'dark'] as const) {
    const { first, final, switching } = await window.evaluate(async (t) => {
      const el = document.querySelector('[data-ui650-probe]')!;
      const read = () => {
        const s = getComputedStyle(el);
        return `${s.backgroundColor}|${s.color}|${s.borderBottomColor}`;
      };
      const html = document.documentElement;
      const wantDark = t === 'dark';
      const changed = new Promise<void>((resolve) => {
        const mo = new MutationObserver(() => {
          if (html.classList.contains('dark') === wantDark) {
            mo.disconnect();
            resolve();
          }
        });
        mo.observe(html, { attributes: true, attributeFilter: ['class'] });
      });
      globalThis.__continuoTest!.setSettingValue('general.theme', t);
      await changed;
      // 第 1 个绘制后的帧
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const first = read();
      const switching = html.classList.contains('theme-switching');
      await new Promise((r) => setTimeout(r, 600));
      return { first, final: read(), switching };
    }, theme);
    expect(first, theme).toBe(final);
    expect(switching, `${theme}:下一帧已移除 theme-switching`).toBe(false);
  }

  // 正常过渡不受影响:组件仍声明颜色 transition
  expect(await tab.evaluate((el) => getComputedStyle(el).transitionProperty)).toContain('background-color');
});
