// 编辑 hotkey 时按下已绑定的组合 → 冲突警告显示.
import { test, expect } from './fixtures/electron-app';
import {
  EDIT_HOTKEY_SELECTOR,
  KEYBINDING_CAPTURE_MODAL,
  KEYBINDING_CONFLICT_WARNING,
  KEYBINDINGS_TAB,
  SETTINGS,
  SETTINGS_NAV,
  openSettingsTab,
} from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const SEARCH_COMMANDS = /^(搜索命令名|Search commands|명령어)/;

test('register e2e.X (mod+shift+t) → 编辑 settings.toggle → 按 t → 警告', async ({
  window,
}) => {
  await waitForTestHooks(window);

  // 注册一个用 mod+shift+t 的命令
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.registerCommand('e2e.conflict-target', 'Conflict Target', 'mod+shift+t');
  });

  // 打开 Settings → 快捷键 tab → 第一个编辑按钮
  await window.getByRole('button', { name: SETTINGS }).click();
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: KEYBINDINGS_TAB })
    .click();
  await expect(window.locator('main li').first()).toBeVisible({
    timeout: 10_000,
  });
  // 找 settings.toggle 行 → 其编辑按钮
  const settingsRow = window.locator('main li').filter({ hasText: 'settings.toggle' });
  await expect(settingsRow.first()).toBeVisible({ timeout: 5_000 });
  await settingsRow.first().locator(EDIT_HOTKEY_SELECTOR).click();
  await expect(window.getByText(KEYBINDING_CAPTURE_MODAL).first()).toBeVisible();

  // 按 mod+shift+t(capture 阶段需 dispatchEvent 才能稳)
  await window.evaluate(() => {
    const isMac = navigator.platform.toLowerCase().includes('mac');
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 't',
        ctrlKey: !isMac,
        metaKey: isMac,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

  // 等 capture 状态更新
  await window.waitForTimeout(300);

  // 检查 dialog 内 captured combo
  const dialog = window.locator('.wm-modal-content').last();

  // 冲突警告 - dialog 内
  await expect(dialog).toContainText(KEYBINDING_CONFLICT_WARNING, {
    timeout: 5_000,
  });
  // 警告只静态显示(不带 live 属性),经模态内的常驻播报区 assertive 播报(VSCode printExisting → aria.alert)
  await expect(dialog.locator('[data-keybinding-conflict-warning]')).not.toHaveAttribute('role', /.*/);
  await expect(dialog.locator('[data-live-announcer] [aria-live="assertive"]')).toContainText(KEYBINDING_CONFLICT_WARNING);
});

// 冲突项是按钮:点击关弹窗,列表按该快捷键过滤(VSCode「显示相同的键绑定」)。
test('录键冲突项点击 → 关弹窗并按该快捷键过滤列表', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => {
    globalThis.__continuoTest!.registerCommand('e2e.same-key', 'Same Key Target', 'mod+shift+u');
  });
  await window.getByRole('button', { name: SETTINGS }).click();
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: KEYBINDINGS_TAB })
    .click();
  const settingsRow = window.locator('main li').filter({ hasText: 'settings.toggle' });
  await expect(settingsRow.first()).toBeVisible({ timeout: 10_000 });
  await settingsRow.first().locator(EDIT_HOTKEY_SELECTOR).click();
  await expect(window.getByText(KEYBINDING_CAPTURE_MODAL).first()).toBeVisible();

  await window.evaluate(() => {
    const isMac = navigator.platform.toLowerCase().includes('mac');
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'u',
        ctrlKey: !isMac,
        metaKey: isMac,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const dialog = window.locator('.wm-modal-content').last();
  await expect(dialog).toContainText(KEYBINDING_CONFLICT_WARNING, { timeout: 5_000 });

  await dialog.getByRole('button', { name: /Same Key Target/ }).click();
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  await expect(window.locator('main li').filter({ hasText: 'Same Key Target' })).toBeVisible();
  await expect(window.locator('main li').filter({ hasText: 'settings.toggle' })).toHaveCount(0);
});

// 与右键「显示相同的快捷键」同样写引号精确查询:⌘S 冲突项只列 ⌘S,不混入 ⇧⌘S「另存为」。
test('录到 ⌘S 点冲突项「保存」→ 查询加引号,只列 ⌘S 的绑定', async ({ window }) => {
  const isMac = process.platform === 'darwin';
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = window.locator('[data-keybinding-row="settings.toggle"]');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator(EDIT_HOTKEY_SELECTOR).click();
  const dialog = window.locator('.wm-modal-content').last();
  await expect(dialog.getByTestId('keybinding-capture-area')).toBeFocused();
  await window.keyboard.press(isMac ? 'Meta+KeyS' : 'Control+KeyS');
  await dialog.locator('[data-keybinding-conflicts] button').filter({ hasText: 'workbench.action.files.save' }).click();
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  await expect(window.getByRole('textbox', { name: SEARCH_COMMANDS })).toHaveValue(isMac ? '"cmd+s"' : '"ctrl+s"');
  await expect(window.locator('[data-keybinding-row="workbench.action.files.save"]')).toBeVisible();
  await expect(window.locator('[data-keybinding-row="workbench.action.files.saveAs"]')).toHaveCount(0);
});

// 无条件的命令录到有条件默认绑定的键(⌘F 归编辑器里的「查找」):同 VSCode 列为冲突(此前不提示,保存后「查找」静默失效)。
test('给切换状态栏录 ⌘F → 警告列出「查找」;保存后列表里「查找」标冲突', async ({ window }) => {
  const isMac = process.platform === 'darwin';
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.fill('workbench.action.toggleStatusbarVisibility');
  const row = window.locator('[data-keybinding-row="workbench.action.toggleStatusbarVisibility"]');
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.locator(EDIT_HOTKEY_SELECTOR).click();
  const dialog = window.locator('.wm-modal-content').last();
  await expect(dialog.getByTestId('keybinding-capture-area')).toBeFocused();
  await window.keyboard.press(isMac ? 'Meta+KeyF' : 'Control+KeyF');
  await expect(dialog).toContainText(KEYBINDING_CONFLICT_WARNING, { timeout: 5_000 });
  await expect(dialog.locator('[data-keybinding-conflicts] button').filter({ hasText: 'actions.find' })).toBeVisible();
  await dialog.getByRole('button', { name: /^(保存|Save|저장)$/ }).click();
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  await search.fill('actions.find');
  await expect(window.locator('[data-keybinding-row="actions.find"]').getByTestId('keybinding-conflict')).toBeVisible();
});
