// @vitest-environment jsdom
// BDD: popout-open-target / 编辑器组 editor 在 popout 子窗,主窗有编辑器组 editor:2(活动,开着 b.ts)与 editor:3(开着 e.ts)。用户在主窗常驻打开 c.ts(读盘慢),
// 读盘期间关掉主窗的 editor:2,再在子窗里拆分出新组(组号复用最小空号,又叫 editor:2,但在子窗),然后点子窗里 a.ts 的 tab:c.ts 被超越只后台加入,
// 仍该落在发起打开的主窗(此刻主窗还有 editor:3),不该因为子窗里的新组碰巧复用了发起时那个组的号就落进子窗 —— 发起时的组已被关闭,同 ef168243c
// 「发起时的组已不存在也按发起窗口重新取组」(VSCode:编辑器组 id 单调递增不复用,从主窗打开的文件落在主窗;被超越的打开不换窗口)。(边界审计第 236 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi, type IDockviewPanel } from 'dockview-react';
import { markDockLayoutRestored, setDockApi } from '@/shell/dock/dock-api-ref';
import { trackGroupMru } from '@/shell/dock/group-mru';
import { createTab, groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { openFileByPath, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let mru: { dispose(): void } | null = null;
const reads: { path: string; release: () => void }[] = [];
const deps = {
  fs: {
    readFile: vi.fn(
      (p: string) =>
        new Promise((resolve) => {
          reads.push({ path: p, release: () => resolve({ ok: true, data: `disk ${p}` }) });
        }),
    ),
    writeFile: vi.fn(),
  },
} as unknown as EditorFileDeps;

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const E = '/w/e.ts';
const st = () => useEditorStore.getState();
const ids = (groupId: string): string[] => groupTabsOf(st(), groupId).map((t) => t.id);
const childDoc = document.implementation.createHTMLDocument('child');
const childWin = Object.assign(new EventTarget(), { focus: vi.fn(), document: childDoc });

function popOut(panel: IDockviewPanel): void {
  (panel.group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => childWin };
}

/** 编辑器组 editor(开着 a.ts)在 popout 子窗;主窗编辑器组 editor:2(开着 b.ts,活动)与 editor:3(开着 e.ts)。 */
function setup(): { api: DockviewApi; popoutPanel: IDockviewPanel } {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  mru = trackGroupMru(dock.api);
  const api = dock.api;
  st().openTab(createTab(A, 'disk a'));
  st().splitGroup('editor', 'editor:3', null);
  st().openTab(createTab(E, 'disk e'), { groupId: 'editor:3' });
  st().splitGroup('editor:3', 'editor:2', null);
  st().openTab(createTab(B, 'disk b'), { groupId: 'editor:2' });
  api.addPanel({ id: 'editor:3', component: 'editor', title: 'Editor' });
  const main = api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor', position: { direction: 'below' } });
  const popoutPanel = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor', position: { direction: 'right' } });
  popOut(popoutPanel);
  main.api.setActive();
  st().setActiveGroup('editor:2');
  setDockApi(api);
  markDockLayoutRestored(api);
  return { api, popoutPanel };
}

beforeEach(() => {
  reads.length = 0;
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
    viewRefs: new Map(),
  });
});

afterEach(() => {
  mru?.dispose();
  mru = null;
  setDockApi(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('发起打开时的主窗编辑器组读盘期间被关闭,子窗里新拆出的组复用了它的组号', () => {
  it('被超越的 c.ts 后台加入主窗仍在的编辑器组,不落进子窗里同号的新组', async () => {
    const { api, popoutPanel } = setup();
    const openingC = openFileByPath(C, deps, { preview: false });
    await vi.waitFor(() => expect(reads.map((r) => r.path)).toEqual([C]));
    // 用户关掉主窗的编辑器组 editor:2
    st().removeGroup('editor:2', 'none');
    api.removePanel(api.getPanel('editor:2')!);
    // 用户在子窗里把编辑器组 editor 向右拆分:新组取最小空号 editor:2,位于子窗
    expect(st().splitGroup('editor', 'editor:2', null)).toBe(true);
    const split = api.addPanel({
      id: 'editor:2',
      component: 'editor',
      title: 'Editor',
      position: { referenceGroup: popoutPanel.group, direction: 'right' },
    });
    popOut(split);
    // 用户点子窗里 a.ts 的 tab
    st().switchTab(A, { groupId: 'editor' });
    popoutPanel.api.setActive();
    reads[0]!.release();
    expect((await openingC).ok).toBe(true);
    expect(st().activeTabId).toBe(A);
    expect(ids('editor:2')).toEqual([]);
    expect(ids('editor:3')).toEqual([E, C]);
  });
});
