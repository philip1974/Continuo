// @vitest-environment jsdom
// BDD: terminal-exited-history / 切走工作区时 reconciler 关闭终端面板(EXIT 动画中),动画结束前 shell 以 0 退出、随即切回(边界审计第 212 轮):
// 会话重新可见、关闭被撤销,
// 面板保留 —— 但它已以 0 退出,应同「隐藏期间以 0 退出、切回时重新加入」一样被关闭(VSCode 静默关闭),而不是停在「(已退出)」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { DockviewApi } from 'dockview-react';
import { __resetReconcilerForTest, handleTerminalPanelRemoved, useDockReconciler } from '@/shell/dock/DockReconciler';
import { wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';
import { useClosingStore } from '@/stores/closing.store';
import { filterByWorkspaceRoot, useTerminalStore, type TerminalSession } from '@/stores/terminal.store';
import { makeSession } from '../dock-reconciler-windowid-filter/fixtures';

interface FakePanel {
  id: string;
  params: unknown;
  api: { id: string; title: string; location: { type: string }; setTitle: (t: string) => void; setActive: () => void; close: () => void };
}

function makeApi(removeSession: (id: string) => void) {
  const panels = new Map<string, FakePanel>();
  const api = {
    activePanel: undefined as FakePanel | undefined,
    activeGroup: undefined,
    groups: [],
    get panels() {
      return [...panels.values()];
    },
    getPanel: (id: string) => panels.get(id),
    addPanel: (opts: { id: string; params: unknown; title: string }) => {
      const panel: FakePanel = {
        id: opts.id,
        params: opts.params,
        api: {
          id: opts.id,
          title: opts.title,
          location: { type: 'grid' },
          setTitle: (t) => (panel.api.title = t),
          setActive: () => (api.activePanel = panel),
          close: () => {
            panels.delete(opts.id);
            // DockShell onDidRemovePanel
            useClosingStore.getState().unmark(opts.id);
            void handleTerminalPanelRemoved({ panel: panel as never, api: api as never, removeSession });
          },
        },
      };
      panels.set(opts.id, panel);
      api.activePanel = panel;
      wrapPanelClose(panel as never);
      return panel;
    },
  };
  return api;
}

beforeEach(() => {
  vi.useFakeTimers();
  __resetReconcilerForTest();
  useTerminalStore.setState({ sessions: [], hydrated: true, settled: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('工作区切走又切回期间以 0 退出的终端', () => {
  it('关闭动画中被撤销的面板,会话已以 0 退出 → 仍被关闭并删除会话', async () => {
    const removeSession = vi.fn();
    const api = makeApi(removeSession);
    renderHook(() => useDockReconciler(api as unknown as DockviewApi));
    const show = (raw: readonly TerminalSession[], root: string) =>
      act(() => useTerminalStore.getState().replaceSnapshot(filterByWorkspaceRoot(raw, root)));

    const running = makeSession('s1', { workspaceRoot: '/r1', createdAt: 1 });
    show([running], '/r1');
    expect(api.getPanel('terminal-s1')).toBeDefined();

    // 切到另一个文件夹:面板进入关闭动画(会话仍存活)
    show([running], '/r2');
    // 动画结束前 shell 以 0 退出(广播到达,仍被过滤隐藏),随即切回
    const exited = { ...running, exitCode: 0 };
    show([exited], '/r2');
    show([exited], '/r1');

    await act(async () => {
      vi.advanceTimersByTime(EXIT_DURATION_MS * 3);
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    expect(api.getPanel('terminal-s1')).toBeUndefined();
    expect(removeSession).toHaveBeenCalledWith('s1');
  });
});
