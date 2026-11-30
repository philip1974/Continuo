// 「通用」tab 的设置项集合:core.general(GeneralTabPlugin 注册的各项)+ core.language-setting(语言)+ 欢迎页插件的 workbench.startupEditor。
// 按设置 id 集合比较(每行 SettingItemRow / TrustedDomainsSettingRow 的 data-setting-row),与页内顺序无关;
// 不数行数 —— 通用页增删设置项时数量断言会过时而不说明差在哪。另断言别页的设置不出现在本页。
import { test, expect } from './fixtures/electron-app';
import {
  LANGUAGE_SETTING,
  SETTINGS,
  SETTINGS_NAV,
  THEME_SETTING,
} from './helpers/settings';

const GENERAL_SETTING_IDS = [
  'general.theme',
  'general.language',
  'window.restoreWindows',
  'extensions.autoCheckUpdates',
  'window.zoomLevel',
  'editor.accessibilitySupport',
  'workbench.trustedDomains',
  'workbench.statusBar.visible',
  'workbench.activityBar.location',
  // 270fcd16 欢迎页:启动时显示的编辑器(WelcomePlugin 注册,category general)
  'workbench.startupEditor',
  'screencastMode.fontSize',
  'screencastMode.verticalOffset',
  'screencastMode.keyboardOverlayTimeout',
];

// 其它分类页(编辑器 / 终端 / 资源管理器)的设置,不应出现在通用页
const OTHER_TAB_SETTING_IDS = [
  'editor.fontSize',
  'editor.lineNumbers',
  'terminal.integrated.fontSize',
  'explorer.showHiddenFiles',
];

test('通用 tab 显示通用类设置项(按 id 集合比较),不含别页的设置', async ({ window }) => {
  await window.getByRole('button', { name: SETTINGS }).click();
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({
    timeout: 10_000,
  });
  // 默认 active 即「通用」

  const rows = window.locator('main [data-setting-row]');
  const ids = () => rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-setting-row') ?? '').sort());
  await expect.poll(ids, { timeout: 10_000 }).toEqual([...GENERAL_SETTING_IDS].sort());
  const shown = await ids();
  for (const id of OTHER_TAB_SETTING_IDS) expect(shown).not.toContain(id);
  // 标题
  await expect(window.getByText(THEME_SETTING)).toBeVisible();
  await expect(window.getByText(LANGUAGE_SETTING)).toBeVisible();
});
