// @vitest-environment jsdom
// BDD: editor-tab-management / 单组会话恢复的目标是文档开进的组,用户的组不动(边界审计第 178 轮)
// r178a:单组快照恢复 —— 固定 / 预览 / 顺序 / MRU 的目标组应是恢复文档开进的组(读盘结束时的活动组),
// 不是「第一个含会话里某个文件的组」:读盘期间用户在别的组自己开了会话里的一个文件、随后焦点在另一个组时,
// 现状把固定 / 预览套到用户那个组的 tab 上,真正恢复出的组反而没有固定 / 预览 / 顺序。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));

import { createTab, editorGroupsOf, groupPreviewTabIdOf, groupStickyTabsOf, useEditorStore } from '../../stores/editor.store';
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
    windows: [{ windowSeq: 0, workspace: { root: null }, explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } }, editor }],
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
function fsWith(onFirstRead: () => void): EditorSessionFsApi {
  let first = true;
  return {
    readFile: vi.fn(async (p: string) => {
      if (first) {
        first = false;
        onFirstRead();
      }
      return { ok: true as const, data: `content of ${p}\n` };
    }),
  };
}
const SESSION: EditorSession = {
  openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
  activePath: '/w/c.ts',
  stickyPaths: ['/w/a.ts'],
  previewPath: '/w/b.ts',
};

beforeEach(reset);

describe('单组快照恢复:目标 = 恢复文档开进的组', () => {
  for (const userGroup of ['editor', 'editor:2'] as const) {
    it(`读盘期间用户在 ${userGroup} 自己开了会话里的 a.ts,随后焦点在 editor:3 → 固定 / 预览恢复到 editor:3,${userGroup} 不被改`, async () => {
      for (const g of ['editor', 'editor:2', 'editor:3']) useEditorStore.getState().ensureGroup(g);
      await hydrateEditorTabs(
        snapWith(SESSION),
        fsWith(() => {
          const s = useEditorStore.getState();
          s.openTab(createTab('/w/a.ts', 'x\n'), { groupId: userGroup });
          s.openTab(createTab('/w/u.txt', 'u\n'), { groupId: 'editor:3' });
        }),
      );
      const s = useEditorStore.getState();
      const groups = Object.fromEntries(editorGroupsOf(s).map((g) => [g.id, g.tabIds]));
      // 恢复的文档都开进了读盘结束时的活动组 editor:3
      expect(groups['editor:3']).toEqual(expect.arrayContaining(['/w/a.ts', '/w/b.ts', '/w/c.ts']));
      expect(groups[userGroup]).toEqual(['/w/a.ts']);
      // 用户自己开的那个组:a.ts 不该被套上会话里的固定
      expect(groupStickyTabsOf(s, userGroup)).toEqual([]);
      // 恢复出的组:按会话记录固定 a.ts、b.ts 为预览
      expect(groupStickyTabsOf(s, 'editor:3')).toEqual(['/w/a.ts']);
      expect(groupPreviewTabIdOf(s, 'editor:3')).toBe('/w/b.ts');
    });
  }
});
