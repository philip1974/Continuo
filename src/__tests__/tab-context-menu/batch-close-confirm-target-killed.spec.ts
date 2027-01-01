// @vitest-environment jsdom
// BDD: tab-context-menu / 批量关闭逐个确认期间被询问的终端会话被删:其余面板照常关闭(边界审计第 205 轮)
// → 按放行继续,其余面板照常关闭(同「确认期间 shell 自己退出」);不是当作用户按了取消、整批悄悄不关。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';

const hoisted = vi.hoisted(() => ({ runningProcess: vi.fn() }));
vi.mock('@/lib/co-api', () => ({
  coApi: new Proxy({ terminal: { runningProcess: hoisted.runningProcess } } as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : new Proxy({}, { get: () => vi.fn(() => Promise.resolve({ ok: true })) })),
  }),
}));

import { closePanelsInOrder, wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import {
  cancelTerminalCloseGuard,
  terminalCloseGuard,
  useTerminalKillConfirmStore,
} from '@/shell/dock/terminal-close-confirm';
import { reconcileTerminalPanels } from '@/shell/dock/DockReconciler';
import { useClosingStore } from '@/stores/closing.store';
import { useTerminalStore, type TerminalSession } from '@/stores/terminal.store';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const session = (id: string): TerminalSession => ({
  id,
  title: id,
  cwd: '/w',
  originHint: 'user',
  createdAt: 1,
  exitCode: null,
  ownerWindowId: 1,
});

let dock: DockviewComponent;
let stopReconciler = (): void => {};
const add = (id: string, sessionId?: string) => {
  const panel = dock.addPanel({
    id,
    component: sessionId === undefined ? 'x' : 'terminal',
    ...(sessionId === undefined ? {} : { params: { sessionId } }),
  });
  wrapPanelClose(panel, terminalCloseGuard as never, cancelTerminalCloseGuard);
  return panel;
};

beforeEach(() => {
  vi.useFakeTimers();
  dock = createDock();
  // 同 DockShell:面板真被移除后摘掉关闭中标记
  dock.onDidRemovePanel((panel) => useClosingStore.getState().unmark(panel.id));
});
afterEach(() => {
  stopReconciler();
  dock.dispose();
  useClosingStore.setState({ ids: new Set() });
  useTerminalKillConfirmStore.setState({ pending: null });
  useTerminalStore.setState({ sessions: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('批量关闭逐个确认期间,被询问的终端的会话被删除', () => {
  it('确认框消失,其余面板照常关闭', async () => {
    const running = session('batch-killed-1');
    const idle = session('batch-killed-2');
    useTerminalStore.setState({ sessions: [running, idle] });
    hoisted.runningProcess.mockImplementation(async (sessionId: string) => ({
      ok: true,
      data: { process: sessionId === running.id ? 'sleep' : null },
    }));
    const first = add('terminal-batch-killed-1', running.id);
    add('terminal-batch-killed-2', idle.id);
    add('batch-killed-other');
    // 同 useDockReconciler:订阅会话快照(先于之后才出现的确认框的订阅)
    stopReconciler = useTerminalStore.subscribe((s, prev) => {
      if (s.sessions === prev.sessions) return;
      reconcileTerminalPanels(dock.api as never, { previousSessions: prev.sessions, nextSessions: s.sessions });
    });

    const done = closePanelsInOrder([...first.group.panels]);
    await vi.waitFor(() =>
      expect(useTerminalKillConfirmStore.getState().pending?.panelId).toBe('terminal-batch-killed-1'),
    );
    // agent 经 MCP 杀掉该终端:会话从快照里消失
    useTerminalStore.setState({ sessions: [idle] });
    await done;
    await vi.advanceTimersByTimeAsync(1000);

    expect(useTerminalKillConfirmStore.getState().pending).toBeNull();
    expect(dock.panels.map((p) => p.id)).toEqual([]);
  });
});
