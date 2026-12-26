// @vitest-environment jsdom
// BDD: keybindings-tab-content / 录键弹窗开着时目标命令以同 id 原地重注册(CommandRegistry 同 id 替换,弹窗按 id 判定命令仍在而保持打开)、默认键变了:
// 保存所录按键须按当前注册的命令判断写不写覆盖。此前一直用打开弹窗时捕获的旧命令对象:录下旧默认键被判为「与当前生效键相同」
// 不写,实际生效的仍是新默认键(边界审计第 221 轮)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { KeybindingsTabContent } from '@/plugins/settings/KeybindingsTabContent';
import { coApp } from '@/plugins/co-app';
import { CommandRegistry } from '@/plugins/registries/CommandRegistry';
import { getEffectiveHotkey, useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';

beforeEach(() => {
  (coApp as { commands: CommandRegistry }).commands = new CommandRegistry();
  useKeybindingsStore.setState({ overrides: {} });
});
afterEach(() => cleanup());

function pressModJ(): void {
  const mac = detectPlatform() === 'mac';
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'j', code: 'KeyJ', metaKey: mac, ctrlKey: !mac });
}

describe('录键弹窗:命令在弹窗打开期间重注册', () => {
  it('默认键由 mod+j 改为 mod+k 后录 mod+j 保存 → 生效键为 mod+j', () => {
    coApp.commands.register({ id: 'demo.cmd', title: 'Demo', hotkey: 'mod+j', fn: () => {} });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="demo.cmd"]')!);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();

    act(() => {
      coApp.commands.register({ id: 'demo.cmd', title: 'Demo', hotkey: 'mod+k', fn: () => {} });
    });
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();

    act(() => pressModJ());
    act(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter', code: 'Enter' });
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(getEffectiveHotkey(coApp.commands.get('demo.cmd')!)).toBe('mod+j');
  });
});
