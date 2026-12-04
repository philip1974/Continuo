import { CLOSE_SETTINGS, EDITOR_TAB, SETTINGS, SETTINGS_NAV, settingNumberInput } from './helpers/settings';
// 编辑器字号 setting 改 → CodeMirror 容器 inline style.fontSize 实时同步.
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';

test('editor.fontSize 改 → CodeMirror 容器 fontSize 同步', async ({
  window,
}) => {
  // 打开一个代码文件让 CodeEditor 渲染
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });

  // 默认字号:CodeEditor 通过 useSettingValue('editor.fontSize', 13) → outer div 的 inline fontSize:13px
  // 找到 cm 容器外层(CodeEditor 用 div style fontSize 包裹).
  // 简单做:在 SettingsPanel 改 fontSize 到 20,看 cm 容器的 fontSize.
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: EDITOR_TAB })
    .click();

  const fontInput = settingNumberInput(window, 'editor.fontSize');
  await fontInput.fill('20');
  // 等 store 写入 + 重渲
  await window.waitForTimeout(200);

  // 关 Settings 回到 Editor
  await window.getByRole('button', { name: CLOSE_SETTINGS }).click();
  await window.waitForTimeout(400);

  // 经设置面板 UI 改值(区别于 editor-font-size-css 走 testing hook):CodeEditor 容器(.cm-editor 的父)
  // inline style.fontSize 同步到 20px
  await expect
    .poll(() =>
      window.evaluate(() => {
        const cmEl = document.querySelector('.cm-editor');
        return cmEl?.parentElement?.style.fontSize ?? null;
      }),
    )
    .toBe('20px');
});

// 范围同 VSCode EditorFontSize(minimum 6 / maximum 100):6 / 100 经设置页生效;5 / 101 越界红字、不提交(此前 10..28)。
test('editor.fontSize:6 / 100 被接受并生效,5 / 101 越界不提交', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click();
  await expect(window.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  const editorFontSize = () => window.evaluate(() => document.querySelector('.cm-editor')?.parentElement?.style.fontSize ?? null);
  const stored = () => window.evaluate(() => globalThis.__continuoTest!.getSettingValue('editor.fontSize'));
  await waitForTestHooks(window);

  await window.getByRole('button', { name: SETTINGS }).click();
  const nav = window.getByRole('navigation', { name: SETTINGS_NAV });
  await expect(nav).toBeVisible({ timeout: 10_000 });
  await nav.getByRole('button', { name: EDITOR_TAB }).click();
  const fontInput = settingNumberInput(window, 'editor.fontSize');
  await expect(fontInput).toHaveAttribute('min', '6');
  await expect(fontInput).toHaveAttribute('max', '100');

  for (const ok of ['6', '100']) {
    await fontInput.fill(ok);
    await expect(fontInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect.poll(stored).toBe(Number(ok));
  }
  const err = window.locator('[id="setting-error-editor.fontSize"]');
  for (const bad of ['5', '101']) {
    await fontInput.fill(bad);
    await expect(fontInput).toHaveAttribute('aria-invalid', 'true');
    await expect(err).toHaveText(/6.*100/);
    // 越过防抖时长(1s)仍不提交
    await window.waitForTimeout(1_500);
    expect(await stored()).toBe(100);
  }
  // 回到编辑器:容器字号 100px
  await window.getByRole('button', { name: CLOSE_SETTINGS }).click();
  await expect.poll(editorFontSize).toBe('100px');
});
