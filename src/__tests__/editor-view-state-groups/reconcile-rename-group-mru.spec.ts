// @vitest-environment jsdom
// BDD: editor-view-state-groups / 组换 id 时组 MRU 原位换 id(边界审计第 179 轮)
// r179a:reconcileEditorGroupsWithDock 把没有面板的组搬到空闲编辑器面板(换 id)时,组 MRU(groupMru)里的旧 id 没有跟着换 →
// 该组在 MRU 里掉到末尾(关闭活动组后接替的组不对;再写出的会话也固化成错的顺序)。5ae4f37b9 只迁了视图状态。
import { beforeEach, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));

import { editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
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
const session = (groupMru: string[]): EditorSession => ({
  openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
  activePath: '/w/a.ts',
  groups: [
    { id: 'editor', openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' },
    { id: 'editor:2', openFilePaths: ['/w/b.ts'], activePath: '/w/b.ts' },
    { id: 'editor:4', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' },
  ],
  activeGroup: 'editor',
  groupMru,
});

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

it('会话组 MRU = [editor, editor:2, editor:4],editor:2 搬到空闲面板 editor:3 → 组 MRU 里原位换成 editor:3', async () => {
  await hydrateEditorTabs(snapWith(session(['editor', 'editor:2', 'editor:4'])), fs);
  expect(useEditorStore.getState().groupMru).toEqual(['editor', 'editor:2', 'editor:4']);
  reconcileEditorGroupsWithDock(fakeDock(['editor', 'editor:3', 'editor:4']));
  const s = useEditorStore.getState();
  expect(editorGroupsOf(s).map((g) => g.id)).toEqual(['editor', 'editor:3', 'editor:4']);
  // 现状:['editor', 'editor:4', 'editor:3']
  expect(s.groupMru).toEqual(['editor', 'editor:3', 'editor:4']);
  // 与默认顺序(活动组 + 其余按组顺序)相同 → 快照不写 groupMru(此前写出 ['editor', 'editor:4', 'editor:3'],把错的顺序固化)
  expect(snapshotFromStores().windows[0]!.editor!.groupMru).toBeUndefined();
});

it('对照:记录顺序本来就是 [editor, editor:4, editor:2] → 换 id 后 [editor, editor:4, editor:3]', async () => {
  await hydrateEditorTabs(snapWith(session(['editor', 'editor:4', 'editor:2'])), fs);
  reconcileEditorGroupsWithDock(fakeDock(['editor', 'editor:3', 'editor:4']));
  expect(useEditorStore.getState().groupMru).toEqual(['editor', 'editor:4', 'editor:3']);
});
