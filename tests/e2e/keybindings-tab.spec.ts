// 快捷键 Settings tab:列表 + 编辑 modal.
import { test, expect } from './fixtures/electron-app';
import { KEYBINDINGS_TAB, RESET_DEFAULT_TEXT, SEARCH_SETTINGS, openSettingsTab } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';
import { COMMAND_LIST, COMMAND_SEARCH } from './helpers/palette';
import { dispatchModKey } from './helpers/hotkeys';
import { USER_KEYBINDINGS_FILE, readUserSettingsFile } from './helpers/user-settings-file';

const KEYBINDINGS_TOTAL =
  /(共\s*\d+\s*个命令[,，]\d+\s*个已绑定|\d+\s*commands, \d+ bound|명령어\s*\d+개, \d+개 바인딩됨)/;
const EDIT_HOTKEY = /编辑.*快捷键|Edit hotkey|단축키 편집/;
const RESET_DEFAULT_ARIA =
  'button[aria-label*="恢复默认"], button[aria-label*="default"], button[aria-label*="기본값"]';
const SEARCH_COMMANDS = /^(搜索命令名|Search commands|명령어)/;
const NO_MATCHING_COMMAND = /^(无匹配命令|No matching command|일치하는 명령어 없음)$/;

test('快捷键 tab 列出全部命令 + 计数', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);

  // 「共 N 个命令，M 个已绑定」
  await expect(window.getByText(KEYBINDINGS_TOTAL)).toBeVisible({
    timeout: 10_000,
  });

  // 至少有一个命令行(li)
  await expect(window.locator('main li').first()).toBeVisible();
});

test('每条命令行有「编辑快捷键」按钮 + 「恢复默认」占位', async ({
  window,
}) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  // 等列表渲染
  await expect(window.locator('main li').first()).toBeVisible({
    timeout: 10_000,
  });

  // 至少有一个 编辑快捷键 按钮
  const editBtns = window.getByRole('button', { name: EDIT_HOTKEY });
  expect(await editBtns.count()).toBeGreaterThan(0);
  // 也至少有一个 恢复默认 按钮(invisible 但 DOM 存在)
  const resetBtns = window.locator(RESET_DEFAULT_ARIA);
  expect(await resetBtns.count()).toBeGreaterThan(0);
});

test('搜索过滤命令(只显匹配项)', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  await expect(window.locator('main li').first()).toBeVisible({
    timeout: 10_000,
  });

  const initial = await window.locator('main li').count();

  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.fill('zzz_no_match_xx');
  await expect(window.getByText(NO_MATCHING_COMMAND)).toBeVisible();
  // a11y:可见空态不是 live region;经常驻播报区 assertive 播报(VSCode keybindingsEditor alert)。
  await expect(window.getByText(NO_MATCHING_COMMAND)).not.toHaveAttribute('role', /./);
  await expect(
    window.locator('[data-live-announcer] [aria-live="assertive"] > div').filter({ hasText: NO_MATCHING_COMMAND }),
  ).toHaveCount(1);

  await search.fill('');
  await expect(window.locator('main li')).toHaveCount(initial);
});

// 第 271 轮 B3:VSCode KeybindingsEditor.focus() 聚焦它自己的搜索框;此前回到设置面板落到顶部「搜索设置」框,键入跳出快捷键页。
test('快捷键搜索框获焦 → F6 → ⇧F6 回到快捷键搜索框,键入只过滤命令、不离开快捷键页', async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openSettingsTab(window, KEYBINDINGS_TAB);
  await expect(window.locator('main li').first()).toBeVisible({ timeout: 10_000 });
  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.click();
  await expect(search).toBeActiveElement();
  await window.keyboard.press('F6');
  await expect(search).not.toBeActiveElement();
  await window.keyboard.press('Shift+F6');
  await expect(search).toBeActiveElement();
  await window.keyboard.type('zzq');
  await expect(search).toHaveValue('zzq');
  await expect(window.getByText(NO_MATCHING_COMMAND)).toBeVisible();
  await expect(window.getByRole('textbox', { name: SEARCH_SETTINGS })).toHaveValue('');
});

// VSCode splitKeybindingWords:空格与 `+` 同为段分隔(BDD: src/__tests__/keybindings-tab-content/)。
test('空格分隔的按键搜索(cmd b / ctrl b)与 cmd+b 同样按快捷键过滤', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const explorerRow = window.locator('[data-keybinding-row="explorer.toggleSidebar"]');
  await expect(explorerRow).toBeVisible({ timeout: 10_000 });
  const search = window.getByRole('textbox', { name: SEARCH_COMMANDS });
  await search.fill(process.platform === 'darwin' ? 'cmd b' : 'ctrl b');
  await expect(explorerRow).toBeVisible();
  await expect(window.locator('[data-keybinding-row="settings.toggle"]')).toHaveCount(0);
});

// VSCode updateKeybinding:录到的组合与当前生效键相同不写(不标「已修改」、不写 user-keybindings.json)。
test('录入与当前生效键相同的组合并保存 → 不写覆盖,重置按钮仍不可用', async ({ window, userDataDir }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = window.locator('[data-keybinding-row="settings.toggle"]');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('[data-keybinding-edit]').click();
  const area = window.getByTestId('keybinding-capture-area');
  await expect(area).toBeFocused();
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma');
  await window.keyboard.press('Enter');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect(settingsRow.locator(RESET_DEFAULT_ARIA)).toBeDisabled();
  await window.waitForTimeout(500);
  expect(readUserSettingsFile(userDataDir, USER_KEYBINDINGS_FILE)?.['settings.toggle']).toBeUndefined();
});

// VSCode DefineKeybindingWidget:录键框里没录到键时 Enter 关闭且不做修改。
test('录键弹窗未录到键时按 Enter → 关闭,不写覆盖', async ({ window, userDataDir }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = window.locator('[data-keybinding-row="settings.toggle"]');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('[data-keybinding-edit]').click();
  await expect(window.getByTestId('keybinding-capture-area')).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await window.waitForTimeout(500);
  expect(readUserSettingsFile(userDataDir, USER_KEYBINDINGS_FILE)?.['settings.toggle']).toBeUndefined();
});

// 弹窗「恢复默认」= 删除用户覆盖(同行内重置):按有无覆盖启用,不看有无默认键。
test('录键弹窗「恢复默认」:有默认键无覆盖 → 不可用;无默认键有用户绑定 → 可用并删除绑定', async ({
  window,
  userDataDir,
}) => {
  await waitForTestHooks(window);
  await window.evaluate(() => {
    globalThis.__continuoTest!.registerCommand('e2e.no-default', 'E2E No Default Cmd');
  });
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const dialog = window.getByRole('dialog');
  const resetInDialog = dialog.getByRole('button', { name: RESET_DEFAULT_TEXT });

  const settingsRow = window.locator('[data-keybinding-row="settings.toggle"]');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('[data-keybinding-edit]').click();
  await expect(resetInDialog).toBeDisabled();
  await window.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await window.getByRole('textbox', { name: SEARCH_COMMANDS }).fill('E2E No Default Cmd');
  const row = window.locator('[data-keybinding-row="e2e.no-default"]');
  await expect(row).toBeVisible();
  await row.locator('[data-keybinding-edit]').click();
  await expect(resetInDialog).toBeDisabled();
  await window.keyboard.press('Alt+Shift+F9');
  await window.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => readUserSettingsFile(userDataDir, USER_KEYBINDINGS_FILE)?.['e2e.no-default'])
    .toBe('shift+alt+f9');

  await row.locator('[data-keybinding-edit]').click();
  await expect(resetInDialog).toBeEnabled();
  await resetInDialog.click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => readUserSettingsFile(userDataDir, USER_KEYBINDINGS_FILE)?.['e2e.no-default'])
    .toBeUndefined();
});

// AZERTY 数字行(e.key 为 & é …,e.code 为 Digit1 …)按物理数字录制(VSCode macLinuxKeyboardMapper 剩余数字)。
test('AZERTY 布局 ⌃&(物理 1)录成 ctrl+1(Win/Linux Ctrl+& 录成 mod+1)', async ({ window, userDataDir }) => {
  const isMac = process.platform === 'darwin';
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const settingsRow = window.locator('[data-keybinding-row="settings.toggle"]');
  await expect(settingsRow).toBeVisible({ timeout: 10_000 });
  await settingsRow.locator('[data-keybinding-edit]').click();
  await expect(window.getByTestId('keybinding-capture-area')).toBeFocused();
  const cdp = await window.context().newCDPSession(window);
  for (const type of ['rawKeyDown', 'keyUp'] as const) {
    await cdp.send('Input.dispatchKeyEvent', { type, key: '&', code: 'Digit1', modifiers: 2, windowsVirtualKeyCode: 49 });
  }
  await cdp.detach();
  // 与其它命令的数字键冲突 → 显式点「保存」
  await window.getByRole('dialog').getByRole('button', { name: /^(保存|Save|저장)$/ }).click();
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => readUserSettingsFile(userDataDir, USER_KEYBINDINGS_FILE)?.['settings.toggle'])
    .toBe(isMac ? 'ctrl+1' : 'mod+1');
});

// 保留键归属命令(src/__tests__/reserved-command-hotkeys):转到文件… 显示 ⌘P(Ctrl+P),标「保留键，不可更改」,编辑按钮禁用。
// 查询要足够具体:ko / zh 下「file」只经英文别名命中,命中的「File: …」命令一多(faec83fa 起),转到文件… 落在虚拟列表可见行之外
const GO_TO_FILE_QUERY = 'go to file';

test('转到文件… 行显示 ⌘P + 保留键不可更改,编辑按钮禁用;命令面板显示 ⌘P', async ({ window }) => {
  await openSettingsTab(window, KEYBINDINGS_TAB);
  const edit = window.locator('[data-keybinding-edit="workbench.action.quickOpen"]');
  await expect(edit).toBeDisabled({ timeout: 10_000 });
  const row = window.locator('main li').filter({ has: edit });
  const keys = process.platform === 'darwin' ? '⌘P' : 'CtrlP';
  await expect(row.getByTestId('keybinding-keys')).toHaveText(keys);
  await expect(row).toContainText(/保留键，不可更改|Reserved — cannot be changed|예약된 키, 변경할 수 없음/);
  await expect(row).not.toContainText(/未绑定|Unbound|바인딩 없음/);

  await dispatchModKey(window, 'p', { shift: true });
  const input = window.getByRole('combobox', { name: COMMAND_SEARCH });
  await expect(input).toBeVisible();
  await input.fill(GO_TO_FILE_QUERY);
  const option = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /转到文件|Go to File|파일로 이동/ });
  await expect(option.first()).toBeVisible();
  await expect(option.first().locator('kbd.wm-keycap')).toHaveText(process.platform === 'darwin' ? ['⌘', 'P'] : ['Ctrl', 'P']);
});
