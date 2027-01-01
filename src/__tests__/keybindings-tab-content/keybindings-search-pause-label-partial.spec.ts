// @vitest-environment jsdom
// BDD: keybindings-tab-content / 照列表键帽文本逐字键入 Pause 键绑定(⇧⌘PauseBreak / Ctrl+Shift+PauseBreak):键入到 `⇧⌘Pause` 时列表命中该命令,
// 继续键入 `⇧⌘PauseB` … `⇧⌘PauseBrea` 时应仍然命中(多字符主键没写完按连续子串比,同 `cmd+ent` 命中 ⌘Enter),写 `⇧⌘Break` 也应命中。
// 现状:没写完的显示名只与键名 pause 比连续子串,`pauseb` / `break` 都不是 `pause` 的子串 → 列表中途清空,写全 PauseBreak 才又出现。
// VSCode 依据:KeybindingItemMatches.matchesKeyCode 拿查询词与按键的 ariaLabel(Pause 为 PauseBreak)做 matchesContiguousSubString。
// (边界审计第 266 轮)(边界审计第 266 轮)
import { describe, expect, it } from 'vitest';
import {
  buildKeybindingDisplayCommands,
  selectVisibleKeybindingCommands,
} from '@/plugins/settings/KeybindingsTabContent';
import type { Platform } from '@/plugins/command-palette/format-hotkey';
import type { CommandSpec } from '@/plugins/registries/CommandRegistry';

const COMMANDS: readonly CommandSpec[] = [
  { id: 'demo.pause', title: 'Demo Pause', hotkey: 'mod+shift+pause', fn: () => {} },
  { id: 'demo.other', title: 'Demo Other', hotkey: 'mod+shift+p', fn: () => {} },
];

function visibleIds(query: string, platform: Platform): string[] {
  const display = buildKeybindingDisplayCommands(COMMANDS, (_key, fallback) => fallback, {}, platform);
  return selectVisibleKeybindingCommands(display, query, platform).map((d) => d.cmd.id);
}

describe('快捷键搜索:Pause 键显示名 PauseBreak 没写完', () => {
  it.each(['⇧⌘PauseB', '⇧⌘PauseBrea', 'shift+cmd+pauseb', '⇧⌘Break'])('mac:%s 命中该命令', (query) => {
    expect(visibleIds(query, 'mac')).toEqual(['demo.pause']);
  });

  it.each(['Ctrl+Shift+PauseB', 'ctrl+shift+pausebrea', 'ctrl+shift+break'])('other:%s 命中该命令', (query) => {
    expect(visibleIds(query, 'other')).toEqual(['demo.pause']);
  });
});
