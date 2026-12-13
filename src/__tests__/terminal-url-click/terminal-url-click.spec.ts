// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

type LinkHandler = (event: MouseEvent, url: string) => void;

const mock = vi.hoisted(() => ({
  linkHandler: undefined as LinkHandler | undefined,
  openExternal: vi.fn().mockResolvedValue({ ok: true }),
  notifyError: vi.fn(),
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: mock.notifyError } }));
vi.mock('@/lib/localize-error', () => ({
  localizeErrorByCode: (code: string | undefined, msg?: string) => msg ?? code ?? '',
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
      dispose: vi.fn(),
    });
  }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn(function () { return { fit: vi.fn() }; }) }));
vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: vi.fn(function (handler: LinkHandler) {
    mock.linkHandler = handler;
    return { dispose: vi.fn() };
  }),
}));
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
    shell: {
      openExternal: mock.openExternal,
    },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_key: string, fallback: T) => fallback }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
import { useTerminal } from '../../panels/Terminal/useTerminal';
function Host() {
  const { containerRef } = useTerminal('term-url');
  return createElement('div', { ref: containerRef });
}
function mountAndGetHandler(): LinkHandler {
  render(createElement(Host));
  expect(mock.linkHandler).toEqual(expect.any(Function));
  return mock.linkHandler!;
}
beforeEach(() => {
  mock.linkHandler = undefined;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
// 修饰键单击(mac ⌘ / 其它 Ctrl,两者都按下以与平台无关);无修饰键单击不打开见 terminal-vscode-parity。
const modClick = () => new MouseEvent('click', { metaKey: true, ctrlKey: true });
describe('terminal-url-click', () => {
  it('⌘/Ctrl+单击 URL 通过 coApi.shell.openExternal 打开', () => {
    const url = 'https://example.com/path?q=1';
    mountAndGetHandler()(modClick(), url);
    expect(mock.openExternal).toHaveBeenCalledTimes(1);
    expect(mock.openExternal).toHaveBeenCalledWith(url);
  });

  // a11y(A118,A117 同族):openExternal {ok:false} → notify.error(不静默)。
  it('openExternal {ok:false} → notify.error', async () => {
    mock.openExternal.mockResolvedValueOnce({ ok: false, code: 'CO_COMMAND_BLOCKED' });
    mountAndGetHandler()(modClick(), 'https://x.com');
    await vi.waitFor(() => {
      expect(mock.notifyError).toHaveBeenCalledTimes(1);
    });
  });

  // a11y(A118):openExternal reject(IPC 异常)→ notify.error。
  it('openExternal reject → notify.error', async () => {
    mock.openExternal.mockRejectedValueOnce(new Error('ipc down'));
    mountAndGetHandler()(modClick(), 'https://x.com');
    await vi.waitFor(() => {
      expect(mock.notifyError).toHaveBeenCalledTimes(1);
    });
  });
});
