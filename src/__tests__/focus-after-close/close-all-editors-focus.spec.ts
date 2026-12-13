// @vitest-environment jsdom
// BDD:「关闭所有编辑器 / 关闭所有编辑器组」后焦点交给活动编辑器组(组已空 → 空编辑器组根),不掉到 body;
// 焦点原在编辑器之外(Explorer / 终端)不动。同 EditorPanel closeTabs。见同目录 README 第 2 条。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: { readFile: vi.fn(), writeFile: vi.fn(), onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
    window: { close: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { createTab, editorGroupIdsOf, useEditorStore } from '@/stores/editor.store';
import { closeAllEditors } from '@/panels/Editor/editor-commands';
import { setDockApi } from '@/shell/dock/dock-api-ref';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const st = () => useEditorStore.getState();

/** 真实 dockview;编辑器组面板内容 = 编辑器面板根(data-editor-panel-root,tabIndex=-1),其它面板放一个 textarea。 */
function createDock(): DockviewApi {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: (opts) => {
      const element = document.createElement('div');
      if (opts.name === 'editor') {
        const root = document.createElement('div');
        root.tabIndex = -1;
        root.setAttribute('data-editor-panel-root', '');
        root.dataset.editorGroupId = opts.id;
        element.appendChild(root);
      } else {
        const editable = document.createElement('textarea');
        editable.dataset.panel = opts.id;
        element.appendChild(editable);
      }
      return { element, init: () => {} };
    },
  });
  return dock.api;
}

const rootOf = (groupId: string) => document.querySelector<HTMLElement>(`[data-editor-group-id="${groupId}"]`)!;

/** 编辑器组 editor:a.ts b.ts;editor:2:c.ts(活动组)。dock 里左右两组。 */
function setup(): DockviewApi {
  const api = createDock();
  api.addPanel({ id: 'editor', component: 'editor' });
  api.addPanel({ id: 'editor:2', component: 'editor', position: { referencePanel: 'editor', direction: 'right' } });
  setDockApi(api);
  st().openTab(createTab('/w/a.ts', '/w/a.ts'));
  st().openTab(createTab('/w/b.ts', '/w/b.ts'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab('/w/c.ts', '/w/c.ts'));
  return api;
}

let api: DockviewApi | null = null;

beforeEach(() => {
  setDockApi(null);
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
    viewRefs: new Map(),
  });
});

afterEach(() => {
  setDockApi(null);
  api?.dispose();
  api = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('全部关闭后的焦点', () => {
  it('焦点在编辑器组里 → 关闭所有编辑器组后,留下的空编辑器组获焦(不掉到 body)', async () => {
    api = setup();
    rootOf('editor').focus();
    await closeAllEditors(true);
    expect(editorGroupIdsOf(st())).toEqual(['editor:2']);
    // 同 editor-groups-dock-sync:被移除的编辑器组随后从 dock 摘下,焦点随之丢失
    api.removePanel(api.getPanel('editor')!);
    await vi.waitFor(() => expect(document.activeElement).toBe(rootOf('editor:2')));
  });

  it('焦点已丢失(body)→ 关闭所有编辑器后空的活动编辑器组获焦', async () => {
    api = setup();
    (document.activeElement as HTMLElement | null)?.blur();
    await closeAllEditors(false);
    const gid = st().activeGroupId;
    await vi.waitFor(() => expect(document.activeElement).toBe(rootOf(gid)));
  });

  it('留下的编辑器组所在 dock 组正显示终端 → 焦点交给终端,不切走它', async () => {
    api = setup();
    // 左组:编辑器组 editor 与终端叠放、正显示终端
    api.addPanel({ id: 'term', component: 'terminal', position: { referencePanel: 'editor', direction: 'within' } });
    rootOf('editor:2').focus();
    // 活动编辑器组 editor:2 里的编辑器全部关闭后该组移除,活动组回落到 editor(最近使用)
    st().closeTab('/w/c.ts', 'editor:2');
    rootOf('editor:2').focus();
    await closeAllEditors(true);
    expect(editorGroupIdsOf(st())).toEqual(['editor']);
    await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('textarea[data-panel="term"]')));
    expect(api.getPanel('editor')!.group.activePanel?.id).toBe('term');
  });

  it('焦点在编辑器之外(Explorer)→ 不动焦点', async () => {
    api = setup();
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    outside.focus();
    await closeAllEditors(true);
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(outside);
  });
});
