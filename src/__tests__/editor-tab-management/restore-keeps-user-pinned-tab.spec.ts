// @vitest-environment jsdom
// BDD: editor-tab-management / 会话恢复读盘期间用户固定(pin)的 tab,恢复落地后仍是固定的
// 场景:启动恢复(hydrateEditorTabs)读盘在途时用户已打开文件 U 并固定它;读盘完成后恢复按快照回填固定 tab。
// 期望:U 仍在固定区(恢复只补入会话里的固定项,不撤销用户刚做的固定)—— 同 keepUserActive / restorePreviewTab
// 「读盘期间用户已有的状态不覆盖」;VSCode 启动恢复不会撤销用户已固定的编辑器。
// 实际:单组 restoreStickyTabs 用快照列表整体替换该组固定列表;多组 restoreGroups 重建 stickyTabs 只取快照布局 → U 被取消固定。(边界审计第 244 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

async function userPinsDuringRestore(editor: EditorSession): Promise<void> {
  const { fs, release } = deferredFs(FILES);
  const restoring = hydrateEditorTabs(snapWith(editor), fs);
  await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(2));
  const st = useEditorStore.getState();
  st.openTab(createTab(U, 'u\n'));
  st.pinEditor(U);
  expect(groupStickyTabsOf(useEditorStore.getState(), 'editor')).toEqual([U]);
  release();
  await restoring;
}

describe('恢复读盘期间用户固定的 tab 不被恢复撤销', () => {
  it('单组:快照带固定 tab', async () => {
    await userPinsDuringRestore({ openFilePaths: [A, B], activePath: A, stickyPaths: [A] });
    const s = useEditorStore.getState();
    expect(s.tabs.map((t) => t.id).sort()).toEqual([A, B, U]);
    expect(groupStickyTabsOf(s, 'editor')).toContain(A);
    expect(groupStickyTabsOf(s, 'editor')).toContain(U);
  });

  it('多组:快照无固定 tab', async () => {
    await userPinsDuringRestore({
      openFilePaths: [A, B],
      activePath: A,
      groups: [
        { id: 'editor', openFilePaths: [A], activePath: A },
        { id: 'editor:2', openFilePaths: [B], activePath: B },
      ],
      activeGroup: 'editor',
    });
    const s = useEditorStore.getState();
    expect(s.tabs.map((t) => t.id).sort()).toEqual([A, B, U]);
    expect(groupStickyTabsOf(s, 'editor')).toContain(U);
  });
});
