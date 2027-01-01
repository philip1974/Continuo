// @vitest-environment jsdom
// BDD: workspace-snapshot / 启动读盘在途时经过别的(有快照的)文件夹再切回且切回没恢复:启动那一轮照常落地(边界审计第 202 轮)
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
const B1 = '/wsb/1.ts';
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

/** main 上 /wsb 有快照(一个 tab);第 failNth 次切换失败,其余照常(存下 save,回复 open 的那一份)。 */
function fakeMain(failNth: number): SwitchWorkspace {
  const saved = new Map<string, unknown>([
    [
      '/wsb',
      {
        workspace: { root: '/wsb' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [B1], activePath: B1 },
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

/** /wsa 下每个文件的第一次读(启动那一轮)卡在 startup 闸上;holdOther 时 /wsb 的读卡在 other 闸上。 */
function gatedFs(holdOther: boolean): {
  fs: EditorSessionFsApi;
  readFile: ReturnType<typeof vi.fn>;
  releaseStartup: () => void;
  releaseOther: () => void;
} {
  let releaseStartup!: () => void;
  let releaseOther!: () => void;
  const startup = new Promise<void>((r) => {
    releaseStartup = r;
  });
  const other = new Promise<void>((r) => {
    releaseOther = r;
  });
  const seen = new Set<string>();
  const readFile = vi.fn(async (p: string) => {
    const first = !seen.has(p);
    seen.add(p);
    if (p.startsWith('/wsa/') && first) await startup;
    if (p.startsWith('/wsb/') && holdOther) await other;
    return { ok: true as const, data: 'text\n' };
  });
  return { fs: { readFile }, readFile, releaseStartup, releaseOther };
}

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

describe('启动恢复的 tab 读盘在途时切到有快照的文件夹再切回,切回那次切换失败', () => {
  it('另一个文件夹的恢复已落地:切回后会话由启动那一轮恢复,写盘的仍是原会话', async () => {
    const { api, lastWritten } = persistApi(fakeMain(2));
    const gated = gatedFs(false);
    const done = initExplorerPersistence(api, { fs: gated.fs, windowSeq: 0 });
    await vi.waitFor(() => expect(gated.readFile).toHaveBeenCalledTimes(2));
    useWorkspaceStore.getState().setRoot('/wsb');
    await vi.waitFor(() => expect(openPaths()).toEqual([B1]));
    await switchesSettled();
    useWorkspaceStore.getState().setRoot('/wsa');
    await switchesSettled();
    gated.releaseStartup();
    await done;

    expect(openPaths()).toEqual([A1, A2]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsa');
    expect(lastWritten()?.windows[0]?.editor).toMatchObject(SESSION);
  });

  it('另一个文件夹的恢复还在读盘:切回后会话由启动那一轮恢复,那个文件夹的 tab 不混入', async () => {
    const { api, lastWritten } = persistApi(fakeMain(2));
    const gated = gatedFs(true);
    const done = initExplorerPersistence(api, { fs: gated.fs, windowSeq: 0 });
    await vi.waitFor(() => expect(gated.readFile).toHaveBeenCalledTimes(2));
    useWorkspaceStore.getState().setRoot('/wsb');
    await vi.waitFor(() => expect(gated.readFile).toHaveBeenCalledWith(B1));
    useWorkspaceStore.getState().setRoot('/wsa');
    gated.releaseStartup();
    await done;
    gated.releaseOther();
    await switchesSettled();

    expect(openPaths()).toEqual([A1, A2]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsa');
    expect(lastWritten()?.windows[0]?.editor).toMatchObject(SESSION);
  });
});
