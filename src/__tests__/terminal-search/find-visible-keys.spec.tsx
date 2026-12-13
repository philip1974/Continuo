// @vitest-environment jsdom
// BDD: terminal-search / S1c ⌘F 用单行选区预填查找词、S6d 焦点在终端正文时 Esc / ⇧Esc 关闭查找条、
// S5c 焦点在终端正文时 ⌥⌘C / ⌥⌘W / ⌥⌘R 切换查找选项(VSCode TerminalFindWidget.reveal / FindHide / ToggleFind*)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const h = vi.hoisted(() => ({
  keyHandler: undefined as ((e: KeyboardEvent) => boolean) | undefined,
  input: vi.fn(),
  selection: '',
  clearSelection: vi.fn(),
  resultsHandler: undefined as ((e: { resultIndex: number; resultCount: number }) => void) | undefined,
  addon: undefined as
    | { findNext: ReturnType<typeof vi.fn>; findPrevious: ReturnType<typeof vi.fn>; clearDecorations: ReturnType<typeof vi.fn> }
    | undefined,
}));

vi.mock('@continuo-terminal/react-terminal', async (importActual) => ({
  ...(await importActual<typeof import('@continuo-terminal/react-terminal')>()),
  registerOsc7Cwd: vi.fn(() => ({ dispose: vi.fn() })),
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
      hasSelection: () => h.selection.length > 0,
      getSelection: () => h.selection,
      clearSelection: h.clearSelection,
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
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: vi.fn(function () {
    const find = () => {
      h.resultsHandler?.({ resultIndex: 0, resultCount: 2 });
      return true;
    };
    const addon = {
      findNext: vi.fn(find),
      findPrevious: vi.fn(find),
      clearDecorations: vi.fn(),
      clearActiveDecoration: vi.fn(),
      onDidChangeResults: vi.fn((cb: (e: { resultIndex: number; resultCount: number }) => void) => {
        h.resultsHandler = cb;
        return { dispose: vi.fn() };
      }),
      dispose: vi.fn(),
    };
    h.addon = addon;
    return addon;
  }),
}));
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_k: string, fb: T) => fb,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { useTerminal } from '@/panels/Terminal/useTerminal';
import { TERMINAL_ATTR } from '@/lib/editor-text-focus';

let api: ReturnType<typeof useTerminal>['searchApi'] | undefined;

function Host() {
  const { containerRef, searchApi } = useTerminal('term-find');
  api = searchApi;
  return createElement('div', { ref: containerRef });
}

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });

/** 在终端正文按键:返回 xterm 是否继续处理与事件(冒泡是否被截住)。 */
function press(init: KeyboardEventInit): { handled: boolean; event: KeyboardEvent; stopped: boolean } {
  const event = key(init);
  const stop = vi.spyOn(event, 'stopPropagation');
  let handled = true;
  act(() => {
    handled = h.keyHandler!(event);
  });
  return { handled, event, stopped: stop.mock.calls.length > 0 };
}

let platform: PropertyDescriptor | undefined;
beforeEach(() => {
  h.selection = '';
  platform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
  Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: () => 1 });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  if (platform) Object.defineProperty(Navigator.prototype, 'platform', platform);
});

describe('S6d 查找条开着、焦点在终端正文:Esc / ⇧Esc 关闭查找条', () => {
  it('Esc 关闭查找条、清高亮,不交给 xterm(不发给 shell),截住冒泡', () => {
    render(createElement(Host));
    act(() => api!.open());
    const { handled, event, stopped } = press({ key: 'Escape', code: 'Escape' });
    expect(handled).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(stopped).toBe(true);
    expect(api!.isOpen).toBe(false);
    expect(h.addon!.clearDecorations).toHaveBeenCalled();
  });
  it('⇧Esc 同样关闭', () => {
    render(createElement(Host));
    act(() => api!.open());
    expect(press({ key: 'Escape', code: 'Escape', shiftKey: true }).handled).toBe(false);
    expect(api!.isOpen).toBe(false);
  });
  it('查找条关着 / 带 ⌃ / ⌥ / 输入法组合中:照常交给 xterm', () => {
    render(createElement(Host));
    expect(press({ key: 'Escape', code: 'Escape' }).handled).toBe(true);
    act(() => api!.open());
    expect(press({ key: 'Escape', code: 'Escape', ctrlKey: true }).handled).toBe(true);
    expect(press({ key: 'Escape', code: 'Escape', altKey: true }).handled).toBe(true);
    expect(press({ key: 'Escape', code: 'Escape', isComposing: true }).handled).toBe(true);
    expect(api!.isOpen).toBe(true);
  });
});

describe('S5c 查找条开着、焦点在终端正文:⌥⌘C / ⌥⌘W / ⌥⌘R 切换选项', () => {
  it('切换区分大小写 / 全词 / 正则,不交给 xterm,截住冒泡(全局 ⌥⌘C 复制路径不执行)', () => {
    render(createElement(Host));
    act(() => api!.open());
    const c = press({ key: 'ç', code: 'KeyC', metaKey: true, altKey: true });
    expect(c.handled).toBe(false);
    expect(c.event.defaultPrevented).toBe(true);
    expect(c.stopped).toBe(true);
    expect(api!.options.caseSensitive).toBe(true);
    expect(press({ key: '∑', code: 'KeyW', metaKey: true, altKey: true }).handled).toBe(false);
    expect(api!.options.wholeWord).toBe(true);
    expect(press({ key: '®', code: 'KeyR', metaKey: true, altKey: true }).handled).toBe(false);
    expect(api!.options.regex).toBe(true);
    press({ key: 'ç', code: 'KeyC', metaKey: true, altKey: true });
    expect(api!.options.caseSensitive).toBe(false);
  });
  it('查找条关着:不切换、不截冒泡(全局 ⌥⌘C 照常)', () => {
    render(createElement(Host));
    const c = press({ key: 'ç', code: 'KeyC', metaKey: true, altKey: true });
    expect(c.stopped).toBe(false);
    expect(api!.options.caseSensitive).toBe(false);
  });
});

describe('S1c ⌘F 用单行选区预填查找词(VSCode TerminalFindWidget.reveal)', () => {
  // ⌘F 的 when(terminalViewFocus)看按键目标:先在 xterm 容器(TERMINAL_ATTR)里派发,定下 event.target,再交给 xterm 键处理
  async function cmdF(): Promise<void> {
    const event = key({ key: 'f', code: 'KeyF', metaKey: true });
    document.querySelector(`[${TERMINAL_ATTR}]`)!.dispatchEvent(event);
    act(() => {
      h.keyHandler!(event);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }
  it('单行选区 → 作查找词并立即高亮(findPrevious 增量,不等防抖)', async () => {
    render(createElement(Host));
    h.selection = 'needle';
    await cmdF();
    expect(api!.isOpen).toBe(true);
    expect(api!.term).toBe('needle');
    expect(h.addon!.findPrevious).toHaveBeenCalledWith('needle', expect.objectContaining({ incremental: true }));
    expect(api!.result).toEqual({ index: 0, count: 2 });
  });
  it('命令面板 / 菜单打开(searchApi.open)同样预填', () => {
    render(createElement(Host));
    h.selection = 'needle';
    act(() => api!.open());
    expect(api!.term).toBe('needle');
  });
  it('多行选区 / 无选区 → 不预填,已打开时保留原查找词', async () => {
    render(createElement(Host));
    h.selection = 'a\nb';
    await cmdF();
    expect(api!.isOpen).toBe(true);
    expect(api!.term).toBe('');
    expect(h.addon!.findPrevious).not.toHaveBeenCalled();
    act(() => api!.setTerm('kept'));
    await cmdF();
    expect(api!.term).toBe('kept');
    h.selection = '';
    await cmdF();
    expect(api!.term).toBe('kept');
  });
  it('正则模式下选区不是合法正则 → 照常预填、显示正则无效,不清终端选区(VSCode 非法正则不动选区)', async () => {
    // 查找条开着、已切到正则(关闭会重置选项),回到终端选中文字再按 ⌘F
    render(createElement(Host));
    act(() => api!.open());
    act(() => api!.setOptions({ ...api!.options, regex: true }));
    h.addon!.findPrevious.mockClear();
    h.clearSelection.mockClear();
    h.selection = 'a(b';
    await cmdF();
    expect(api!.isOpen).toBe(true);
    expect(api!.term).toBe('a(b');
    expect(api!.result).toEqual({ index: -1, count: 0 });
    expect(h.addon!.findPrevious).not.toHaveBeenCalled();
    expect(h.clearSelection).not.toHaveBeenCalled();
  });
});
