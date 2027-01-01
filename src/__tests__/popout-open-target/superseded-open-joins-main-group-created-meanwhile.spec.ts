// @vitest-environment jsdom
// BDD: popout-open-target / 唯一的编辑器组在 popout 子窗(主窗没有编辑器组),用户在主窗先常驻打开 c.ts(读盘慢),读盘期间又在主窗打开 d.ts:
// d.ts 是最新选择,在主窗新建编辑器组并在那里打开;c.ts 被超越只后台加入,但仍该落在发起打开的主窗(此刻主窗已有编辑器组),不该落进子窗里的组
// —— 同一窗口里连续打开的两个文件被拆进两个窗口(VSCode:主窗编辑器区总有组,从主窗打开的文件都落在主窗;被超越的打开不换窗口)。(边界审计第 234 轮)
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
const C = '/w/c.ts';
const D = '/w/d.ts';
const st = () => useEditorStore.getState();
const ids = (groupId: string): string[] => groupTabsOf(st(), groupId).map((t) => t.id);

function popOut(panel: IDockviewPanel): void {
  const doc = document.implementation.createHTMLDocument('child');
  const win = Object.assign(new EventTarget(), { focus: vi.fn(), document: doc });
  (panel.group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => win };
}

/** 唯一的编辑器组 editor(开着 a.ts)在 popout 子窗且是活动组;主窗只有一个终端面板。 */
function onlyEditorGroupInPopout(): DockviewApi {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  mru = trackGroupMru(dock.api);
  const api = dock.api;
  st().openTab(createTab(A, 'disk a'));
  api.addPanel({ id: 'terminal', component: 'terminal', title: 'Terminal' });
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

describe('主窗没有编辑器组、活动组在 popout 子窗时,从主窗连续打开两个文件', () => {
  it('被超越的 c.ts 后台加入主窗新建的编辑器组,不落进子窗', async () => {
    onlyEditorGroupInPopout();
    const openingC = openFileByPath(C, deps, { preview: false });
    const openingD = openFileByPath(D, deps, { preview: false });
    await vi.waitFor(() => expect(reads.map((r) => r.path)).toEqual([C, D]));
    reads[1]!.release();
    expect((await openingD).ok).toBe(true);
    const mainGroup = st().activeGroupId;
    expect(mainGroup).not.toBe('editor');
    expect(ids(mainGroup)).toEqual([D]);
    reads[0]!.release();
    expect((await openingC).ok).toBe(true);
    expect(st().activeGroupId).toBe(mainGroup);
    expect(st().activeTabId).toBe(D);
    expect(ids('editor')).toEqual([A]);
    expect(ids(mainGroup)).toEqual([D, C]);
  });
});
