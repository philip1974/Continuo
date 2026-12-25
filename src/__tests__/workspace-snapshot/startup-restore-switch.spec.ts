// @vitest-environment jsdom
// BDD: workspace-snapshot / 启动恢复读盘在途时切换文件夹:两边的会话都不丢(边界审计第 199 轮)
// 启动恢复还在读上次会话的 tab(Splash 已放行)时切换文件夹:原文件夹的会话仍要存为快照,切到的文件夹的快照仍要恢复。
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
const W2 = '/ws2/w2.ts';
const B3 = '/ws3/b.ts';

function startSnap(): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: ['/ws2'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: '/ws2' },
        explorer: { activePath: null, expandedPaths: ['/ws2/src'], sort: SORT },
        editor: { openFilePaths: [W2], activePath: W2 },
      },
    ],
  };
}

type SwitchInput = Parameters<NonNullable<ExplorerPersistApi['switchWorkspace']>>[0];

beforeEach(() => {
  clearEditorViewStates();
  __resetSearchForTest();
  useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false });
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

describe('启动恢复的 tab 读盘在途时切换文件夹', () => {
  it('原文件夹的会话存为快照(不被新文件夹的空会话顶掉),切到的文件夹的快照照常恢复', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fs: EditorSessionFsApi = {
      readFile: vi.fn(async (p: string) => {
        if (p === W2) await gate;
        return { ok: true as const, data: 'text\n' };
      }),
    };
    const switchWorkspace = vi.fn(async (_input: SwitchInput) => ({
      ok: true as const,
      data: {
        workspace: { root: '/ws3' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [B3], activePath: B3 },
      },
    }));
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: startSnap() }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace,
    };

    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledWith(W2));
    // Splash 只等 root 恢复:此刻用户已可操作
    expect(useWorkspaceStore.getState().rootRestored).toBe(true);

    useWorkspaceStore.getState().setRoot('/ws3');
    release();
    await done;

    await vi.waitFor(() => expect(switchWorkspace).toHaveBeenCalledTimes(1));
    const { save, open } = switchWorkspace.mock.calls[0]![0];
    expect(open).toBe('/ws3');
    expect(save).toMatchObject({ workspace: { root: '/ws2' }, editor: { openFilePaths: [W2], activePath: W2 } });
    await vi.waitFor(() => expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([B3]));
  });
});
