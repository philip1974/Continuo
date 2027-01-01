// @vitest-environment jsdom
// BDD: terminal-vscode-parity / 10 行内编辑键 ⌘← / ⌘→ / ⌘⌫ / ⌥← / ⌥→ / ⌥⌫ / ⌥⌦ 等(VSCode registerSendSequenceKeybinding 默认绑定)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const h = vi.hoisted(() => ({
  keyHandler: undefined as ((e: KeyboardEvent) => boolean) | undefined,
  input: vi.fn(),
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>, options: Record<string, unknown>) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options,
      loadAddon: vi.fn(),
      open: vi.fn(),
      attachCustomKeyEventHandler: vi.fn((cb: (e: KeyboardEvent) => boolean) => {
        h.keyHandler = cb;
      }),
      input: h.input,
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      focus: vi.fn(),
      dispose: vi.fn(),
    });
  }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn(function () { return { fit: vi.fn() }; }) }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: vi.fn(function () { return { dispose: vi.fn() }; }) }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: vi.fn(function () { return { onContextLoss: vi.fn(), dispose: vi.fn() }; }) }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    terminal: {
      resize: vi.fn().mockResolvedValue({ ok: true }),
      updateCwd: vi.fn().mockResolvedValue({ ok: true }),
      onData: vi.fn(() => vi.fn()),
      readHistory: vi.fn().mockResolvedValue({ ok: true, data: { data: '' } }),
      write: vi.fn().mockResolvedValue({ ok: true }),
    },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_k: string, fb: T) => fb }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { isTerminalUserBoundKey, terminalSendSequenceForKey } from '@/panels/Terminal/terminal-hotkeys';
import { useTerminal } from '@/panels/Terminal/useTerminal';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { coApp } from '@/plugins/co-app';

const key = (init: KeyboardEventInit, type = 'keydown') =>
  new KeyboardEvent(type, { cancelable: true, bubbles: true, ...init });

describe('按键 → 控制序列(仅 mac)', () => {
  it('⌘← = ^A 行首,⌘→ = ^E 行尾,⌘⌫ = ^U 删到行首', () => {
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true }), 'mac')).toBe('\x01');
    expect(terminalSendSequenceForKey(key({ key: 'ArrowRight', metaKey: true }), 'mac')).toBe('\x05');
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', metaKey: true }), 'mac')).toBe('\x15');
  });
  it('⌥← = ESC b、⌥→ = ESC f(按单词移动;xterm 6 默认发 ESC[1;3D,shell 不认)', () => {
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', altKey: true }), 'mac')).toBe('\x1bb');
    expect(terminalSendSequenceForKey(key({ key: 'ArrowRight', altKey: true }), 'mac')).toBe('\x1bf');
  });
  it('其它平台 / 多余修饰键 / 非 keydown / 输入法组合中 / 其它键 → null(交给 xterm)', () => {
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true }), 'other')).toBeNull();
    // 第 93 轮:Ctrl+/ → US(shell 撤销;VSCode sendSequence 默认绑定),各平台
    expect(terminalSendSequenceForKey(key({ key: '/', code: 'Slash', ctrlKey: true }), 'mac')).toBe('\x1f');
    expect(terminalSendSequenceForKey(key({ key: '/', code: 'Slash', ctrlKey: true }), 'other')).toBe('\x1f');
    expect(terminalSendSequenceForKey(key({ key: '/', code: 'Slash' }), 'mac')).toBeNull();
    // 第 94 轮:按打出的字符认 —— 德语布局 `/` 是 ⇧7;物理 Slash 键打出 `-` 时不算
    expect(terminalSendSequenceForKey(key({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }), 'other')).toBe('\x1f');
    expect(terminalSendSequenceForKey(key({ key: '-', code: 'Slash', ctrlKey: true }), 'other')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: '/', code: 'NumpadDivide', ctrlKey: true }), 'other')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', ctrlKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true, shiftKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true, altKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true }, 'keyup'), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', metaKey: true, isComposing: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', altKey: true, shiftKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', ctrlKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'Delete', ctrlKey: true }), 'mac')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft' }), 'mac')).toBeNull();
  });
});

// VSCode terminal.sendSequence.contribution.ts 的其余默认 sendSequence 绑定(第 147 轮:此前只移植了 ⌘← / ⌘→ / ⌘⌫ / ⌥← / ⌥→,
// ⌥⌦ 由 xterm 发 `ESC[3;3~`,shell 打出 `~`)。
describe('其余默认 sendSequence 绑定(VSCode terminal.sendSequence.contribution)', () => {
  it('mac:⌥⌦ = ESC d(删到词尾)、⌥⌫ = ^W(删前一个词)', () => {
    expect(terminalSendSequenceForKey(key({ key: 'Delete', code: 'Delete', altKey: true }), 'mac')).toBe('\x1bd');
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', code: 'Backspace', altKey: true }), 'mac')).toBe('\x17');
  });
  it('Windows / Linux:Ctrl+Delete = ESC d、Ctrl+Backspace = ^W', () => {
    expect(terminalSendSequenceForKey(key({ key: 'Delete', code: 'Delete', ctrlKey: true }), 'other')).toBe('\x1bd');
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', code: 'Backspace', ctrlKey: true }), 'other')).toBe('\x17');
    // mac 专属的映射不在其它平台生效
    expect(terminalSendSequenceForKey(key({ key: 'Delete', altKey: true }), 'other')).toBeNull();
    expect(terminalSendSequenceForKey(key({ key: 'Backspace', altKey: true }), 'other')).toBeNull();
  });
  it('⌥↑ / ⌥↓(各平台)= ESC[1;5A / ESC[1;5B;Windows / Linux ⌥→ / ⌥← = ESC[1;5C / ESC[1;5D', () => {
    for (const p of ['mac', 'other'] as const) {
      expect(terminalSendSequenceForKey(key({ key: 'ArrowUp', altKey: true }), p)).toBe('\x1b[1;5A');
      expect(terminalSendSequenceForKey(key({ key: 'ArrowDown', altKey: true }), p)).toBe('\x1b[1;5B');
    }
    expect(terminalSendSequenceForKey(key({ key: 'ArrowRight', altKey: true }), 'other')).toBe('\x1b[1;5C');
    expect(terminalSendSequenceForKey(key({ key: 'ArrowLeft', altKey: true }), 'other')).toBe('\x1b[1;5D');
  });
  it('⌃⇧2 = NUL、⌃⇧6 = RS(各平台,按物理键)', () => {
    for (const p of ['mac', 'other'] as const) {
      expect(terminalSendSequenceForKey(key({ key: '@', code: 'Digit2', ctrlKey: true, shiftKey: true }), p)).toBe('\x00');
      expect(terminalSendSequenceForKey(key({ key: '^', code: 'Digit6', ctrlKey: true, shiftKey: true }), p)).toBe('\x1e');
    }
    expect(terminalSendSequenceForKey(key({ key: '2', code: 'Digit2', ctrlKey: true }), 'mac')).toBeNull();
  });
});

describe('useTerminal 接线(mac)', () => {
  let platform: PropertyDescriptor | undefined;
  beforeEach(() => {
    platform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
    Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useKeybindingsStore.setState({ overrides: {} });
    if (platform) Object.defineProperty(Navigator.prototype, 'platform', platform);
  });
  function Host() {
    const { containerRef } = useTerminal('term-k');
    return createElement('div', { ref: containerRef });
  }

  it('⌘← 经 term.input 发 ^A(走 onData 同一写入路径),xterm 不再处理、事件不冒泡', () => {
    render(createElement(Host));
    const e = key({ key: 'ArrowLeft', metaKey: true });
    const stop = vi.spyOn(e, 'stopPropagation');
    expect(h.keyHandler!(e)).toBe(false);
    expect(h.input).toHaveBeenCalledWith('\x01', true);
    expect(e.defaultPrevented).toBe(true);
    expect(stop).toHaveBeenCalled();
    expect(h.keyHandler!(key({ key: 'Backspace', metaKey: true }))).toBe(false);
    expect(h.input).toHaveBeenLastCalledWith('\x15', true);
  });
  it('普通方向键照常交给 xterm', () => {
    render(createElement(Host));
    expect(h.keyHandler!(key({ key: 'ArrowLeft' }))).toBe(true);
    expect(h.input).not.toHaveBeenCalled();
  });
  it('用户把 ⌘← 绑给终端让出的命令(清屏)→ 让出给命令,不发序列', () => {
    useKeybindingsStore.setState({ overrides: { 'terminal.clear': 'mod+left' } });
    const { container } = render(createElement(Host));
    // 按键落在终端容器里(清屏 when: terminalFocus;真实 xterm 的事件 target 是容器内的输入框)
    const e = key({ key: 'ArrowLeft', metaKey: true });
    container.firstElementChild!.dispatchEvent(e);
    expect(h.keyHandler!(e)).toBe(false);
    expect(h.input).not.toHaveBeenCalled();
  });
  // 边界审计第 100 轮:用户绑定优先于默认 sendSequence(VSCode 用户键位规则后于默认规则、优先生效)
  it('用户把 ⌘← 绑给别的工作台命令 → 不发序列、不交给 xterm,事件照常冒泡给全局分发', () => {
    const reg = coApp.commands.register({ id: 'zz.test.userBound', title: 'User bound', fn: vi.fn() });
    try {
      useKeybindingsStore.setState({ overrides: { 'zz.test.userBound': 'mod+left' } });
      render(createElement(Host));
      const e = key({ key: 'ArrowLeft', metaKey: true });
      const stop = vi.spyOn(e, 'stopPropagation');
      expect(h.keyHandler!(e)).toBe(false);
      expect(h.input).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      expect(e.defaultPrevented).toBe(false);
      // 没改绑的 ⌘→ 照旧发序列
      expect(h.keyHandler!(key({ key: 'ArrowRight', metaKey: true }))).toBe(false);
      expect(h.input).toHaveBeenLastCalledWith('\x05', true);
      // 第 104 轮复审:popout 子窗的全局分发不执行这个命令(无 when、不在子窗命令表里)→ 不让出,照旧发序列(否则成死键)
      const other = document.implementation.createHTMLDocument('popout');
      const el = other.body.appendChild(other.createElement('div'));
      const inPopout = key({ key: 'ArrowLeft', metaKey: true });
      el.dispatchEvent(inPopout);
      const overrides = useKeybindingsStore.getState().overrides;
      expect(isTerminalUserBoundKey(inPopout, 'mac', overrides, coApp.commands)).toBe(false);
      expect(isTerminalUserBoundKey(e, 'mac', overrides, coApp.commands)).toBe(true);
    } finally {
      reg.dispose();
    }
  });
  it('⌥⌦ 经 term.input 发 ESC d,不交给 xterm(此前 xterm 发 ESC[3;3~,命令行插入 `~`)', () => {
    render(createElement(Host));
    expect(h.keyHandler!(key({ key: 'Delete', code: 'Delete', altKey: true }))).toBe(false);
    expect(h.input).toHaveBeenCalledWith('\x1bd', true);
  });
});
