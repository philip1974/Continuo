// reset 一个 override → 主进程设置文件(user-settings.json)中 key 删除.
import { test, expect } from './fixtures/electron-app';
import { readUserSettingsFile } from './helpers/user-settings-file';
import {
  clickFirstVisibleResetDefault,
  EDITOR_TAB,
  SETTINGS,
  SETTINGS_NAV,
  openSettings,
  settingNumberInput,
  settingsSearch,
} from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

test('改 fontSize=20 → reset → values 不含 editor.fontSize', async ({
  window,
  userDataDir,
}) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  await window
    .getByRole('navigation', { name: SETTINGS_NAV })
    .getByRole('button', { name: EDITOR_TAB })
    .click();

  const fontInput = settingNumberInput(window, 'editor.fontSize');
  await fontInput.fill('20');
  await expect.poll(() => readUserSettingsFile(userDataDir)?.['editor.fontSize']).toBe(20);

  // reset
  await clickFirstVisibleResetDefault(window);

  // editor.fontSize key 删除(文件仍在)
  await expect.poll(() => readUserSettingsFile(userDataDir)).not.toBeNull();
  await expect.poll(() => Object.hasOwn(readUserSettingsFile(userDataDir) ?? { 'editor.fontSize': 0 }, 'editor.fontSize')).toBe(false);
  expect(await window.evaluate(() => globalThis.__continuoTest?.getSettingValue('editor.fontSize'))).toBeUndefined();
});

// 第 337 轮:内置命令往返切回默认值 → 删掉覆盖(VSCode configurationService.updateValue:等于默认值写 undefined),
// user-settings.json 不留等于默认值的键,设置页 `@modified` 为空。BDD: src/__tests__/setting-item-row/ · settings-values/
test('命令往返切回默认 → 文件中无这些键,@modified 为空', async ({ window, userDataDir }) => {
  await waitForTestHooks(window);
  const ROUND_TRIPS = [
    ['workbench.action.zoomIn', 'workbench.action.zoomOut', 'window.zoomLevel'],
    ['workbench.action.terminal.fontZoomIn', 'workbench.action.terminal.fontZoomOut', 'terminal.integrated.fontSize'],
    ['workbench.action.toggleAutoSave', 'workbench.action.toggleAutoSave', 'files.autoSave'],
    ['editor.action.toggleWordWrap', 'editor.action.toggleWordWrap', 'editor.wordWrap'],
    ['workbench.action.toggleLightDarkThemes', 'workbench.action.toggleLightDarkThemes', 'general.theme'],
  ] as const;
  for (const [there, back, key] of ROUND_TRIPS) {
    expect(await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), there)).toBe(true);
    await expect.poll(() => Object.hasOwn(readUserSettingsFile(userDataDir) ?? {}, key)).toBe(true);
    expect(await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), back)).toBe(true);
    await expect.poll(() => Object.hasOwn(readUserSettingsFile(userDataDir) ?? { [key]: 0 }, key)).toBe(false);
  }
  await openSettings(window);
  await settingsSearch(window).fill('@modified');
  await expect(window.locator('[data-setting-row]')).toHaveCount(0);
});
