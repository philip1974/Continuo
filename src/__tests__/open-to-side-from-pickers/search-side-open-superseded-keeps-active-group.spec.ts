// @vitest-environment jsdom
// BDD: open-to-side-from-pickers / 搜索结果 ⌥ / ⌘ 单击在侧边打开(preserveFocus:活动编辑器组不变),读盘期间用户点了第三个组里的 tab(更晚的用户选择)→ 打开只在后台加入侧边组,
// 读完后不该把活动组还回发起时的组(那是过期信息:用户已切到别的组)。此前 openSearchMatchToSide 打开后无条件
// restoreActiveEditorGroup(activeBefore),把活动组从用户刚点的组抢回发起时的组。(边界审计第 231 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';

const m = vi.hoisted(() => ({ reads: [] as { path: string; release: () => void }[] }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: 'line1\nline2 hit\n' }) });
        }),
    },
  },
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { openSearchMatchToSide } from '@/panels/Search/search-store';
import type { SearchFileResult } from '@shared/workspace-search';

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
  dock.layout(1200, 600);
  setDockApi(dock.api);
  return dock.api;
}

afterEach(() => {
  setDockApi(null);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const st = () => useEditorStore.getState();
const file: SearchFileResult = {
  path: '/w/a.ts',
  relPath: 'a.ts',
  matches: [{ line: 2, column: 7, length: 3, preview: 'line2 hit', previewStart: 6, previewLength: 3 }],
};

describe('侧边打开搜索结果读盘期间用户切到别的组', () => {
  it('打开后台加入侧边组;活动组仍是用户后点的组', async () => {
    m.reads.length = 0;
    const x = createTab('/w/x.ts', 'x');
    useEditorStore.setState({
      tabs: [x],
      activeTabId: null,
      groups: [
        { id: 'editor', tabIds: [], activeTabId: null },
        { id: 'editor:2', tabIds: [], activeTabId: null },
        { id: 'editor:3', tabIds: [x.id], activeTabId: x.id },
      ],
      activeGroupId: 'editor',
      tabMru: new Map(),
      previewTabs: new Map(),
      mode: 'source',
    });
    const api = createDock();
    api.addPanel({ id: 'editor', component: 'editor', title: 'E1' });
    api.addPanel({ id: 'editor:2', component: 'editor', title: 'E2', position: { referencePanel: 'editor', direction: 'right' } });
    api.addPanel({ id: 'editor:3', component: 'editor', title: 'E3', position: { referencePanel: 'editor:2', direction: 'below' } });
    api.getPanel('editor')!.api.setActive();

    const opening = openSearchMatchToSide(file, 0, { preview: true, preserveFocus: true });
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    // 用户点第三个组里的 tab
    st().switchTab(x.id, { groupId: 'editor:3' });
    expect(st().activeGroupId).toBe('editor:3');
    m.reads[0]!.release();
    await opening;
    expect(st().activeGroupId).toBe('editor:3');
    expect(st().activeTabId).toBe(x.id);
  });
});
