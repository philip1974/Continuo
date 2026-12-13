// @vitest-environment jsdom
// BDD:程序 / agent 来源「加面板不抢激活」时保持用户的最大化组 —— agent 新建终端、agent 驱动的调试停下自动打开调试视图,
// 不把用户最大化的编辑器组 / ⇧⌘Enter 放大的终端退出最大化(VSCode 扩展 createTerminal 不 show 时不动布局;openOnDebugBreak
// 只在侧栏打开调试视图)。用户来源的调试停下照旧。见同目录 README 第 9 条。
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';

vi.mock('@/notifications/notify', () => ({
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('@/plugins/co-app', () => ({
  coApp: { panels: { get: (type: string) => (type === 'debug' ? { title: 'Run and Debug' } : undefined) } },
}));

import { reconcileTerminalPanels, __resetReconcilerForTest } from '@/shell/dock/DockReconciler';
import { revealPanelOfTypeWithoutFocus } from '@/shell/dock/dock-panel-actions';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackPopoutDocuments } from '@/shell/dock/popout-documents';
import { isRestoringMaximizedGroup } from '@/shell/dock/wrap-panel-close';
import { makeSession } from '../dock-reconciler-windowid-filter/fixtures';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function createDock(): DockviewApi {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  dock.api.layout(1600, 800, true);
  return dock.api;
}

/** 编辑器 + 右侧一个用户终端。 */
function editorAndUserTerminal(): DockviewApi {
  const api = createDock();
  api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  api.addPanel({
    id: 'terminal-u0',
    component: 'x',
    title: 'u0',
    params: { sessionId: 'u0', originHint: 'user' },
    position: { referencePanel: 'editor', direction: 'right' },
  });
  return api;
}

const maximizedPanelIds = (api: DockviewApi): string[] =>
  api.groups.filter((g) => g.api.isMaximized()).flatMap((g) => g.panels.map((p) => p.id));

beforeEach(() => {
  __resetReconcilerForTest();
});

afterEach(() => {
  setDockApi(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('agent 新建终端不退出用户的最大化', () => {
  it('编辑器组最大化时 agent 新建终端(向右分屏出新组)→ 编辑器组仍最大化、仍是活动面板', () => {
    const api = editorAndUserTerminal();
    api.getPanel('editor')!.api.setActive();
    api.maximizeGroup(api.getPanel('editor')!);
    const user = makeSession('u0', { createdAt: 1 });

    reconcileTerminalPanels(api, {
      previousSessions: [user],
      nextSessions: [user, makeSession('a0', { originHint: 'agent', createdAt: 2 })],
    });

    expect(api.getPanel('terminal-a0')).toBeTruthy();
    expect(api.hasMaximizedGroup()).toBe(true);
    expect(maximizedPanelIds(api)).toEqual(['editor']);
    expect(api.activePanel?.id).toBe('editor');
  });

  it('用户 ⇧⌘Enter 放大自己的终端后 agent 新建终端(作为 tab 加进 agent 组 / 分屏)→ 用户终端仍放大', () => {
    const api = editorAndUserTerminal();
    api.getPanel('terminal-u0')!.api.setActive();
    api.maximizeGroup(api.getPanel('terminal-u0')!);
    const user = makeSession('u0', { createdAt: 1 });
    const a0 = makeSession('a0', { originHint: 'agent', createdAt: 2 });

    reconcileTerminalPanels(api, { previousSessions: [user], nextSessions: [user, a0] });
    expect(maximizedPanelIds(api)).toEqual(['terminal-u0']);
    // 第二个 agent 终端作为 tab 加进第一个 agent 终端的组(别的组,不分屏)
    reconcileTerminalPanels(api, {
      previousSessions: [user, a0],
      nextSessions: [user, a0, makeSession('a1', { originHint: 'agent', createdAt: 3 })],
    });

    expect(api.getPanel('terminal-a1')!.group).toBe(api.getPanel('terminal-a0')!.group);
    expect(maximizedPanelIds(api)).toEqual(['terminal-u0']);
    expect(api.activePanel?.id).toBe('terminal-u0');
  });

  it('加入期间 dockview 暂时退出最大化的事件可被识别(DockShell 不据此把焦点拉回终端),结束后不再标记', () => {
    const api = editorAndUserTerminal();
    api.getPanel('terminal-u0')!.api.setActive();
    api.maximizeGroup(api.getPanel('terminal-u0')!);
    const exits: boolean[] = [];
    const sub = api.onDidMaximizedGroupChange((e) => {
      if (!e.isMaximized) exits.push(isRestoringMaximizedGroup());
    });
    const user = makeSession('u0', { createdAt: 1 });

    reconcileTerminalPanels(api, {
      previousSessions: [user],
      nextSessions: [user, makeSession('a0', { originHint: 'agent', createdAt: 2 })],
    });
    sub.dispose();

    expect(exits.length).toBeGreaterThan(0);
    expect(exits.every(Boolean)).toBe(true);
    expect(isRestoringMaximizedGroup()).toBe(false);
  });

  it('没有最大化的组 → 加入后也不最大化任何组', () => {
    const api = editorAndUserTerminal();
    const user = makeSession('u0', { createdAt: 1 });
    reconcileTerminalPanels(api, {
      previousSessions: [user],
      nextSessions: [user, makeSession('a0', { originHint: 'agent', createdAt: 2 })],
    });
    expect(api.hasMaximizedGroup()).toBe(false);
  });
});

describe('停下时自动打开调试视图', () => {
  it('agent 引起的停下(keepFocusedVisible):编辑器组最大化时新建调试视图 → 编辑器组仍最大化', () => {
    const api = editorAndUserTerminal();
    setDockApi(api);
    api.getPanel('editor')!.api.setActive();
    api.maximizeGroup(api.getPanel('editor')!);

    revealPanelOfTypeWithoutFocus('debug', { keepFocusedVisible: true });

    expect(api.getPanel('debug')).toBeTruthy();
    expect(maximizedPanelIds(api)).toEqual(['editor']);
    expect(api.activePanel?.id).toBe('editor');
  });

  it('agent 引起的停下:焦点在 popout 子窗里与调试视图同组的面板(主窗焦点残留在 body)→ 按获焦窗口判断,不切到调试视图', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const childDoc = frame.contentDocument!;
    const content = (doc: Document) => {
      const element = doc.createElement('div');
      element.append(doc.createElement('textarea'));
      doc.body.append(element);
      return { element };
    };
    const openPanel = vi.fn();
    const group = { activePanel: undefined as unknown, model: { openPanel } };
    const typingPanel = { group, view: { contentComponent: 'editor', content: content(childDoc) } };
    const debugPanel = { group, view: { contentComponent: 'debug', content: content(childDoc) } };
    group.activePanel = typingPanel;
    const popouts = trackPopoutDocuments({
      groups: [
        {
          api: {
            location: { type: 'popout', getWindow: () => frame.contentWindow },
            onDidLocationChange: () => ({ dispose: () => undefined }),
          },
        },
      ],
      onDidAddGroup: () => ({ dispose: () => undefined }),
      onDidRemoveGroup: () => ({ dispose: () => undefined }),
    } as never);
    setDockApi({ panels: [typingPanel, debugPanel] } as never);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(childDoc, 'hasFocus').mockReturnValue(true);
    typingPanel.view.content.element.querySelector('textarea')!.focus();
    (document.activeElement as HTMLElement | null)?.blur();

    revealPanelOfTypeWithoutFocus('debug', { keepFocusedVisible: true });
    popouts.dispose();
    frame.remove();

    expect(openPanel).not.toHaveBeenCalled();
  });

  // 第 278 轮 B1(F4 显示被关掉的搜索视图同一入口):VSCode openView 不聚焦也切换侧栏显示的视图
  it('新建的视图落进原活动面板所在的侧栏组 → 在组里切到它(可见),不被还原的原活动面板压在后面', () => {
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
    api.addPanel({ id: 'search', component: 'search', title: 'Search', position: { referencePanel: 'editor', direction: 'left' } });
    setDockApi(api);
    api.getPanel('search')!.api.setActive();

    revealPanelOfTypeWithoutFocus('debug');

    const debug = api.getPanel('debug')!;
    expect(debug.group).toBe(api.getPanel('search')!.group);
    expect(debug.group.activePanel).toBe(debug);
  });

  it('用户自己的调试操作引起的停下:行为不变(调试视图新建后退出最大化,可见)', () => {
    const api = editorAndUserTerminal();
    setDockApi(api);
    api.getPanel('editor')!.api.setActive();
    api.maximizeGroup(api.getPanel('editor')!);

    revealPanelOfTypeWithoutFocus('debug');

    expect(api.getPanel('debug')).toBeTruthy();
    expect(api.hasMaximizedGroup()).toBe(false);
  });
});
