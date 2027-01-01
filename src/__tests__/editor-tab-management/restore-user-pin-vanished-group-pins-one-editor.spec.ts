// @vitest-environment jsdom
// BDD: editor-tab-management / 多组会话恢复读盘期间,用户在当前组 editor 里打开并固定了 U;快照里没有组 editor(上次已关掉主组),
// U 同时在 editor:1(活动组)与 editor:2(两组都未固定)。期望:用户只固定了一个编辑器,恢复后 U 只在一个组里固定(用户所在组
// 被恢复布局取代 → 落到活动组 editor:1,与布局外 tab 落到活动组同口径),editor:2 里的 U 仍按快照未固定。
// 现状:6daa6ca74 对「用户固定所在组恢复后不存在」的固定套到每个含该 tab 的恢复组 → editor:1、editor:2 都固定了 U(同一次固定扩散到两组,
// 正是该提交要修的扩散)。
// VSCode 依据:固定是编辑器组模型里的按组状态(EditorGroupModel.sticky),一次固定只作用于一个组里的一个编辑器。(边界审计第 246 轮)(边界审计第 246 轮)
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { createTab, groupStickyTabsOf, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { hydrateEditorTabs, type EditorSessionFsApi, type ExplorerSnapshot } from '../../lib/persist/explorer-persist';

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

/** 读盘挂起,直到 release()。 */
function deferredFs(files: Record<string, string>): { fs: EditorSessionFsApi; release: () => void } {
  const waiting: (() => void)[] = [];
  const fs: EditorSessionFsApi = {
    readFile: vi.fn(
      (p: string) =>
        new Promise<Awaited<ReturnType<EditorSessionFsApi['readFile']>>>((resolve) => {
          waiting.push(() => resolve({ ok: true as const, data: files[p]! }));
        }),
    ),
  };
  return { fs, release: () => waiting.splice(0).forEach((f) => f()) };
}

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

const A = '/w/a.ts';
const B = '/w/b.ts';
const U = '/w/u.ts';

it('用户固定所在组不在恢复布局里:恢复后只在一个组里固定', async () => {
  const { fs, release } = deferredFs({ [A]: 'a\n', [B]: 'b\n', [U]: 'u\n' });
  const restoring = hydrateEditorTabs(
    snapWith({
      openFilePaths: [A, B, U],
      activePath: A,
      groups: [
        { id: 'editor:1', openFilePaths: [A, U], activePath: A },
        { id: 'editor:2', openFilePaths: [U, B], activePath: B },
      ],
      activeGroup: 'editor:1',
    }),
    fs,
  );
  await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(3));
  const st = useEditorStore.getState();
  st.openTab(createTab(U, 'u\n'));
  st.pinEditor(U);
  release();
  await restoring;
  const s = useEditorStore.getState();
  expect(s.groups.find((g) => g.id === 'editor:2')?.tabIds).toContain(U);
  expect(groupStickyTabsOf(s, 'editor:1')).toEqual([U]);
  expect(groupStickyTabsOf(s, 'editor:2')).toEqual([]);
});
