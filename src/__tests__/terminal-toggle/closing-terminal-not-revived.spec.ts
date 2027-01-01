// @vitest-environment jsdom
// BDD: terminal-toggle / 终端会话刚被删除(agent terminal_kill、shell 以 0 退出被自动关闭)、面板还在关闭动画里时按 ⌃` 切换终端:
// 不得把这个正在关闭的面板「复活」—— 否则留下一个会话已不存在(或已退出、输入已关)的死面板,永远不会再被收走。期望:
// 关闭照常完成,面板消失(VSCode:被 kill / 退出的终端实例已 dispose,toggleTerminal 取不到它,改为显示其它终端 / 新建)。(边界审计第 250 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

const mocks = vi.hoisted(() => ({ createUserTerminal: vi.fn(async () => null) }));
vi.mock('@/shell/dock/create-user-terminal', () => ({
  createUserTerminal: mocks.createUserTerminal,
  terminalColorFgBg: () => '15;0',
}));
vi.mock('@/notifications/notify', () => ({
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn(), warn: vi.fn() },
}));

import { reconcileTerminalPanels, __resetReconcilerForTest } from '@/shell/dock/DockReconciler';
import { wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { toggleTerminal } from '@/shell/dock/toggle-terminal';
import { focusAdjacentTerminal } from '@/shell/dock/terminal-focus-cycle';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';
import { useClosingStore } from '@/stores/closing.store';
import { useEditorStore } from '@/stores/editor.store';
import type { TerminalSession } from '@/stores/terminal.store';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const session = (id: string, over: Partial<TerminalSession> = {}): TerminalSession => ({
  id,
  title: id,
  cwd: '/w',
  originHint: 'user',
  createdAt: 1,
  exitCode: null,
  ownerWindowId: 1,
  ...over,
});

let api: DockviewApi;

beforeEach(() => {
  vi.useFakeTimers();
  __resetReconcilerForTest();
  useEditorStore.setState({ activeGroupId: 'editor' });
  api = createDock().api as DockviewApi;
  api.layout(1600, 800, true);
  api.onDidAddPanel((p) => wrapPanelClose(p));
  api.onDidRemovePanel((p) => useClosingStore.getState().unmark(p.id));
  setDockApi(api);
  const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
  const el = document.createElement('div');
  el.tabIndex = 0;
  editor.view.content.element.appendChild(el);
});

afterEach(() => {
  setDockApi(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('⌃` 不复活正在关闭的终端面板', () => {
  it('agent 删掉会话后、关闭动画中按 ⌃`:面板照常移除', async () => {
    const t = [session('t1')];
    reconcileTerminalPanels(api, { previousSessions: [], nextSessions: t });
    api.getPanel('editor')!.api.setActive();
    (api.getPanel('editor')!.view.content.element.firstChild as HTMLElement).focus();
    // agent terminal_kill:会话从快照消失 → reconciler 开始关闭面板(EXIT 动画)
    reconcileTerminalPanels(api, { previousSessions: t, nextSessions: [] });
    await toggleTerminal();
    await vi.advanceTimersByTimeAsync(EXIT_DURATION_MS * 3);
    expect(api.getPanel('terminal-t1')).toBeUndefined();
  });

  it('shell 以 0 退出被自动关闭、动画中按 ⌃`:面板照常移除', async () => {
    const t = [session('t1')];
    reconcileTerminalPanels(api, { previousSessions: [], nextSessions: t });
    api.getPanel('editor')!.api.setActive();
    (api.getPanel('editor')!.view.content.element.firstChild as HTMLElement).focus();
    reconcileTerminalPanels(api, { previousSessions: t, nextSessions: [session('t1', { exitCode: 0 })] });
    await toggleTerminal();
    await vi.advanceTimersByTimeAsync(EXIT_DURATION_MS * 3);
    expect(api.getPanel('terminal-t1')).toBeUndefined();
  });

  it('兄弟入口:下一个终端(focusNext)轮到正在关闭的面板时同样不复活它', async () => {
    const t = [session('t1', { createdAt: 1 }), session('t2', { createdAt: 2 })];
    reconcileTerminalPanels(api, { previousSessions: [], nextSessions: t });
    api.getPanel('terminal-t2')!.api.setActive();
    // agent 删掉 t1:关闭动画中用户在 t2 里按「下一个终端」
    reconcileTerminalPanels(api, { previousSessions: t, nextSessions: [t[1]!] });
    focusAdjacentTerminal(1);
    await vi.advanceTimersByTimeAsync(EXIT_DURATION_MS * 3);
    expect(api.getPanel('terminal-t1')).toBeUndefined();
  });
});
