// @vitest-environment jsdom
// BDD: editor-view-state-groups / 组搬到空闲面板换 id 时视图状态随之迁移(边界审计第 178 轮)
// r178a:启动恢复后 reconcileEditorGroupsWithDock 把没有面板的组搬到空闲编辑器面板(组换成面板的 id)时,
// 该组按组记的视图状态(含刚从会话回填的光标 / 滚动)应随组迁到新 id;现状被「组已不在 → 丢弃」清掉,该组光标回到第 1 行。
// 可达:编辑器会话与 dock 布局分别防抖写盘 —— 关掉组 editor:2 后又拆出 editor:3(或反之)时进程在两次写盘之间被杀,
// 重启后会话里是 editor:2、布局里是 editor:3 的面板。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));

import { editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { clearEditorViewStates, persistedEditorViewStateOf } from '../../panels/Editor/editor-view-state-cache';
import { hydrateEditorTabs, snapshotFromStores, type EditorSessionFsApi, type ExplorerSnapshot } from '../../lib/persist/explorer-persist';
import { reconcileEditorGroupsWithDock } from '../../shell/dock/editor-groups-dock-sync';

type EditorSession = NonNullable<ExplorerSnapshot['windows'][number]['editor']>;
function snapWith(editor: EditorSession): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: [] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [{ windowSeq: 0, workspace: { root: null }, explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } }, editor }],
  };
}
function fakeDock(ids: readonly string[]): DockviewApi {
  const panels = ids.map((id) => ({
    id,
    view: { contentComponent: 'editor' },
    api: { location: { type: 'grid' }, close: vi.fn() },
  }));
  return { panels, getPanel: (id: string) => panels.find((p) => p.id === id) } as unknown as DockviewApi;
}
const TEXT = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') + '\n';
const fs: EditorSessionFsApi = { readFile: vi.fn(async () => ({ ok: true as const, data: TEXT })) };
const SESSION: EditorSession = {
  openFilePaths: ['/w/a.ts', '/w/b.ts'],
  activePath: '/w/a.ts',
  groups: [
    { id: 'editor', openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' },
    { id: 'editor:2', openFilePaths: ['/w/b.ts'], activePath: '/w/b.ts' },
  ],
  activeGroup: 'editor',
  viewStates: [
    { path: '/w/a.ts', group: 'editor', selection: { anchor: 11, head: 11 }, topLine: 2 },
    { path: '/w/b.ts', group: 'editor:2', selection: { anchor: 77, head: 77 }, topLine: 9 },
  ],
};

beforeEach(() => {
  clearEditorViewStates();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
    viewRefs: new Map(),
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
    svgTextTabs: new Map(),
    groupMru: ['editor'],
  });
});

describe('组搬到空闲面板(换 id)时视图状态随组迁移', () => {
  it('对照:面板 id 与组 id 一致 → 该组回填的光标还在', async () => {
    await hydrateEditorTabs(snapWith(SESSION), fs);
    reconcileEditorGroupsWithDock(fakeDock(['editor', 'editor:2']));
    expect(persistedEditorViewStateOf('/w/b.ts', undefined, 'editor:2')?.selection).toEqual({ anchor: 77, head: 77 });
  });

  it('会话里的组 editor:2 没有面板、布局里有空闲面板 editor:3 → 组搬到 editor:3,回填的光标跟过去', async () => {
    await hydrateEditorTabs(snapWith(SESSION), fs);
    reconcileEditorGroupsWithDock(fakeDock(['editor', 'editor:3']));
    const s = useEditorStore.getState();
    expect(editorGroupsOf(s).map((g) => [g.id, g.tabIds])).toEqual([
      ['editor', ['/w/a.ts']],
      ['editor:3', ['/w/b.ts']],
    ]);
    expect(persistedEditorViewStateOf('/w/b.ts', undefined, 'editor:3')?.selection).toEqual({ anchor: 77, head: 77 });
    // 再写出的快照仍带这条(否则下次重启也丢)
    const written = snapshotFromStores().windows[0]!.editor!;
    expect(written.viewStates?.find((v) => v.path === '/w/b.ts')?.selection).toEqual({ anchor: 77, head: 77 });
  });
});
