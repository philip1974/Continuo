// @vitest-environment jsdom
// BDD: workspace-snapshot / 根不可用的迟到一轮(根已换走 / 已被取代)不记保留会话(边界审计第 203 轮)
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
const SORT_STATE = { activePath: null, expandedPaths: [], sort: SORT };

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

/** main 的按文件夹快照:存下 save,回复 open 的那一份(没有 → null)。preset = 之前会话里存下的。 */
function fakeMain(preset: Record<string, readonly string[]>): { switchWorkspace: SwitchWorkspace; saved: Map<string, SwitchSave> } {
  const saved = new Map<string, SwitchSave>();
  for (const [root, files] of Object.entries(preset)) {
    saved.set(root, { workspace: { root }, explorer: SORT_STATE, editor: { openFilePaths: [...files], activePath: files[0] ?? null } });
  }
  const switchWorkspace: SwitchWorkspace = async (input) => {
    if (input.save?.workspace.root != null) saved.set(input.save.workspace.root, input.save);
    return { ok: true as const, data: input.open === null ? null : (saved.get(input.open) ?? null) };
  };
  return { switchWorkspace, saved };
}

function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

describe('根不可用的判定迟到', () => {
  it('两个都掉线的文件夹先后切过去,先切的那个判定后返回:当前文件夹的会话仍保留,不被写成空', async () => {
    const main = fakeMain({ '/wsx': ['/wsx/1.ts'], '/wsy': ['/wsy/1.ts', '/wsy/2.ts'] });
    const { api, lastWritten } = persistApi(main.switchWorkspace);
    const slow = gate();
    const asked: string[] = [];
    const offline = (p: string): boolean => p.startsWith('/wsx') || p.startsWith('/wsy');
    const fs: EditorSessionFsApi = {
      readFile: async (p) => (offline(p) ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'not found' } : { ok: true as const, data: 'text\n' }),
      rootAvailable: async (root) => {
        asked.push(root);
        if (root === '/wsy') await slow.wait;
        return !offline(root);
      },
    };
    await initExplorerPersistence(api, { fs, windowSeq: 0 });

    useWorkspaceStore.getState().setRoot('/wsy');
    await vi.waitFor(() => expect(asked).toContain('/wsy'));
    useWorkspaceStore.getState().setRoot('/wsx');
    await vi.waitFor(() => expect(asked).toContain('/wsx'));
    await flushExplorerPersistence();
    await vi.waitFor(() => expect(lastWritten()?.windows[0]?.editor?.openFilePaths).toEqual(['/wsx/1.ts']));

    slow.open();
    await switchesSettled();
    useExplorerStore.setState({ expandedPaths: new Set(['/wsx/src']) });
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsx');
    expect(lastWritten()?.windows[0]?.editor?.openFilePaths).toEqual(['/wsx/1.ts']);

    useWorkspaceStore.getState().setRoot('/wsa');
    await switchesSettled();
    expect(main.saved.get('/wsx')?.editor?.openFilePaths).toEqual(['/wsx/1.ts']);
  });

  it('切走又切回,第一次的判定迟到为不可用而第二次已恢复出 tab:之后关掉的 tab 不留在会话里', async () => {
    const main = fakeMain({ '/wsb': ['/wsb/1.ts', '/wsb/2.ts'] });
    const { api, lastWritten } = persistApi(main.switchWorkspace);
    const slow = gate();
    let asks = 0;
    const fs: EditorSessionFsApi = {
      readFile: async () => ({ ok: true as const, data: 'text\n' }),
      rootAvailable: async (root) => {
        if (root !== '/wsb') return true;
        asks += 1;
        if (asks > 1) return true;
        await slow.wait;
        return false;
      },
    };
    await initExplorerPersistence(api, { fs, windowSeq: 0 });

    useWorkspaceStore.getState().setRoot('/wsb');
    await vi.waitFor(() => expect(asks).toBe(1));
    useWorkspaceStore.getState().setRoot('/wsa');
    await vi.waitFor(() => expect(openPaths()).toEqual([A1, A2]));
    useWorkspaceStore.getState().setRoot('/wsb');
    await vi.waitFor(() => expect(openPaths()).toEqual(['/wsb/1.ts', '/wsb/2.ts']));
    useEditorStore.getState().closeTab('/wsb/2.ts');

    slow.open();
    await switchesSettled();
    useExplorerStore.setState({ expandedPaths: new Set(['/wsb/src']) });
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsb');
    expect(lastWritten()?.windows[0]?.editor?.openFilePaths).toEqual(['/wsb/1.ts']);

    useWorkspaceStore.getState().setRoot('/wsa');
    await switchesSettled();
    expect(main.saved.get('/wsb')?.editor?.openFilePaths).toEqual(['/wsb/1.ts']);
  });
});
