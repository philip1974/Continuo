// @vitest-environment jsdom
// BDD: popout-open-target / 编辑器组 editor 在 popout 子窗,主窗编辑器组 editor:3 是活动组。用户在主窗常驻打开 c.ts(读盘慢),读盘期间关掉主窗的 editor:3、
// 在主窗打开 d.ts(主窗新建编辑器组 editor:2),再点子窗里 a.ts 的 tab:c.ts 被超越只后台加入,但仍该落在发起打开的主窗(此刻主窗已有 editor:2),
// 不该因发起时的组已关闭就退回此刻在子窗的活动组 —— 同 d350d667c「加入那一刻再按发起窗口取组」(VSCode:从主窗打开的文件落在主窗;被超越的打开不换窗口)。(边界审计第 235 轮)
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
const D = '/w/d.ts';
const st = () => useEditorStore.getState();
const ids = (groupId: string): string[] => groupTabsOf(st(), groupId).map((t) => t.id);

function popOut(panel: IDockviewPanel): void {
  const doc = document.implementation.createHTMLDocument('child');
  const win = Object.assign(new EventTarget(), { focus: vi.fn(), document: doc });
  (panel.group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => win };
}

/** 编辑器组 editor(开着 a.ts)在 popout 子窗;主窗编辑器组 editor:3(开着 b.ts)是活动组。 */
function mainGroupActive(): DockviewApi {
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
  st().openTab(createTab(B, 'disk b'), { groupId: 'editor:3' });
  const main = api.addPanel({ id: 'editor:3', component: 'editor', title: 'Editor' });
  const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor', position: { direction: 'right' } });
  popOut(editor);
  main.api.setActive();
  st().setActiveGroup('editor:3');
  setDockApi(api);
  markDockLayoutRestored(api);
  return api;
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

describe('发起打开时的主窗编辑器组在读盘期间被关闭', () => {
  it('被超越的 c.ts 后台加入主窗此刻的编辑器组,不落进子窗', async () => {
    const api = mainGroupActive();
    const openingC = openFileByPath(C, deps, { preview: false });
    await vi.waitFor(() => expect(reads.map((r) => r.path)).toEqual([C]));
    // 用户关掉主窗的编辑器组 editor:3
    st().removeGroup('editor:3', 'none');
    api.removePanel(api.getPanel('editor:3')!);
    // 在主窗打开 d.ts:主窗新建编辑器组
    const openingD = openFileByPath(D, deps, { preview: false });
    await vi.waitFor(() => expect(reads.map((r) => r.path)).toEqual([C, D]));
    reads[1]!.release();
    expect((await openingD).ok).toBe(true);
    const mainGroup = st().activeGroupId;
    expect(mainGroup).not.toBe('editor');
    expect(ids(mainGroup)).toEqual([D]);
    // 用户点子窗里 a.ts 的 tab
    st().switchTab(A, { groupId: 'editor' });
    reads[0]!.release();
    expect((await openingC).ok).toBe(true);
    expect(st().activeGroupId).toBe('editor');
    expect(st().activeTabId).toBe(A);
    expect(ids('editor')).toEqual([A]);
    expect(ids(mainGroup)).toEqual([D, C]);
  });
});
