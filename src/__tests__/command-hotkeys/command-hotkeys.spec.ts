// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { matchesHotkey as matchesHotkeyRaw } from '../../plugins/command-palette/useCommandHotkeys';
import { canonicalHotkey, type Platform } from '../../plugins/command-palette/format-hotkey';
import { isValidHotkeyShape } from '../../plugins/registries/CommandRegistry';

// R15:matchesHotkey 现在平台感知。这些用例多用 metaKey 测 mod = mac 行为,默认传 'mac';
// 「其它平台 mod=ctrl」的用例显式传 'other'。
function matchesHotkey(
  combo: string,
  e: KeyboardEvent,
  platform: Platform = 'mac',
): boolean {
  return matchesHotkeyRaw(combo, e, platform);
}

function ev(opts: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: opts.key,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
  });
}

describe('matchesHotkey', () => {
  it('未知修饰符(hyper+x)→ 不可匹配,不降级成裸 x', () => {
    expect(matchesHotkey('hyper+x', ev({ key: 'x' }))).toBe(false);
    expect(matchesHotkey('mod+hyper+x', ev({ key: 'x', metaKey: true }))).toBe(false);
  });

  it('mod+shift+h 匹配 metaKey + shift + h', () => {
    expect(
      matchesHotkey('mod+shift+h', ev({ key: 'h', metaKey: true, shiftKey: true })),
    ).toBe(true);
  });

  it('mod 匹配 ctrlKey(其它平台)', () => {
    expect(
      matchesHotkey('mod+s', ev({ key: 's', ctrlKey: true }), 'other'),
    ).toBe(true);
  });

  it('cmd 别名同 mod', () => {
    expect(matchesHotkey('cmd+s', ev({ key: 's', metaKey: true }))).toBe(true);
  });

  // 设置 › 快捷键「复制」在 Linux 写 meta+、Windows 写 win+(VSCode UserSettingsLabelProvider);VSCode 读 keybindings.json 时
  // meta / win / cmd 都是 Meta 键。此前这两种写法被当成未知修饰符,整条丢弃、退回默认键
  it('meta / win 是 cmd 的别名(各平台都是 Meta 键);形态校验也认', () => {
    for (const p of ['mac', 'other'] as const) {
      expect(matchesHotkey('meta+k', ev({ key: 'k', metaKey: true }), p)).toBe(true);
      expect(matchesHotkey('Win+k', ev({ key: 'k', metaKey: true }), p)).toBe(true);
      expect(matchesHotkey('meta+k', ev({ key: 'k', ctrlKey: true }), p)).toBe(false);
      expect(canonicalHotkey('win+shift+k', p)).toBe(canonicalHotkey('cmd+shift+k', p));
    }
    expect(isValidHotkeyShape('meta+k')).toBe(true);
    expect(isValidHotkeyShape('win+shift+k')).toBe(true);
  });

  it('shift 缺一边不匹配', () => {
    expect(
      matchesHotkey('mod+shift+h', ev({ key: 'h', metaKey: true })),
    ).toBe(false);
  });

  it('alt 多按一个不匹配', () => {
    expect(
      matchesHotkey(
        'mod+s',
        ev({ key: 's', metaKey: true, altKey: true }),
      ),
    ).toBe(false);
  });

  it('key 大小写不敏感', () => {
    expect(matchesHotkey('mod+H', ev({ key: 'h', metaKey: true }))).toBe(true);
    expect(matchesHotkey('mod+h', ev({ key: 'H', metaKey: true }))).toBe(true);
  });

  it('错 key 不匹配', () => {
    expect(matchesHotkey('mod+s', ev({ key: 'a', metaKey: true }))).toBe(false);
  });

  it('裸键无 mod 也能匹配', () => {
    expect(matchesHotkey('escape', ev({ key: 'Escape' }))).toBe(true);
  });

  it('裸键 + 多按 mod → 不匹配', () => {
    expect(matchesHotkey('escape', ev({ key: 'Escape', metaKey: true }))).toBe(
      false,
    );
  });

  it('mod+, 匹配 metaKey + 逗号(打开 Settings 用)', () => {
    expect(matchesHotkey('mod+,', ev({ key: ',', metaKey: true }))).toBe(true);
  });

  it('mod+, 不匹配带 shift(避免与 < 撞键)', () => {
    expect(
      matchesHotkey('mod+,', ev({ key: ',', metaKey: true, shiftKey: true })),
    ).toBe(false);
  });
});
