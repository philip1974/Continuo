// @vitest-environment jsdom
// BDD: workspace-snapshot / 切到有快照的文件夹时切换请求失败(main 写盘失败等):没恢复出该文件夹的会话,随后切走不能把它
// 原有的快照覆盖成空会话 —— 再切回来时会话仍在(同「快照还没恢复完就切走不存」、启动读盘失败不写回;边界审计第 217 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { useExplorerStore } from '@/stores/explorer.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '@/stores/layout-ui.store';
import { __resetSearchForTest } from '@/panels/Search/search-store';
import { clearEditorViewStates } from '@/panels/Editor/editor-view-state-cache';
import {
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '@/lib/persist/explorer-persist';

const SORT = { by: 'name', reverse: false } as const;
const A1 = '/wsa/1.ts';
const B1 = '/wsb/1.ts';
const B2 = '/wsb/2.ts';

function startSnap(): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: ['/wsa'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: '/wsa' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [A1], activePath: A1 },
      },
    ],
  };
}

type SwitchWorkspace = NonNullable<ExplorerPersistApi['switchWorkspace']>;

/** main 上 /wsb 有快照(两个 tab);第 failNth 次切换失败(不存、不回),其余照常(存下 save,回复 open 的那一份)。 */
function fakeMain(failNth: number): SwitchWorkspace {
  const saved = new Map<string, unknown>([
    [
      '/wsb',
      {
        workspace: { root: '/wsb' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [B1, B2], activePath: B2 },
      },
    ],
  ]);
  let nth = 0;
  return async (input) => {
    nth += 1;
    if (nth === failNth) return { ok: false as const, code: 'IPC_INTERNAL', message: 'switch failed' };
    if (input.save?.workspace.root != null) saved.set(input.save.workspace.root, input.save);
    return { ok: true as const, data: input.open === null ? null : (saved.get(input.open) ?? null) };
  };
}

const fs: EditorSessionFsApi = {
  readFile: vi.fn(async (p: string) => ({ ok: true as const, data: `${p}\n` })),
};

const openPaths = (): (string | null)[] => useEditorStore.getState().tabs.map((t) => t.filePath);
const switchesSettled = (): Promise<void> =>
  vi.waitFor(() => expect(useWorkspaceStore.getState().rootSwitchesPending).toBe(0));

beforeEach(() => {
  clearEditorViewStates();
  __resetSearchForTest();
  useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false, rootSwitchesPending: 0 });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
  });
  useExplorerStore.setState({ expandedPaths: new Set() });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
});

afterEach(() => setBeforeWorkspaceRootSwitch(null));

describe('切到有快照的文件夹时切换请求失败', () => {
  it('没恢复出会话、用户也没动 → 切走再切回,该文件夹的 tab 仍按原快照恢复', async () => {
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: startSnap() }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace: fakeMain(1),
    };
    await initExplorerPersistence(api, { fs, windowSeq: 0 });
    expect(openPaths()).toEqual([A1]);

    useWorkspaceStore.getState().setRoot('/wsb'); // 第 1 次:失败
    await switchesSettled();
    expect(openPaths()).toEqual([]);

    useWorkspaceStore.getState().setRoot('/wsa');
    await switchesSettled();

    useWorkspaceStore.getState().setRoot('/wsb');
    await switchesSettled();
    await vi.waitFor(() => expect(openPaths()).toEqual([B1, B2]));
  });
});
