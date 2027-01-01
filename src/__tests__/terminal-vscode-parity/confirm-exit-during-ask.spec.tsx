// @vitest-environment jsdom
// BDD: terminal-vscode-parity 第 4 条 —— 关闭确认框开着时 shell 自己退出:要终止的进程已没了 → 确认框消失、面板照常关闭
//(VSCode 用户终端以 0 退出即静默关闭)。此前框还在问,reconciler 的自动关闭被守卫吞掉;取消后留下一个没有退出说明、按键全被吞的
// 死终端。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createElement } from 'react';

const hoisted = vi.hoisted(() => ({ runningProcess: vi.fn() }));
vi.mock('@/lib/co-api', () => ({
  coApi: new Proxy({ terminal: { runningProcess: hoisted.runningProcess } } as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : new Proxy({}, { get: () => vi.fn(() => Promise.resolve({ ok: true })) })),
  }),
}));

import { wrapPanelClose } from '../../shell/dock/wrap-panel-close';
import {
  TerminalKillConfirmHost,
  cancelTerminalCloseGuard,
  terminalCloseGuard,
  useTerminalKillConfirmStore,
} from '../../shell/dock/terminal-close-confirm';
import { reconcileTerminalPanels } from '../../shell/dock/DockReconciler';
import { useClosingStore } from '../../stores/closing.store';
import { useTerminalStore, type TerminalSession } from '../../stores/terminal.store';
import { setLocale } from '../../i18n';

const session = (exitCode: number | null): TerminalSession => ({
  id: 'x',
  title: 'Terminal 1',
  cwd: '/w',
  originHint: 'user',
  createdAt: 1,
  exitCode,
  ownerWindowId: 1,
});
const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

describe('关闭确认框开着时 shell 以 0 退出', () => {
  it('确认框消失,面板照常关闭', async () => {
    setLocale('zh');
    const live = session(null);
    useTerminalStore.setState({ sessions: [live] });
    hoisted.runningProcess.mockResolvedValue({ ok: true, data: { process: 'sleep' } });
    render(createElement(TerminalKillConfirmHost));
    const panel = {
      params: { sessionId: 'x' },
      view: { contentComponent: 'terminal' },
      api: { id: 'terminal-x', title: 'zsh', setTitle: vi.fn(), close: vi.fn(), getWindow: () => ({ document }), location: { type: 'grid' } },
    };
    wrapPanelClose(panel as never, terminalCloseGuard, cancelTerminalCloseGuard);
    panel.api.close();
    await flush();
    expect(screen.getByText('终止正在运行的进程？')).toBeTruthy();
    const exited = session(0);
    act(() => useTerminalStore.setState({ sessions: [exited] }));
    const api = { getPanel: (id: string) => (id === 'terminal-x' ? panel : undefined), panels: [panel], groups: [] };
    act(() => reconcileTerminalPanels(api as never, { previousSessions: [live], nextSessions: [exited] }));
    await flush();
    expect(screen.queryByText('终止正在运行的进程？')).toBeNull();
    expect(useTerminalKillConfirmStore.getState().pending).toBeNull();
    expect(useClosingStore.getState().ids.has('terminal-x')).toBe(true);
  });
});
