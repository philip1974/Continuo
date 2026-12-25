// @vitest-environment jsdom
// BDD: editor-tab-management / 单组会话里瞬时读不出的 tab 并回文档所在的组(边界审计第 181 轮)
// 单组会话里瞬时读不出的 tab(heldEditorTabs)并回快照时,所在组取「主组 editor 还在就是主组」。启动时唯一的组面板不是 editor
//(store 初始空组 editor + 面板挂载 ensureGroup(editor:2) 并获焦)→ 其余文档开进 editor:2,保留的 tab 却被写进空的 editor 组:
// 下次启动它独自落在另一个组里(连同它的固定),一个组的会话被拆成两个组。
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
const C = '/w/c.ts';
const FILES = { [A]: 'a\n', [B]: 'b\n', [C]: 'c\n' };
const session: EditorSession = { openFilePaths: [B, C, A], activePath: A, stickyPaths: [B, C] };

async function restartTwice(mount: () => void): Promise<string[][]> {
  mount();
  await hydrateEditorTabs(snapWith(session), fsOf(FILES, [C])); // 第一次启动:C 瞬时读不出
  const written = snapWith(snapshotFromStores().windows[0]!.editor!);
  reset();
  mount();
  await hydrateEditorTabs(written, fsOf(FILES)); // 第二次启动:都读得出
  return nonEmptyGroups();
}

describe('单组会话里瞬时读不出的 tab:下次启动回到同一个组', () => {
  it('对照:只有初始组 editor', async () => {
    expect(await restartTwice(() => undefined)).toEqual([[B, C, A]]);
  });

  it('唯一的组面板是 editor:2(先挂载并获焦)→ 保留的 tab 仍和其余文档在同一个组', async () => {
    expect(await restartTwice(mountOnlyPanelEditor2)).toEqual([[B, C, A]]);
  });
});
