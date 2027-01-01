// @vitest-environment jsdom
// BDD: editor-tab-management / 多组会话恢复读盘期间,用户在当前组 editor 里打开并固定了 U;快照里组 editor 只有 X(读盘成功),U 只在 editor:1。
// 恢复后组 editor 仍在(有 X),但 U 被布局放进 editor:1、不再在 editor 里。期望:用户的固定随 U 落到 editor:1(用户固定的编辑器
// 在它的组里已不存在 → 随 tab 落到的组,与「用户的组恢复后不存在 / 作为空组丢弃」同一规则)。
// 现状:restoreGroups 只按「用户的组还在(非空)」判,不看 U 是否还在这个组里 → editor 里过滤掉 U、editor:1 里又因用户的组还在而
// 不算 → U 恢复后哪个组都未固定,用户刚做的固定静默丢失。
// VSCode 依据:固定是编辑器组模型里的按组状态(EditorGroupModel.sticky);编辑器被移到另一个组时保留 sticky
//(EditorGroupView.doMoveEditorAcrossGroups 以 sticky: isSticky(editor) 打开),用户固定过的编辑器不会无故丢掉固定。(边界审计第 248 轮)
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { createTab, editorGroupsOf, groupStickyTabsOf, useEditorStore } from '../../stores/editor.store';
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

/** 读盘挂起,直到 release();files 里没有的路径读失败。 */
function deferredFs(files: Record<string, string>): { fs: EditorSessionFsApi; release: () => void } {
  const waiting: (() => void)[] = [];
  const fs: EditorSessionFsApi = {
    readFile: vi.fn(
      (p: string) =>
        new Promise<Awaited<ReturnType<EditorSessionFsApi['readFile']>>>((resolve) => {
          waiting.push(() =>
            resolve(
              files[p] === undefined
                ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'not found' }
                : { ok: true as const, data: files[p]! },
            ),
          );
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
const U = '/w/u.ts';
const X = '/w/x.ts';

it('用户固定所在组恢复后仍在、但被固定的 tab 已被布局放到别的组:固定随 tab 落到它所在的组', async () => {
  const { fs, release } = deferredFs({ [A]: 'a\n', [U]: 'u\n', [X]: 'x\n' });
  const restoring = hydrateEditorTabs(
    snapWith({
      openFilePaths: [X, A, U],
      activePath: A,
      groups: [
        { id: 'editor', openFilePaths: [X], activePath: X },
        { id: 'editor:1', openFilePaths: [A, U], activePath: A },
      ],
      activeGroup: 'editor:1',
    }),
    fs,
  );
  await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(3));
  const st = useEditorStore.getState();
  st.openTab(createTab(U, 'u\n'));
  st.pinEditor(U);
  expect(groupStickyTabsOf(useEditorStore.getState(), 'editor')).toEqual([U]);
  release();
  await restoring;
  const s = useEditorStore.getState();
  expect(editorGroupsOf(s).map((g) => [g.id, g.tabIds])).toEqual([
    ['editor', [X]],
    ['editor:1', expect.arrayContaining([A, U])],
  ]);
  expect(groupStickyTabsOf(s, 'editor:1')).toEqual([U]);
});
