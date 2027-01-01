// @vitest-environment jsdom
// 剥离终端后的 popout / floating 布局能被真实 dockview fromJSON 恢复。见 ./README.md。
import { describe, it, expect, vi, afterEach } from 'vitest';
import { DockviewComponent, type SerializedDockview } from 'dockview-react';
import { stripTerminalPanelsFromLayout } from '@/shell/dock/strip-terminal-layout';
import { __resetReconcilerForTest, reconcileTerminalPanels } from '@/shell/dock/DockReconciler';
import { panelIdFor } from '@/shell/dock/terminal-panel-id';
import { makeSession } from '../dock-reconciler-windowid-filter/fixtures';

// jsdom 无 ResizeObserver,dockview 构造时需要;布局尺寸与本规范无关,给空实现。
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const createDock = () => {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  return new DockviewComponent(container, {
    createComponent: () => ({
      element: document.createElement('div'),
      init: () => {},
    }),
  });
};

// 「+」开终端(与 editor 同组)后弹出 editor:grid 的引用组只剩终端,editor 在 popout。
const savedWithPopout = {
  grid: {
    root: {
      type: 'branch',
      size: 800,
      data: [{ type: 'leaf', size: 1200, data: { id: '1', views: ['term-1'], activeView: 'term-1' } }],
    },
    width: 1200,
    height: 800,
    orientation: 'HORIZONTAL',
  },
  panels: {
    editor: { id: 'editor', contentComponent: 'editor', title: 'Editor' },
    'term-1': { id: 'term-1', contentComponent: 'terminal', title: 'Terminal' },
  },
  activeGroup: '1',
  popoutGroups: [
    {
      data: { id: '2', views: ['editor'], activeView: 'editor' },
      gridReferenceGroup: '1',
      position: { top: 0, left: 0, width: 600, height: 400 },
      url: 'popout.html?popout=1',
    },
  ],
} as unknown as SerializedDockview;

describe('剥离终端后的布局交给真实 dockview fromJSON 恢复', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('popout:引用组随布局恢复,弹窗被拦截时 editor 回落到该引用组(锚点有效)', async () => {
    const stripped = stripTerminalPanelsFromLayout(savedWithPopout);
    expect(stripped).not.toBeNull();
    // jsdom 无法真开窗口:模拟弹窗被拦截,dockview 会把 popout 组的面板挪回 gridReferenceGroup。
    vi.spyOn(window, 'open').mockReturnValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dock = createDock();
    vi.useFakeTimers();
    try {
      expect(() => dock.fromJSON(stripped!)).not.toThrow();
      expect(dock.getPanel('1')).toBeDefined();
      expect(dock.getGroupPanel('term-1')).toBeUndefined();
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }
    await dock.popoutRestorationPromise;
    await Promise.resolve();
    expect(dock.getGroupPanel('editor')?.group.id).toBe('1');
  });

  it('重载:编辑器组 [editor|t0] + 右侧拆分 [t1](活动组是 t1 的组)→ 恢复 + 重建终端后布局同重载前,再重载稳定', () => {
    __resetReconcilerForTest();
    const sessions = [makeSession('t0', { createdAt: 1 }), makeSession('t1', { createdAt: 2 })];
    const term = (id: string) => ({ id: panelIdFor(id), component: 'terminal', title: id, params: { sessionId: id } });
    const before = createDock();
    before.layout(1000, 600, true);
    before.addPanel({ id: 'editor', component: 'editor', title: 'README.md' });
    before.addPanel({ ...term('t0'), position: { referencePanel: 'editor', direction: 'within' } });
    before.addPanel({ ...term('t1'), position: { referencePanel: panelIdFor('t0'), direction: 'right' } });
    before.getGroupPanel(panelIdFor('t1'))!.api.setActive();

    /** 网格从左到右每组的面板 id(按 DOM 顺序)。 */
    const columns = (dock: DockviewComponent) =>
      [...dock.groups]
        .sort((a, b) => (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .map((g) => g.panels.map((p) => p.id));
    const expected = [['editor', panelIdFor('t0')], [panelIdFor('t1')]];
    expect(columns(before)).toEqual(expected);

    let saved = before.toJSON();
    for (let reload = 0; reload < 2; reload++) {
      const dock = createDock();
      dock.layout(1000, 600, true);
      dock.fromJSON(stripTerminalPanelsFromLayout(saved)!);
      reconcileTerminalPanels(dock.api, { previousSessions: [], nextSessions: sessions, hydrate: true });
      expect(columns(dock)).toEqual(expected);
      saved = dock.toJSON();
    }
  });

  it('floating:grid 剪空后 editor 仍在浮动组中恢复', () => {
    const saved = {
      ...savedWithPopout,
      popoutGroups: undefined,
      floatingGroups: [
        {
          data: { id: '2', views: ['editor'], activeView: 'editor' },
          position: { top: 10, left: 10, width: 400, height: 300 },
        },
      ],
    } as unknown as SerializedDockview;
    const stripped = stripTerminalPanelsFromLayout(saved);
    expect(stripped).not.toBeNull();
    const dock = createDock();
    expect(() => dock.fromJSON(stripped!)).not.toThrow();
    const editor = dock.getGroupPanel('editor');
    expect(editor?.group.api.location.type).toBe('floating');
    expect(dock.getGroupPanel('term-1')).toBeUndefined();
  });

  // 手改 / 旧版写坏的布局:组里列了 panels 表里没有的 view(fromJSON 读 panels[id] 为 undefined 抛错)、同一 view 列在
  // 两个组(同 id 建两个 panel)→ 此前整份布局恢复失败、走默认布局并报错。只丢坏的 view,其余照常恢复。
  it('悬空 / 重复的 view(无终端时同样)→ 只丢这些 view,其余布局照常恢复', () => {
    const saved = {
      grid: {
        root: {
          type: 'branch',
          size: 800,
          data: [
            { type: 'leaf', size: 600, data: { id: '1', views: ['a', 'ghost', 'b'], activeView: 'ghost' } },
            { type: 'leaf', size: 600, data: { id: '2', views: ['b', 'c'], activeView: 'b' } },
            { type: 'leaf', size: 600, data: { id: '3', views: ['ghost'], activeView: 'ghost' } },
          ],
        },
        width: 1800,
        height: 800,
        orientation: 'HORIZONTAL',
      },
      panels: {
        a: { id: 'a', contentComponent: 'editor', title: 'A' },
        b: { id: 'b', contentComponent: 'editor', title: 'B' },
        c: { id: 'c', contentComponent: 'editor', title: 'C' },
      },
      activeGroup: '3',
    } as unknown as SerializedDockview;
    const stripped = stripTerminalPanelsFromLayout(saved);
    expect(stripped).not.toBeNull();
    const dock = createDock();
    expect(() => dock.fromJSON(stripped!)).not.toThrow();
    expect(dock.panels.map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
    expect(dock.getGroupPanel('a')?.group.id).toBe('1');
    expect(dock.getGroupPanel('b')?.group.id).toBe('1');
    expect(dock.getGroupPanel('c')?.group.id).toBe('2');
    expect(dock.groups.map((g) => g.id).sort()).toEqual(['1', '2']);
  });
});
