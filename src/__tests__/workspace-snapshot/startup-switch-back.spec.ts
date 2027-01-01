// @vitest-environment jsdom
// BDD: workspace-snapshot / 启动恢复读盘在途时切走又切回:会话只恢复一轮;盘上的根带尾分隔符也认(边界审计第 200 轮)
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
const A2 = '/wsa/2.ts';

function startSnap(root: string): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: ['/wsa'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [A1, A2], activePath: A1 },
      },
    ],
  };
}

type SwitchInput = Parameters<NonNullable<ExplorerPersistApi['switchWorkspace']>>[0];
type SwitchSave = NonNullable<SwitchInput['save']>;

/** main 的按文件夹快照:存下 save,回复 open 的那一份(没有 → null)。 */
function fakeMain(): { switchWorkspace: NonNullable<ExplorerPersistApi['switchWorkspace']>; saved: Map<string, SwitchSave> } {
  const saved = new Map<string, SwitchSave>();
  const switchWorkspace = vi.fn(async (input: SwitchInput) => {
    if (input.save?.workspace.root != null) saved.set(input.save.workspace.root, input.save);
    return { ok: true as const, data: input.open === null ? null : (saved.get(input.open) ?? null) };
  });
  return { switchWorkspace, saved };
}

/** 启动那一轮(每个文件的第一次读)卡在闸上,之后的读立即返回。 */
function gatedFs(): { fs: EditorSessionFsApi; readFile: ReturnType<typeof vi.fn>; release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const seen = new Set<string>();
  const readFile = vi.fn(async (p: string) => {
    const first = !seen.has(p);
    seen.add(p);
    if (first) await gate;
    return { ok: true as const, data: 'text\n' };
  });
  return { fs: { readFile }, readFile, release };
}

const openPaths = (): (string | null)[] => useEditorStore.getState().tabs.map((t) => t.filePath);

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

describe('启动恢复的 tab 读盘在途时切走又切回', () => {
  it('切回后会话已由快照恢复,用户关掉的 tab 不被启动那一轮迟到的读盘重新打开', async () => {
    const { fs, readFile, release } = gatedFs();
    const { switchWorkspace } = fakeMain();
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: startSnap('/wsa') }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace,
    };

    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(readFile).toHaveBeenCalledTimes(2));

    useWorkspaceStore.getState().setRoot('/wsb');
    await vi.waitFor(() => expect(useWorkspaceStore.getState().rootSwitchesPending).toBe(0));
    useWorkspaceStore.getState().setRoot('/wsa');
    await vi.waitFor(() => expect(openPaths()).toEqual([A1, A2]));
    await vi.waitFor(() => expect(useWorkspaceStore.getState().rootSwitchesPending).toBe(0));

    useEditorStore.getState().closeTab(A2);
    expect(openPaths()).toEqual([A1]);

    release();
    await done;
    expect(openPaths()).toEqual([A1]);
  });
});

describe('盘上本窗段的根带尾分隔符(旧数据)', () => {
  it('启动读盘在途时切换文件夹,原文件夹的会话仍按盘上那一份存为快照', async () => {
    const { fs, readFile, release } = gatedFs();
    const { switchWorkspace, saved } = fakeMain();
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: startSnap('/wsa/') }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace,
    };

    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(readFile).toHaveBeenCalledTimes(2));
    expect(useWorkspaceStore.getState().root).toBe('/wsa');

    useWorkspaceStore.getState().setRoot('/wsb');
    release();
    await done;

    await vi.waitFor(() => expect(saved.has('/wsa')).toBe(true));
    expect(saved.get('/wsa')?.editor).toMatchObject({ openFilePaths: [A1, A2], activePath: A1 });
  });
});
