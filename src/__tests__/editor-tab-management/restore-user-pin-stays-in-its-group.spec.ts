// @vitest-environment jsdom
// BDD: editor-tab-management / 多组会话恢复读盘期间,用户在组 editor 里打开并固定了 U;快照里 U 同时在 editor 与 editor:2(两组都未固定)。
// 期望:恢复落地后 U 只在用户固定它的组 editor 里固定,editor:2 里的 U 仍按快照是未固定的。
// 现状:restoreGroups 把读盘期间所有组的用户固定 flat 成一份,套到每个含该 tab 的恢复组 → editor:2 里的 U 也被固定。
// VSCode 依据:固定(sticky)是编辑器组模型里的按组状态(EditorGroupModel.sticky),在一个组里固定不影响同一文件在别的组里的编辑器。(边界审计第 245 轮)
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
const FILES = { [A]: 'a\n', [B]: 'b\n' };

it('用户在一个组里固定的 tab,恢复后不会在另一个组里也被固定', async () => {
  const { fs, release } = deferredFs({ ...FILES, [U]: 'u\n' });
  const restoring = hydrateEditorTabs(
    snapWith({
      openFilePaths: [A, B, U],
      activePath: A,
      groups: [
        { id: 'editor', openFilePaths: [A, U], activePath: A },
        { id: 'editor:2', openFilePaths: [U, B], activePath: B },
      ],
      activeGroup: 'editor',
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
  expect(groupStickyTabsOf(s, 'editor')).toEqual([U]);
  expect(groupStickyTabsOf(s, 'editor:2')).toEqual([]);
});
