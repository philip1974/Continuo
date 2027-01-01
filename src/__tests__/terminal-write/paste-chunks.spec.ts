// @vitest-environment jsdom
// 终端里的粘贴 / 输入超过 terminal:write 单次上限(2 MB)→ 切块一次 IPC 带块数组写入;超过块数上限 → 提示过大、不写(见 README)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const hoisted = vi.hoisted(() => ({
  writes: [] as string[],
  onDataHandler: null as null | ((data: string, offset?: number) => void),
  inputHandler: null as null | ((data: string) => void),
  historyDeferred: null as null | {
    promise: Promise<unknown>;
    resolve: (v: unknown) => void;
  },
}));

vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options: {},
      loadAddon: vi.fn(),
      open: vi.fn(),
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn((cb: (data: string) => void) => {
        hoisted.inputHandler = cb;
        return { dispose: vi.fn() };
      }),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      write: vi.fn((d: string) => hoisted.writes.push(d)),
      dispose: vi.fn(),
    });
  }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn(function () { return { fit: vi.fn() }; }) }));
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: vi.fn(function () {
    return {
      onDidChangeResults: vi.fn(() => ({ dispose: vi.fn() })),
      dispose: vi.fn(),
    };
  }),
}));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: vi.fn(function () { return { dispose: vi.fn() }; }) }));
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: vi.fn(function () { return { onContextLoss: vi.fn(), dispose: vi.fn() }; }),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    terminal: {
      resize: vi.fn().mockResolvedValue({ ok: true }),
      updateCwd: vi.fn().mockResolvedValue({ ok: true }),
      onData: vi.fn((_id: string, cb: (data: string, offset?: number) => void) => {
        hoisted.onDataHandler = cb;
        return vi.fn();
      }),
      readHistory: vi.fn(() => hoisted.historyDeferred!.promise),
      write: vi.fn().mockResolvedValue({ ok: true }),
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: vi.fn() } }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_k: string, fb: T) => fb,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { useTerminal } from '../../panels/Terminal/useTerminal';
import { coApi } from '@/lib/co-api';
import { notify } from '@/notifications/notify';
import { TERMINAL_WRITE_MAX_BYTES } from '../../../electron/shared/terminal-session-limits';

function Host({ termId }: { termId: string }) {
  const { containerRef } = useTerminal(termId);
  return createElement('div', { ref: containerRef });
}


beforeEach(() => {
  hoisted.writes.length = 0;
  hoisted.onDataHandler = null;
  let resolve!: (v: unknown) => void;
  const promise = new Promise<unknown>((res) => {
    resolve = res;
  });
  hoisted.historyDeferred = { promise, resolve };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      disconnect() {}
    },
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function mountReady(termId: string) {
  const r = render(createElement(Host, { termId }));
  await act(async () => {
    hoisted.historyDeferred!.resolve({ ok: true, data: { data: '', truncated: false } });
    await Promise.resolve();
  });
  return r;
}

describe('useTerminal · 粘贴超过单次写入上限', () => {
  it('2.5 MB 的括号粘贴 → 一次 write 带块数组,每块不超上限,拼回即原文', async () => {
    await mountReady('t1');
    const text = `\x1b[200~${'中'.repeat(900_000)}\x1b[201~`;
    act(() => hoisted.inputHandler!(text));
    const write = vi.mocked(coApi.terminal.write);
    expect(write).toHaveBeenCalledTimes(1);
    const sent = write.mock.calls[0]![1] as unknown as string[];
    expect(Array.isArray(sent)).toBe(true);
    expect(sent.join('')).toBe(text);
    for (const c of sent) expect(new TextEncoder().encode(c).length).toBeLessThanOrEqual(TERMINAL_WRITE_MAX_BYTES);
  });

  it('普通按键照常一次写字符串;超过块数上限 → 提示过大,不写', async () => {
    await mountReady('t2');
    act(() => hoisted.inputHandler!('ls\r'));
    expect(vi.mocked(coApi.terminal.write)).toHaveBeenLastCalledWith('t2', 'ls\r');
    vi.mocked(coApi.terminal.write).mockClear();
    act(() => hoisted.inputHandler!('a'.repeat(TERMINAL_WRITE_MAX_BYTES * 33)));
    expect(coApi.terminal.write).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalled();
  });
});
