// @vitest-environment jsdom
// BDD: keybindings-tab-content / 按列表显示的键帽文本搜索 Pause 键绑定:Pause 键的显示名是 PauseBreak(⇧⌘PauseBreak / Ctrl+PauseBreak),
// 在搜索框里照着键帽写(⇧⌘PauseBreak、ctrl+pausebreak)或粘贴右键「复制」得到的 keybindings.json 写法(shift+cmd+pausebreak)须列出该命令。
// 此前按快捷键解析查询时主键 `pausebreak` 不归一到录制 / 匹配用的 `pause`,带修饰键的写法一律无结果(只认 e.key 名 pause)。
// VSCode KeybindingItemMatches.matchesKeyCode 按键的 ariaLabel(Pause 为 PauseBreak)比对,上述写法均命中。(边界审计第 265 轮)
import { describe, expect, it } from 'vitest';
import {
  buildKeybindingDisplayCommands,
  selectVisibleKeybindingCommands,
} from '@/plugins/settings/KeybindingsTabContent';
import { formatHotkey, hotkeyUserSettingsLabel, type Platform } from '@/plugins/command-palette/format-hotkey';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';

const COMMANDS: readonly CommandSpec[] = [
  { id: 'demo.pause', title: 'Demo Pause', hotkey: 'mod+shift+pause', fn: () => {} },
  { id: 'demo.other', title: 'Demo Other', hotkey: 'mod+shift+p', fn: () => {} },
];

function visibleIds(query: string, platform: Platform): string[] {
  const display = buildKeybindingDisplayCommands(COMMANDS, (_key, fallback) => fallback, {}, platform);
  return selectVisibleKeybindingCommands(display, query, platform).map((d) => d.cmd.id);
}

describe('快捷键搜索:Pause 键按显示名 PauseBreak 搜索', () => {
  it.each<Platform>(['mac', 'other'])('%s:照列表键帽文本搜索命中该命令', (platform) => {
    const shown = formatHotkey('mod+shift+pause', platform);
    expect(shown.endsWith('PauseBreak')).toBe(true);
    expect(visibleIds(shown, platform)).toEqual(['demo.pause']);
  });

  it.each<Platform>(['mac', 'other'])('%s:右键「复制」的 keybindings.json 写法搜索命中该命令', (platform) => {
    const copied = hotkeyUserSettingsLabel('mod+shift+pause', platform, false);
    expect(copied.endsWith('pausebreak')).toBe(true);
    expect(visibleIds(copied, platform)).toEqual(['demo.pause']);
  });
});
