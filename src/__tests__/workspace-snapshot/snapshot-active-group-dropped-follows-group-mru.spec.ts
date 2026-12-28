// @vitest-environment jsdom
// BDD: workspace-snapshot / 按文件夹快照剔除 root 外路径时,活动组因只含 root 外文件被丢弃 → 活动组落到保存的组 MRU 里还在的
//   最近一个,不是最左的组(与 0f52b04b1「重启恢复时活动组的文件全被删 → 组 MRU 里最近的一个」同一规则;VSCode 活动组没了
//   激活最近使用的组,不是第一个组)。场景:三组 editor(A)/ editor:2(只开着工作区外的 O)/ editor:3(C),最近使用
//   editor:2 → editor:3 → editor;切走文件夹再切回(快照经 scopeWorkspaceSnapshot 剔除 O)→ 活动组应为 editor:3。(边界审计第 267 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { hydrateEditorTabs, type EditorSessionFsApi, type ExplorerSnapshot } from '../../lib/persist/explorer-persist';
import { scopeWorkspaceSnapshot } from '../../../electron/main/services/workspace-snapshot.service';

const A = '/w/a.ts';
const C = '/w/c.ts';
const O = '/other/o.ts';

const fs: EditorSessionFsApi = {
  readFile: async (p: string) => ({ ok: true as const, data: `content of ${p}` }),
};

beforeEach(() => {
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
});

function scoped() {
  return scopeWorkspaceSnapshot({
    workspace: { root: '/w' },
    explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
    editor: {
      openFilePaths: [A, O, C],
      activePath: O,
      groups: [
        { id: 'editor', openFilePaths: [A], activePath: A },
        { id: 'editor:2', openFilePaths: [O], activePath: O },
        { id: 'editor:3', openFilePaths: [C], activePath: C },
      ],
      activeGroup: 'editor:2',
      groupMru: ['editor:2', 'editor:3', 'editor'],
    },
  });
}

describe('快照剔除丢掉活动组 → 组 MRU 里最近的一个', () => {
  it('剔除后的快照:活动组 = 组 MRU 里还在的最近一个(editor:3)', () => {
    const editor = scoped().editor!;
    expect(editor.groups?.map((g) => g.id)).toEqual(['editor', 'editor:3']);
    expect(editor.activeGroup).toBe('editor:3');
    expect(editor.activePath).toBe(C);
  });

  it('切回该文件夹恢复后:活动组为 editor:3、活动 tab 为 C', async () => {
    const { workspace, ...state } = scoped();
    const snap = {
      version: 3,
      workspace: { recentRoots: [] },
      pinned: { paths: [] },
      nextWindowSeq: 1,
      windows: [{ windowSeq: 0, workspace, ...state }],
    } as unknown as ExplorerSnapshot;
    await hydrateEditorTabs(snap, fs);
    expect(useEditorStore.getState().activeGroupId).toBe('editor:3');
    expect(useEditorStore.getState().activeTabId).toBe(C);
  });
});
