// @vitest-environment jsdom
// BDD: dock-reconciler-seen-prune / 重新加载窗口(Reload Window)后切换到另一工作区:该工作区里重载前就存在的用户终端
//   (main 侧 PTY 跨 renderer 重载存活,只是一直被工作区过滤隐藏)重新显示时不是「刚新建」,不得 setActive 抢走当前
//   活动面板(编辑器)。期望:切换后活动面板仍是编辑器,存量终端以非活动 tab 加入。
//   VSCode 依据:切换文件夹 / 重载窗口后恢复(revive)的终端不抢焦点,只有用户刚新建的终端获焦;Continuo 自身 R25 同一语义
//   (切回重现的终端不抢焦),此处仅因重载清空了「出现过」记录而失效。(边界审计第 361 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import type { DockviewApi } from 'dockview-react';
import type { TerminalSession } from '../../stores/terminal.store';

const h = vi.hoisted(() => ({
  sessions: [] as unknown[],
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    system: { windowId: 1 },
    terminal: {
      listSessions: () => Promise.resolve({ ok: true, data: { sessions: h.sessions } }),
      onSessionsChanged: () => () => {},
      remove: () => Promise.resolve({ ok: true }),
    },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';
import { __resetReconcilerForTest, useDockReconciler } from '../../shell/dock/DockReconciler';
import { TerminalSessionsSync } from '../../shell/dock/TerminalSessionsSync';
import { useTerminalStore } from '../../stores/terminal.store';
import { useWorkspaceStore } from '../../stores/workspace.store';

function userSession(id: string, workspaceRoot: string, createdAt: number): TerminalSession {
  return {
    id,
    title: 'zsh',
    cwd: workspaceRoot,
    originHint: 'user',
    createdAt,
    exitCode: null,
    ownerWindowId: 1,
    workspaceRoot,
  };
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('重载窗口后切换工作区:存量用户终端重新显示不抢焦点', () => {
  it('切到另一工作区后活动面板仍是编辑器', async () => {
    // renderer 重载 = 模块状态全新;main 仍持有本窗口两个工作区各一个用户终端(均早于本次布局恢复创建)
    __resetReconcilerForTest();
    useTerminalStore.setState({ sessions: [], hydrated: false, settled: false });
    useWorkspaceStore.setState({ root: '/proj-a', rootRestored: true });
    const restoreStartedAt = Date.now();
    h.sessions = [
      userSession('a1', '/proj-a', restoreStartedAt - 60_000),
      userSession('b1', '/proj-b', restoreStartedAt - 30_000),
    ];

    const dock = createDock();
    const api = dock.api as DockviewApi;
    api.layout(1600, 800, true);
    // 恢复出的布局:编辑器为活动面板
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });

    render(createElement(TerminalSessionsSync));
    renderHook(() => useDockReconciler(api, restoreStartedAt));
    await flushMicrotasks();
    expect(api.getPanel('terminal-a1')).toBeDefined();
    expect(api.activePanel?.id).toBe('editor');

    act(() => useWorkspaceStore.setState({ root: '/proj-b' }));
    await flushMicrotasks();

    expect(api.getPanel('terminal-b1')).toBeDefined();
    expect(api.activePanel?.id).toBe('editor');
    dock.dispose();
  });
});
