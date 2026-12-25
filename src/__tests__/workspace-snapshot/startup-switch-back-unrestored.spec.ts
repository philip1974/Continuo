// @vitest-environment jsdom
// BDD: workspace-snapshot / 启动读盘在途时切走又切回而切回那次没恢复出会话:启动那一轮照常落地,会话不丢(边界审计第 201 轮)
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
type SwitchResult = Awaited<ReturnType<SwitchWorkspace>>;

/** main 的按文件夹快照:存下 save,回复 open 的那一份(没有 → null);override 给出回复时用它(不存)。 */
function fakeMain(override: (nth: number) => SwitchResult | undefined = () => undefined): SwitchWorkspace {
  const saved = new Map<string, SwitchSave>();
  let nth = 0;
  return async (input) => {
    nth += 1;
    const forced = override(nth);
    if (forced !== undefined) return forced;
    if (input.save?.workspace.root != null) saved.set(input.save.workspace.root, input.save);
    return { ok: true as const, data: input.open === null ? null : (saved.get(input.open) ?? null) };
  };
}

/** 启动那一轮(每个文件的第一次读)卡在闸上,之后的读立即返回;missing = /wsa 下的文件读不到(根不在)。 */
function gatedFs(missing = false): { fs: EditorSessionFsApi; readFile: ReturnType<typeof vi.fn>; release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const seen = new Set<string>();
  const readFile = vi.fn(async (p: string) => {
    const first = !seen.has(p);
    seen.add(p);
    if (first) await gate;
    if (missing) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'not found' };
    return { ok: true as const, data: 'text\n' };
  });
  const fs: EditorSessionFsApi = missing ? { readFile, rootAvailable: async (root) => root !== '/wsa' } : { readFile };
  return { fs, readFile, release };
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

/** 启动读盘卡住期间切到 /wsb 再切回 /wsa,然后放行启动读盘并等启动恢复结束。 */
async function switchAwayAndBackDuringStartup(api: ExplorerPersistApi, gated: ReturnType<typeof gatedFs>): Promise<void> {
  const done = initExplorerPersistence(api, { fs: gated.fs, windowSeq: 0 });
  await vi.waitFor(() => expect(gated.readFile).toHaveBeenCalledTimes(2));
  useWorkspaceStore.getState().setRoot('/wsb');
  await switchesSettled();
  useWorkspaceStore.getState().setRoot('/wsa');
  await switchesSettled();
  gated.release();
  await done;
}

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

describe('启动恢复的 tab 读盘在途时切走又切回,切回那次没能按快照恢复', () => {
  it('切回的那次切换失败:会话由启动那一轮恢复,写盘的仍是原会话', async () => {
    const { api, lastWritten } = persistApi(
      fakeMain((nth) => (nth === 2 ? { ok: false as const, code: 'IPC_INTERNAL', message: 'switch failed' } : undefined)),
    );
    await switchAwayAndBackDuringStartup(api, gatedFs());

    expect(openPaths()).toEqual([A1, A2]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.editor).toMatchObject(SESSION);
  });

  it('main 上没有该文件夹的快照(切走时没存上):会话由启动那一轮恢复', async () => {
    const { api, lastWritten } = persistApi(fakeMain(() => ({ ok: true as const, data: null })));
    await switchAwayAndBackDuringStartup(api, gatedFs());

    expect(openPaths()).toEqual([A1, A2]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.editor).toMatchObject(SESSION);
  });

  it('根此刻不可用:切回后写盘的编辑器会话仍是盘上那一份(同启动期间不切换时)', async () => {
    const { api, lastWritten } = persistApi(fakeMain());
    await switchAwayAndBackDuringStartup(api, gatedFs(true));

    expect(openPaths()).toEqual([]);
    await flushExplorerPersistence();
    expect(lastWritten()?.windows[0]?.workspace.root).toBe('/wsa');
    expect(lastWritten()?.windows[0]?.editor).toMatchObject(SESSION);
  });
});
