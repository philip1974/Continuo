// @vitest-environment jsdom
// BDD:终端容器换了窗口(拖进 / 拖出 popout 子窗)→ 已打开的 xterm 对同一容器再 open 一次(xterm 只在 open 时取所在窗口:DPR、
// DPR 监听、WebGL 设备像素观察都跟它走;VSCode terminalInstance.attachToElement 的 `raw.open(raw.element)`),随后在新窗口的下一帧
// 重算行列。窗口没变不再 open。由容器 ResizeObserver 与面板 location 变化(reattachWindow)触发。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useEffect } from 'react';

const hoisted = vi.hoisted(() => ({
  terms: [] as Array<{ open: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> }>,
  fits: [] as Array<ReturnType<typeof vi.fn>>,
}));

vi.mock('@continuo-terminal/react-terminal', async (importActual) => {
  const actual = await importActual<typeof import('@continuo-terminal/react-terminal')>();
  return { ...actual, registerOsc7Cwd: () => ({ dispose: () => {} }), installAtlasGuards: () => ({ dispose: () => {} }) };
});
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>, options: Record<string, unknown>) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options,
      buffer: { normal: { length: 0 }, active: { type: 'normal' } },
      loadAddon: vi.fn(),
      open: vi.fn(),
      refresh: vi.fn(),
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      dispose: vi.fn(),
    });
    hoisted.terms.push(this as never);
  }),
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: vi.fn(function () {
    const fit = vi.fn();
    hoisted.fits.push(fit);
    return { fit, proposeDimensions: () => ({ cols: 80, rows: 24 }) };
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
      readHistory: vi.fn(() => new Promise(() => {})),
      write: vi.fn().mockResolvedValue({ ok: true }),
    },
    shell: { openExternal: vi.fn() },
    system: { windowId: 1, hostname: 'h' },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_k: string, fb: T) => fb }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { useTerminal } from '../../panels/Terminal/useTerminal';

let reattach: (() => void) | null = null;
function Host() {
  const { containerRef, reattachWindow } = useTerminal('t-reattach');
  useEffect(() => {
    reattach = reattachWindow;
  }, [reattachWindow]);
  return createElement('div', { ref: containerRef });
}

/** 受控 rAF 队列(按窗口分开:fit 要排在终端所在窗口的帧上)。 */
function rafQueue(win: Window): FrameRequestCallback[] {
  const q: FrameRequestCallback[] = [];
  Object.defineProperty(win, 'requestAnimationFrame', { configurable: true, value: (cb: FrameRequestCallback) => q.push(cb) });
  Object.defineProperty(win, 'cancelAnimationFrame', { configurable: true, value: () => {} });
  return q;
}
const flush = (q: FrameRequestCallback[]) => {
  for (const cb of q.splice(0)) cb(0);
};

let roCallbacks: Array<() => void> = [];
beforeEach(() => {
  hoisted.terms.length = 0;
  hoisted.fits.length = 0;
  roCallbacks = [];
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      constructor(cb: () => void) {
        roCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    },
  });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('终端容器换窗口 → xterm 改用新窗口', () => {
  it('拖进 popout(容器搬到子窗文档):RO 回调里对同一容器再 open,刷新,并在子窗下一帧重算行列;窗口没变不再 open', () => {
    const mainQ = rafQueue(window);
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(createElement(Host), { container: root });
    const term = hoisted.terms[0]!;
    const container = root.firstElementChild as HTMLElement;
    expect(term.open).toHaveBeenCalledTimes(1);
    expect(term.open).toHaveBeenLastCalledWith(container);
    flush(mainQ);

    // 窗口没变:RO 照常回调,不再 open
    for (const cb of roCallbacks) cb();
    expect(term.open).toHaveBeenCalledTimes(1);

    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const child = iframe.contentWindow!;
    const childQ = rafQueue(child);
    child.document.body.appendChild(child.document.adoptNode(root));
    expect(container.ownerDocument.defaultView).toBe(child);

    const fit = hoisted.fits[0]!;
    fit.mockClear();
    for (const cb of roCallbacks) cb();
    expect(term.open).toHaveBeenCalledTimes(2);
    expect(term.open).toHaveBeenLastCalledWith(container);
    expect(term.refresh).toHaveBeenCalledWith(0, 23);
    // 下一帧(子窗的帧)按新 cell 尺寸重算行列
    const fitsBeforeFrame = fit.mock.calls.length;
    expect(childQ.length).toBeGreaterThan(0);
    flush(childQ);
    expect(fit.mock.calls.length).toBeGreaterThan(fitsBeforeFrame);

    // 再回调(同一窗口)不重复 open
    for (const cb of roCallbacks) cb();
    expect(term.open).toHaveBeenCalledTimes(2);
  });

  it('面板 location 变化(reattachWindow):收回主窗时再 open;没换窗口时什么都不做', () => {
    rafQueue(window);
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const child = iframe.contentWindow!;
    rafQueue(child);
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(createElement(Host), { container: root });
    const term = hoisted.terms[0]!;
    act(() => reattach!());
    expect(term.open).toHaveBeenCalledTimes(1);

    child.document.body.appendChild(child.document.adoptNode(root));
    act(() => reattach!());
    expect(term.open).toHaveBeenCalledTimes(2);
    document.body.appendChild(document.adoptNode(root));
    act(() => reattach!());
    expect(term.open).toHaveBeenCalledTimes(3);
    expect(term.open).toHaveBeenLastCalledWith(root.firstElementChild);
  });
});
