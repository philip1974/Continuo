// @vitest-environment jsdom
// BDD: popout-open-target / 活动编辑器组在 popout 子窗,用户在主窗常驻打开 c.ts(读盘慢),读盘期间又在主窗编辑器组点了 b.ts 的 tab(更晚的用户选择)→
// c.ts 只后台加入,但仍该落在发起打开的主窗(主窗的编辑器组),不该落进子窗里的组(VSCode:按发起时获焦窗口的编辑器区取组;被超越的打开不换窗口)。(边界审计第 233 轮)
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
const st = () => useEditorStore.getState();
const ids = (groupId: string): string[] => groupTabsOf(st(), groupId).map((t) => t.id);

function popOut(panel: IDockviewPanel): void {
  const doc = document.implementation.createHTMLDocument('child');
  const win = Object.assign(new EventTarget(), { focus: vi.fn(), document: doc });
  (panel.group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => win };
}

/** 编辑器组 editor(开着 a.ts)在 popout 子窗且是活动组;主窗另有编辑器组 editor:2(开着 b.ts)。 */
function editorGroupInPopout(): DockviewApi {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  mru = trackGroupMru(dock.api);
  const api = dock.api;
  st().openTab(createTab(A, 'disk a'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab(B, 'disk b'), { groupId: 'editor:2' });
  api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor' });
  const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor', position: { direction: 'right' } });
  popOut(editor);
  editor.api.setActive();
  st().setActiveGroup('editor');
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

describe('活动编辑器组在 popout 子窗时,从主窗打开被超越', () => {
  it('后台加入落在主窗的编辑器组,不落进子窗', async () => {
    editorGroupInPopout();
    const opening = openFileByPath(C, deps, { preview: false });
    await vi.waitFor(() => expect(reads.map((r) => r.path)).toEqual([C]));
    // 用户在主窗编辑器组点 b.ts 的 tab
    st().switchTab(B, { groupId: 'editor:2' });
    reads[0]!.release();
    expect((await opening).ok).toBe(true);
    expect(st().activeGroupId).toBe('editor:2');
    expect(st().activeTabId).toBe(B);
    expect(ids('editor')).toEqual([A]);
    expect(ids('editor:2')).toEqual([B, C]);
  });
});
