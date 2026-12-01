// CommandPalette 列表项含本地化 category prefix:'Preferences: Open Settings'(首选项: 打开设置).
import { test, expect } from './fixtures/electron-app';
import { SETTINGS } from './helpers/settings';
import {
  COMMAND_SEARCH,
  COMMAND_LIST,
  COMMAND_NO_MATCH,
  commandPaletteInput,
  openCommandPalette,
  settingsCommandOption,
} from './helpers/palette';

const SETTINGS_CATEGORY = /(首选项|Preferences|기본 설정)/;
const SETTINGS_TITLE = /(打开设置|Open Settings|설정 열기)/;

test('settings.toggle 命令显本地化 category 前缀 + title', async ({ window }) => {
  // 等就绪
  await expect(window.getByRole('button', { name: SETTINGS })).toBeVisible({
    timeout: 10_000,
  });

  await window.evaluate(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'p',
        // 平台主修饰键:mac = Cmd,其它 = Ctrl(mac 上面板热键只认 Cmd)
        ctrlKey: !navigator.platform.toLowerCase().includes('mac'),
        metaKey: navigator.platform.toLowerCase().includes('mac'),
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const input = window.getByRole('combobox', { name: COMMAND_SEARCH });
  await expect(input).toBeVisible();
  // 按英文原名筛出该项(空查询的列表只渲染可见范围附近的行,不依赖它在完整列表里的位置)
  await input.fill('Open Settings');

  const settingsOption = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: SETTINGS_TITLE });
  await expect(settingsOption).toBeVisible();
  await expect(settingsOption).toContainText(SETTINGS_CATEGORY);
  await expect(settingsOption).toContainText(SETTINGS_TITLE);
});

// VSCode:过滤对显示的 label「分类: 标题」做 —— 照显示(含冒号)输入也能搜到(非英文界面经英文原名别名)。
test('照显示的「分类: 标题」输入(含冒号)能搜到命令', async ({ window }) => {
  await openCommandPalette(window);
  const input = commandPaletteInput(window);
  for (const q of ['Preferences: Open Settings', 'Preferences:', 'View: Toggle Terminal']) {
    await input.fill(q);
    await expect(window.getByText(COMMAND_NO_MATCH), q).toHaveCount(0);
    await expect(window.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').first(), q).toBeVisible();
  }
  await input.fill('Preferences: Open Settings');
  await expect(settingsCommandOption(window)).toBeVisible();
});
