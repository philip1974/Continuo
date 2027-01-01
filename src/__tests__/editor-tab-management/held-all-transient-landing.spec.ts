// @vitest-environment jsdom
// BDD: editor-tab-management / 整个单组会话都瞬时读不出时,保留的 tab 并回活动组(边界审计第 182 轮)
// a749a6162 让保留的 tab 并回「其余会话文档现在所在的组」,但其余会话文档都不在了(整个会话都瞬时读不出 ——
// 网络盘没挂上)时仍回落「主组 editor 还在就是主组」。唯一的组面板是 editor:2(主组是空的、没有面板)而用户又在
// editor:2 里打开了别的文件时:保留的 tab 被写进空的主组,下次启动它们独自落在另一个组里 —— 一个组的会话被拆成两个组。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { createTab, useEditorStore } from '../../stores/editor.store';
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

function fsOf(files: Record<string, string>, transient: readonly string[] = []): EditorSessionFsApi {
  return {
    readFile: vi.fn(async (p: string) => {
      if (transient.includes(p)) return { ok: false as const, code: 'FS_IO', message: 'io' };
      return files[p] === undefined
        ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'nf' }
        : { ok: true as const, data: files[p]! };
    }),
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

/** 启动时的面板挂载:唯一的组面板是 editor:2,并已获焦。 */
function mountOnlyPanelEditor2(): void {
  const s = useEditorStore.getState();
  s.ensureGroup('editor:2');
  s.setActiveGroup('editor:2');
}

/** 各非空组里的文档(tab id = 路径)。 */
function nonEmptyGroups(): string[][] {
  const s = useEditorStore.getState();
  if (s.groups.length <= 1) return [s.tabs.map((t) => t.id)];
  return s.groups.map((g) => [...g.tabIds]).filter((ids) => ids.length > 0);
}

beforeEach(reset);

const A = '/w/a.ts';
const B = '/w/b.ts';
const D = '/w/d.ts';
const FILES = { [A]: 'a\n', [B]: 'b\n', [D]: 'd\n' };

/** 第一次启动 transient 读不出 → 用户操作 → 写快照 → 第二次启动都读得出;返回各非空组的文档(排序后)。 */
async function restartTwice(transient: readonly string[], userOps: () => void): Promise<string[][]> {
  mountOnlyPanelEditor2();
  await hydrateEditorTabs(snapWith({ openFilePaths: [A, B], activePath: A }), fsOf(FILES, transient));
  userOps();
  const written = snapWith(snapshotFromStores().windows[0]!.editor!);
  reset();
  mountOnlyPanelEditor2();
  await hydrateEditorTabs(written, fsOf(FILES));
  return nonEmptyGroups().map((g) => [...g].sort());
}
const openD = () => useEditorStore.getState().openTab(createTab(D, FILES[D]));

describe('单组会话里瞬时读不出的 tab:其余会话文档都不在了,下次启动仍只有一个组', () => {
  it('对照:还有读得出的会话文档开着 → 一个组', async () => {
    expect(await restartTwice([B], openD)).toEqual([[A, B, D]]);
  });

  it('整个会话都瞬时读不出,用户在唯一的组 editor:2 里打开了别的文件 → 保留的 tab 与它同组', async () => {
    expect(await restartTwice([A, B], openD)).toEqual([[A, B, D]]);
  });
});
