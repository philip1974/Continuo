// @vitest-environment jsdom
// BDD: editor-tab-management / 组 MRU 恢复不取决于组面板的挂载顺序(边界审计第 177 轮;既有)
// 快照不写 groupMru = 默认顺序(活动组 + 其余按组顺序,见 collectEditorGroupsSnapshot 注释「恢复旧数据时同样按它」)。
// 真实启动时各组面板先挂载(EditorPanel → ensureGroup 建出空组),store 里已有按「面板挂载顺序」排的占位 groupMru;
// restoreGroups 在快照无 groupMru 时沿用它 → 恢复出的组 MRU 取决于面板挂载顺序,而不是默认顺序;下次写快照把它固化下来。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import {
  hydrateEditorTabs,
  snapshotFromStores,
  type EditorSessionFsApi,
  type ExplorerSnapshot,
} from '../../lib/persist/explorer-persist';

type EditorSession = NonNullable<ExplorerSnapshot['windows'][number]['editor']>;

function snapWith(editor: EditorSession): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: [] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: null },
        explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
        editor,
      },
    ],
  };
}

function fsOf(files: Record<string, string>): EditorSessionFsApi {
  return {
    readFile: vi.fn(async (p: string) =>
      files[p] === undefined
        ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'nf' }
        : { ok: true as const, data: files[p]! },
    ),
  };
}

function reset(): void {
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
}

beforeEach(reset);

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const FILES = { [A]: 'a\n', [B]: 'b\n', [C]: 'c\n' };
// 组顺序 editor:3, editor, editor:2;活动组 editor;组 MRU = 默认(editor, editor:3, editor:2)→ 不写 groupMru
const saved = (): ExplorerSnapshot =>
  snapWith({
    openFilePaths: [A, B, C],
    activePath: A,
    groups: [
      { id: 'editor:3', openFilePaths: [C], activePath: C },
      { id: 'editor', openFilePaths: [A], activePath: A },
      { id: 'editor:2', openFilePaths: [B], activePath: B },
    ],
    activeGroup: 'editor',
  });

describe('组 MRU:快照未写 groupMru(= 默认顺序)时,恢复结果不应取决于组面板的挂载顺序', () => {
  it('对照:面板未先挂载 → 默认顺序,再写快照与上次一致', async () => {
    await hydrateEditorTabs(saved(), fsOf(FILES));
    expect(useEditorStore.getState().groupMru).toEqual(['editor', 'editor:3', 'editor:2']);
    expect(snapshotFromStores().windows[0]!.editor).toEqual(saved().windows[0]!.editor);
  });

  it('各组面板先挂载(ensureGroup:editor:2 先于 editor:3)→ 仍是默认顺序,再写快照与上次一致', async () => {
    useEditorStore.getState().ensureGroup('editor:2');
    useEditorStore.getState().ensureGroup('editor:3');
    await hydrateEditorTabs(saved(), fsOf(FILES));
    expect(useEditorStore.getState().groupMru).toEqual(['editor', 'editor:3', 'editor:2']);
    expect(snapshotFromStores().windows[0]!.editor).toEqual(saved().windows[0]!.editor);
  });

  it('活动组的文件全读不出(组被丢弃)→ 落点同样不取决于面板挂载顺序', async () => {
    const files = { [B]: 'b\n', [C]: 'c\n' };
    await hydrateEditorTabs(saved(), fsOf(files));
    const direct = useEditorStore.getState().activeGroupId;
    reset();
    useEditorStore.getState().ensureGroup('editor:2');
    useEditorStore.getState().ensureGroup('editor:3');
    await hydrateEditorTabs(saved(), fsOf(files));
    expect(useEditorStore.getState().activeGroupId).toBe(direct);
  });
});
