// @vitest-environment jsdom
// BDD: terminal-clear-buffer / 1 renderer:清除(⌘K / 右键「清除」共用的 clear 句柄)先清 xterm,再请主进程清空回放缓冲
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const h = vi.hoisted(() => ({
  termClear: vi.fn(),
  clearBuffer: vi.fn(),
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>, options: Record<string, unknown>) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options,
      loadAddon: vi.fn(),
      open: vi.fn(),
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      clear: h.termClear,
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
      clearBuffer: h.clearBuffer,
    },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_k: string, fb: T) => fb }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { useTerminal } from '@/panels/Terminal/useTerminal';

let api: ReturnType<typeof useTerminal> | null = null;
function Host() {
  api = useTerminal('term-c');
  return createElement('div', { ref: api.containerRef });
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  api = null;
});

describe('清除终端', () => {
  it('清 xterm 并请主进程清空该会话的回放缓冲', () => {
    h.clearBuffer.mockResolvedValue({ ok: true });
    render(createElement(Host));
    api!.clear();
    expect(h.termClear).toHaveBeenCalledTimes(1);
    expect(h.clearBuffer).toHaveBeenCalledWith('term-c');
    expect(h.termClear.mock.invocationCallOrder[0]!).toBeLessThan(h.clearBuffer.mock.invocationCallOrder[0]!);
  });

  it('主进程清空失败 / IPC 异常 → 静默(屏幕已清,不抛未处理拒绝)', async () => {
    h.clearBuffer.mockRejectedValueOnce(new Error('ipc'));
    render(createElement(Host));
    api!.clear();
    await Promise.resolve();
    h.clearBuffer.mockResolvedValueOnce({ ok: false, code: 'X' });
    api!.clear();
    await Promise.resolve();
    expect(h.clearBuffer).toHaveBeenCalledTimes(2);
  });
});
