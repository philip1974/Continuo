// @vitest-environment jsdom
// BDD: terminal-url-click / 终端链接(OSC 8 与识别出的 URL)被外链出口拒绝时的提示按界面语言显示(不 mock 本地化):
// scheme 不允许 → 与 Markdown 同一「出于安全原因未打开此链接:<scheme>」(warn,按 scheme 去重);超过 2048 字符 → 单独的「链接过长」
// 提示(warn,不发 IPC)。此前 main 抛无 code 的英文内部报错,原样显示成 IPC_HANDLER_ERROR。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

type LinkHandler = (event: MouseEvent, url: string) => void;

const mock = vi.hoisted(() => ({
  linkHandler: undefined as LinkHandler | undefined,
  options: undefined as Record<string, unknown> | undefined,
  openExternal: vi.fn(),
  notifyError: vi.fn(),
  notifyWarn: vi.fn(),
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: mock.notifyError, warn: mock.notifyWarn } }));
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>, options: Record<string, unknown>) {
    mock.options = options;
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
    shell: { openExternal: mock.openExternal },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_key: string, fallback: T) => fallback }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
import { useTerminal } from '../../panels/Terminal/useTerminal';
import { t } from '../../i18n';
import { MAX_EXTERNAL_URL_LEN } from '../../../electron/shared/url-limits';

interface OscLinkHandler {
  activate(event: MouseEvent, uri: string): void;
}

function Host() {
  const { containerRef } = useTerminal('term-link-feedback');
  return createElement('div', { ref: containerRef });
}
function mount(): OscLinkHandler {
  render(createElement(Host));
  return mock.options!.linkHandler as OscLinkHandler;
}
const modClick = () => new MouseEvent('click', { metaKey: true, ctrlKey: true });

beforeEach(() => {
  mock.options = undefined;
  mock.openExternal.mockReset();
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('终端链接被外链出口拒绝:本地化提示', () => {
  it('OSC 8 ftp 链接 → main 回 EXTERNAL_LINK_BLOCKED → warn「出于安全原因未打开此链接:ftp」,不弹内部英文报错', async () => {
    mock.openExternal.mockResolvedValue({
      ok: false,
      code: 'EXTERNAL_LINK_BLOCKED',
      message: '[shell.openExternal] scheme not allowed: ftp://x.test/a...',
    });
    mount().activate(modClick(), 'ftp://x.test/a');
    expect(mock.openExternal).toHaveBeenCalledWith('ftp://x.test/a');
    await vi.waitFor(() => expect(mock.notifyWarn).toHaveBeenCalledTimes(1));
    expect(mock.notifyWarn.mock.calls[0]).toEqual([
      t('panels.editor.link.blocked_scheme', { scheme: 'ftp' }),
      { replaceKey: 'editor.link-blocked:ftp' },
    ]);
    expect(mock.notifyError).not.toHaveBeenCalled();
  });

  it('超过 2048 字符的链接(OSC 8 / 识别出的 URL)→ warn「链接过长」,不发 IPC;文案按界面语言', () => {
    const long = `https://x.test/${'a'.repeat(MAX_EXTERNAL_URL_LEN)}`;
    const handler = mount();
    handler.activate(modClick(), long);
    mock.linkHandler!(modClick(), long);
    expect(mock.openExternal).not.toHaveBeenCalled();
    const text = t('errors.EXTERNAL_LINK_TOO_LONG');
    expect(text).not.toContain('EXTERNAL_LINK');
    expect(mock.notifyWarn.mock.calls).toEqual([
      [text, { replaceKey: 'editor.link-too-long' }],
      [text, { replaceKey: 'editor.link-too-long' }],
    ]);
  });
});
