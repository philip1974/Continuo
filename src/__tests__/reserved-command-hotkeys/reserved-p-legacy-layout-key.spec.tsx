// @vitest-environment jsdom
// BDD: reserved-command-hotkeys / 非拉丁布局按物理 P 键(俄语 Ctrl+з)= 保留键 Ctrl+P:Quick Open 打开,旧版按 e.key 录下的
// 用户覆盖 ctrl+з(同一物理键)不再同时执行命令。期望一键一个动作(VSCode 单表裁决,一个按键事件最多执行一个命令);保留键上的
// 绑定视为未绑定(同 mod+p 的 override)。HEAD:Quick Open 打开且命令也执行。jsdom detectPlatform() = 'other' → mod = Ctrl。(边界审计第 286 轮)
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCommandHotkeys } from '../../plugins/command-palette/useCommandHotkeys';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';
import { useKeybindingsStore } from '../../plugins/keybindings/keybindings-store';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { useQuickOpenHotkey } from '../../plugins/quick-open/useQuickOpenHotkey';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

function QuickOpenHost() {
  useQuickOpenHotkey();
  return null;
}

beforeEach(() => {
  useKeybindingsStore.setState({ overrides: { 'test.legacy': 'ctrl+з' } });
});
afterEach(() => {
  cleanup();
  act(() => useQuickOpenStore.getState().close());
  useKeybindingsStore.setState({ overrides: {} });
});

describe('俄语布局 Ctrl+з(物理 P 键)只做一个动作', () => {
  it('打开 Quick Open,旧写法覆盖 ctrl+з 的命令不执行', async () => {
    const reg = new CommandRegistry();
    const fn = vi.fn();
    reg.register({ id: 'test.legacy', title: 'Legacy', fn });
    renderHook(() => useCommandHotkeys(reg));
    render(<QuickOpenHost />);
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'з', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
    expect(fn).not.toHaveBeenCalled();
  });
});
