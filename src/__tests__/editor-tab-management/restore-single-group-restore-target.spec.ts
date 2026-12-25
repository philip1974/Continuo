// @vitest-environment jsdom
// BDD: editor-tab-management / 单组会话恢复到文档所在的组(边界审计第 177 轮;既有)
// 单组快照恢复时,restoreTabOrder / restoreTabMru / restorePreviewTab / restoreStickyTabs 都作用在 editorGroupIdsOf(state)[0]
//(第一个组),而 openTab 把文档开进**活动组**。恢复时活动组不是第一个组(唯一的组面板 id 不是 editor:启动时 store 初始组
// editor + 面板挂载 ensureGroup(editor:2),读盘期间该面板获焦 → setActiveGroup(editor:2))→ 固定 / 预览 / 组内 MRU / tab 顺序全丢。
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
const session: EditorSession = {
  openFilePaths: [B, A, C],
  activePath: A,
  mruPaths: [A, B, C],
  previewPath: C,
  stickyPaths: [B],
};

describe('单组会话恢复:活动组不是第一个组时,固定 / 预览 / MRU / 顺序仍恢复到文档所在的组', () => {
  it('前提:唯一的组可以不是 editor(关掉第一个组后剩 editor:2)', () => {
    useEditorStore.setState({
      groups: [
        { id: 'editor', tabIds: [], activeTabId: null },
        { id: 'editor:2', tabIds: [], activeTabId: null },
      ],
    });
    useEditorStore.getState().removeGroup('editor', 'dirty');
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual(['editor:2']);
  });

  it('对照:只有初始组 → 再写快照与上次一致', async () => {
    await hydrateEditorTabs(snapWith(session), fsOf(FILES));
    expect(snapshotFromStores().windows[0]!.editor).toEqual(session);
  });

  it('组面板 editor:2 已挂载并获焦(活动组 = editor:2,第一个组 editor 是空的)→ 再写快照仍带固定 / 预览 / MRU / 顺序', async () => {
    const s = useEditorStore.getState();
    s.ensureGroup('editor:2');
    s.setActiveGroup('editor:2');
    expect(useEditorStore.getState().activeGroupId).toBe('editor:2');
    await hydrateEditorTabs(snapWith(session), fsOf(FILES));
    const ed = snapshotFromStores().windows[0]!.editor!;
    const g = ed.groups?.find((x) => x.openFilePaths.length > 0);
    expect({
      order: g?.openFilePaths ?? ed.openFilePaths,
      sticky: g?.stickyPaths ?? ed.stickyPaths,
      preview: g?.previewPath ?? ed.previewPath,
      mru: g?.mruPaths ?? ed.mruPaths,
    }).toEqual({ order: [B, A, C], sticky: [B], preview: C, mru: [A, B, C] });
  });
});
