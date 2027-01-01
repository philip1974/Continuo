// @vitest-environment jsdom
// BDD: reconciler-close-keeps-session / 用户点 × 后 EXIT 动画期间,会话已被 main 删除(agent terminal_kill 等;边界审计第 214 轮):
// 面板照常关闭;随后的 terminal.remove 得 NOT_FOUND = 已是要的结果(VSCode 关已不在的终端不报错),不弹「关闭终端失败」。
// 用户关闭在动画期间被隐藏(切工作区,会话仍存活)时仍按用户关闭删除会话,不受影响(见同目录既有规范)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { DockviewApi } from 'dockview-react';

const h = vi.hoisted(() => ({
  mainIds: new Set<string>(),
  remove: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: { terminal: { remove: h.remove } },
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError, warn: vi.fn(), info: vi.fn() } }));

import {
  __resetReconcilerForTest,
  handleTerminalPanelRemoved,
  removeTerminalSessionWithFeedback,
  useDockReconciler,
} from '@/shell/dock/DockReconciler';
import { wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';
import { useClosingStore } from '@/stores/closing.store';
import { useTerminalStore, type TerminalSession } from '@/stores/terminal.store';

interface FakePanel {
  id: string;
  params: unknown;
  api: { id: string; title: string; location: { type: string }; setTitle: (t: string) => void; setActive: () => void; close: () => void };
}

function makeApi() {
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
            void handleTerminalPanelRemoved({ panel: panel as never, api: api as never, removeSession: removeTerminalSessionWithFeedback });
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

const session: TerminalSession = {
  id: 's1',
  title: 's1',
  cwd: '/repo',
  originHint: 'user',
  createdAt: 1,
  exitCode: null,
  ownerWindowId: 1,
};

beforeEach(() => {
  vi.useFakeTimers();
  __resetReconcilerForTest();
  h.mainIds.clear();
  h.remove.mockReset();
  h.notifyError.mockReset();
  // main 侧 remove:会话已不存在 → NOT_FOUND(assertOwnedSession)
  h.remove.mockImplementation(async (id: string) =>
    h.mainIds.delete(id) ? { ok: true, data: undefined } : { ok: false, code: 'TERMINAL_NOT_FOUND', message: `not found: ${id}` },
  );
  useClosingStore.setState({ ids: new Set() });
  useTerminalStore.setState({ sessions: [], hydrated: true, settled: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('用户关闭终端的 EXIT 动画期间,会话已被 main 删除', () => {
  it('面板关闭,不报「关闭终端失败」', async () => {
    const api = makeApi();
    renderHook(() => useDockReconciler(api as unknown as DockviewApi));
    h.mainIds.add('s1');
    act(() => useTerminalStore.getState().replaceSnapshot([session]));
    const panel = api.getPanel('terminal-s1');
    expect(panel).toBeDefined();

    // 用户点 ×:进入关闭动画
    act(() => panel!.api.close());
    // 动画结束前 agent terminal_kill:main 删除会话并推送快照
    h.mainIds.delete('s1');
    act(() => useTerminalStore.getState().replaceSnapshot([]));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXIT_DURATION_MS + 10);
    });

    expect(api.getPanel('terminal-s1')).toBeUndefined();
    expect(h.notifyError).not.toHaveBeenCalled();
  });
});
