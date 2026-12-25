// @vitest-environment jsdom
// BDD: workspace-snapshot / 切回文件夹时它的根已不可用:会话保留到它回来,不写成空会话(边界审计第 202 轮)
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
  flushExplorerPersistence,
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '@/lib/persist/explorer-persist';

const SORT = { by: 'name', reverse: false } as const;
const A1 = '/wsa/1.ts';
const A2 = '/wsa/2.ts';
const SESSION = { openFilePaths: [A1, A2], activePath: A1 };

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
        editor: SESSION,
      },
    ],
  };
}

type SwitchWorkspace = NonNullable<ExplorerPersistApi['switchWorkspace']>;
type SwitchInput = Parameters<SwitchWorkspace>[0];
type SwitchSave = NonNullable<SwitchInput['save']>;

function persistApi(switchWorkspace: SwitchWorkspace): { api: ExplorerPersistApi; lastWritten: () => ExplorerSnapshot | undefined } {
  const writes: ExplorerSnapshot[] = [];
  const api: ExplorerPersistApi = {
    read: async () => ({ ok: true, data: startSnap() }),
    write: async (snap) => {
      writes.push(snap);
      return { ok: true as const, data: undefined };
    },
    switchWorkspace,
  };
  return { api, lastWritten: () => writes.at(-1) };
}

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

/** main 的按文件夹快照:存下 save,回复 open 的那一份(没有 → null)。 */
function fakeMain(): { switchWorkspace: SwitchWorkspace; saved: Map<string, SwitchSave> } {
  const saved = new Map<string, SwitchSave>();
  const switchWorkspace: SwitchWorkspace = async (input) => {
    if (input.save?.workspace.root != null) saved.set(input.save.workspace.root, input.save);
    return { ok: true as const, data: input.open === null ? null : (saved.get(input.open) ?? null) };
  };
  return { switchWorkspace, saved };
}

/** /wsa 可用与否由 available.now 决定:不可用时其下文件读回 FS_NOT_FOUND、根判定为不可用。 */
function switchableFs(): { fs: EditorSessionFsApi; available: { now: boolean } } {
  const available = { now: true };
  const fs: EditorSessionFsApi = {
    readFile: async (p) =>
      p.startsWith('/wsa/') && !available.now
        ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'not found' }
        : { ok: true as const, data: 'text\n' },
    rootAvailable: async (root) => root !== '/wsa' || available.now,
  };
  return { fs, available };
}

describe('切回文件夹时它的根已不可用', () => {
  it('切走后根掉线,再切回:写盘的编辑器会话仍是切走时那一份;再切走时 main 上的快照也不变空', async () => {
    const main = fakeMain();
    const { api, lastWritten } = persistApi(main.switchWorkspace);
    const { fs, available } = switchableFs();
    await initExplorerPersistence(api, { fs, windowSeq: 0 });
    expect(openPaths()).toEqual([A1, A2]);

    useWorkspaceStore.getState().setRoot('/wsb');
    await switchesSettled();
    available.now = false;
    useWorkspaceStore.getState().setRoot('/wsa');
    await switchesSettled();

    expect(openPaths()).toEqual([]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsa');
    expect(lastWritten()?.windows[0]?.editor?.openFilePaths).toEqual([A1, A2]);

    useWorkspaceStore.getState().setRoot('/wsb');
    await switchesSettled();
    expect(main.saved.get('/wsa')?.editor?.openFilePaths).toEqual([A1, A2]);
  });
});
