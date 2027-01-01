// @vitest-environment jsdom
// BDD: welcome-page / 启动恢复的编辑器 tab 还在读盘(Splash 已放行)时用户切到另一个有会话快照的文件夹:启动恢复那一轮作废(root 已变),
// 启动编辑器判断此刻看到 0 个 tab 就打开了欢迎页,随后切到的文件夹的 tab 恢复出来 → 欢迎页与恢复出的编辑器并存。
// VSCode:打开另一个文件夹后有恢复的编辑器就不开欢迎页(StartupPageRunnerContribution 看 !editorService.activeEditor);
// Continuo 自身在启动恢复完成后再切换时也不开(边界审计第 228 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({
  coApp: { editor: { openFile: vi.fn() }, panels: { get: () => undefined }, settingItems: { get: () => undefined } },
}));

import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore } from '@/stores/editor.store';
import { useExplorerStore } from '@/stores/explorer.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '@/stores/layout-ui.store';
import { __resetSearchForTest } from '@/panels/Search/search-store';
import { clearEditorViewStates } from '@/panels/Editor/editor-view-state-cache';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { runStartupEditor, WELCOME_PANEL_ID } from '@/panels/Welcome/startup-editor';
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
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [W2], activePath: W2 },
      },
    ],
  };
}

/** 伪 dock:只有一个空编辑器组面板;addPanel 记录 id。 */
function fakeDock(): { api: unknown; added: string[] } {
  const added: string[] = [];
  const group = { activePanel: undefined as unknown };
  const panels: { id: string; view: { contentComponent: string }; group: unknown }[] = [
    { id: 'editor', view: { contentComponent: 'editor' }, group },
  ];
  const api = {
    panels,
    groups: [],
    activeGroup: undefined,
    activePanel: undefined,
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (o: { id: string; component: string }) => {
      added.push(o.id);
      const panel = { id: o.id, view: { contentComponent: o.component }, group };
      panels.push(panel);
      group.activePanel = panel;
      return { id: o.id, api: { setActive: () => {} }, view: { content: { element: document.createElement('div') } } };
    },
  };
  return { api, added };
}

function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((r) => {
    open = r;
  });
  return { wait, open };
}

beforeEach(() => {
  clearEditorViewStates();
  __resetSearchForTest();
  window.sessionStorage.clear();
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

afterEach(() => {
  setBeforeWorkspaceRootSwitch(null);
  setDockApi(null);
});

describe('启动恢复读盘在途时切到有快照的文件夹', () => {
  it('切到的文件夹恢复出编辑器 → 不自动打开欢迎页', async () => {
    const w2Read = gate();
    const b3Read = gate();
    const fs: EditorSessionFsApi = {
      readFile: vi.fn(async (p: string) => {
        if (p === W2) await w2Read.wait;
        if (p === B3) await b3Read.wait;
        return { ok: true as const, data: 'text\n' };
      }),
    };
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: startSnap() }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace: vi.fn(async () => ({
        ok: true as const,
        data: {
          workspace: { root: '/ws3' },
          explorer: { activePath: null, expandedPaths: [], sort: SORT },
          editor: { openFilePaths: [B3], activePath: B3 },
        },
      })),
    };
    const dock = fakeDock();
    setDockApi(dock.api as never);

    // 同 main-app:启动恢复结束后跑启动编辑器判断
    const startup = initExplorerPersistence(api, { fs, windowSeq: 0 }).then(() => runStartupEditor());
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledWith(W2));
    expect(useWorkspaceStore.getState().rootRestored).toBe(true);

    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledWith(B3));
    w2Read.open();
    // 启动恢复读完后才放行切到的文件夹的读盘(此前启动编辑器判断就在这两者之间进行)
    await vi.waitFor(() => expect(dock.added.length > 0 || useEditorStore.getState().tabs.length === 0).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    b3Read.open();
    await startup;

    await vi.waitFor(() => expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([B3]));
    expect(dock.added).not.toContain(WELCOME_PANEL_ID);
  });
});
