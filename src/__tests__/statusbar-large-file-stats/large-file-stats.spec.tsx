// @vitest-environment jsdom
// 大文件的状态栏统计 / 行尾不在按键路径上整篇扫描(第一百三十二轮 B 组)。行为见同目录 README。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, screen } from '@testing-library/react';

const spies = vi.hoisted(() => ({ compute: vi.fn(), start: vi.fn() }));
vi.mock('../../lib/text-stats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/text-stats')>();
  return {
    ...actual,
    computeTextStats: (s: string) => {
      spies.compute(s.length);
      return actual.computeTextStats(s);
    },
    startTextScan: (s: string) => {
      spies.start(s.length);
      return actual.startTextScan(s);
    },
  };
});
vi.mock('../../plugins/sandbox-sweep', () => ({
  getCachedFetch: () => globalThis.fetch,
  getCachedClipboard: () => ({ readText: () => Promise.resolve(''), writeText: vi.fn().mockResolvedValue(undefined) }),
  sandboxSweep: () => {},
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { StatusBar } from '../../shell/StatusBar';
import { LARGE_TEXT_SCAN_CHARS, LARGE_TEXT_SCAN_IDLE_MS } from '../../shell/large-text-scan';
import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useLayoutUiStore } from '../../stores/layout-ui.store';
import { useTerminalStore } from '../../stores/terminal.store';
import { _resetAgentAuthForTest } from '../../stores/agent-auth.store';
import { coApp } from '../../plugins/co-app';
import { StatusBarRegistry } from '../../plugins/registries/StatusBarRegistry';
import { setLocale } from '../../i18n';

// 多数换行是 CRLF(3 个 CRLF : 1 个 LF)的大文件:行数 / 字符数 / 行尾都可算出
const UNIT = 'ab\r\ncd\r\nef\r\ngh\n';
const REPEAT = Math.ceil((LARGE_TEXT_SCAN_CHARS + 1) / UNIT.length);
const BIG = UNIT.repeat(REPEAT);
const BIG_LINES = REPEAT * 4 + 1;
const BIG_CHARS = REPEAT * (UNIT.length - 3);

function openTab(content: string, id = '/big.txt'): void {
  useEditorStore.setState({
    tabs: [{ id, filePath: id, content, originalContent: content, dirty: false }],
    activeTabId: id,
  });
}
const footer = () => screen.getByRole('contentinfo').textContent ?? '';
const eolItem = () => document.querySelector('[data-statusbar-eol]');

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('en');
  _resetLmApiForTest();
  _resetAgentAuthForTest();
  Object.defineProperty(window, 'api', { value: {}, writable: true, configurable: true });
  captureLmApi();
  useEditorStore.setState({ tabs: [], activeTabId: null });
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: 280 });
  useTerminalStore.setState({ sessions: [] });
  (coApp as { statusBar: StatusBarRegistry }).statusBar = new StatusBarRegistry();
  spies.compute.mockClear();
  spies.start.mockClear();
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.useRealTimers();
});

describe('大文件(超过 LARGE_TEXT_SCAN_CHARS)的状态栏统计与行尾', () => {
  it('打开:渲染时不整篇扫描;随后在定时器里分片扫完,显示正确的行 / 字符数与按多数的行尾', async () => {
    expect(BIG.length).toBeGreaterThan(LARGE_TEXT_SCAN_CHARS);
    openTab(BIG);
    render(<StatusBar />);
    expect(spies.compute).not.toHaveBeenCalledWith(BIG.length);
    expect(footer()).not.toContain(`${BIG_CHARS} chars`);
    expect(eolItem()).toBeNull();
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(spies.compute).not.toHaveBeenCalledWith(BIG.length);
    expect(spies.start).toHaveBeenCalledTimes(1); // 统计与行尾项共用一次扫描
    expect(footer()).toContain(`${BIG_LINES} lines`);
    expect(footer()).toContain(`${BIG_CHARS} chars`);
    expect(eolItem()?.textContent).toBe('CRLF');
  });

  it('输入:按键时不扫描,仍显示上一次的统计;停顿 LARGE_TEXT_SCAN_IDLE_MS 后才重新统计并更新', async () => {
    openTab(BIG);
    render(<StatusBar />);
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    spies.start.mockClear();
    for (const tail of ['x', 'xy', 'xyz']) {
      act(() => {
        useEditorStore.getState().updateContent('/big.txt', BIG + tail);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LARGE_TEXT_SCAN_IDLE_MS / 3);
      });
      expect(spies.start).not.toHaveBeenCalled();
      expect(footer()).toContain(`${BIG_CHARS} chars`);
    }
    expect(spies.compute).not.toHaveBeenCalled();
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(spies.start).toHaveBeenCalledTimes(1);
    expect(footer()).toContain(`${BIG_CHARS + 3} chars`);
  });

  it('小文件照旧同步统计(显示不变)', () => {
    openTab('a b\nc', '/small.txt');
    render(<StatusBar />);
    expect(footer()).toContain('2 lines');
    expect(footer()).toContain('3 words');
    expect(footer()).toContain('5 chars');
    expect(eolItem()?.textContent).toBe('LF');
    expect(spies.start).not.toHaveBeenCalled();
  });
});
