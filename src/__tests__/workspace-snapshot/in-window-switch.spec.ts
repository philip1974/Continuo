// @vitest-environment jsdom
// BDD: workspace-snapshot / 同一窗口切换 root(⌘O / 最近打开 / 拖入文件夹):切换前把当前文件夹的状态送 main 存为快照,
// 切到的文件夹有快照则恢复编辑器 tab / 展开 / 侧栏 / 搜索输入;没有则保持原有行为。复现 b:ws2 开着 w2.ts → 切到 ws3 → 切回 ws2,
// w2.ts 回来。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useExplorerStore } from '@/stores/explorer.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '@/stores/layout-ui.store';
import { __resetSearchForTest, searchHistory, useSearchStore } from '@/panels/Search/search-store';
import { clearEditorViewStates, groupFindStates } from '@/panels/Editor/editor-view-state-cache';
import {
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '@/lib/persist/explorer-persist';
import type { WorkspaceSwitchReply } from '../../../electron/shared/explorer-persistence-schema';
import { flushMicrotasks } from '../_helpers/async';

const SORT = { by: 'name', reverse: false } as const;
const W2 = '/ws2/w2.ts';

const FILES: Record<string, string> = { [W2]: 'two\n', '/ws2/other.ts': 'o\n', '/ws3/b.ts': 'b\n' };
const fs: EditorSessionFsApi = {
  readFile: vi.fn(async (p: string) =>
    FILES[p] === undefined ? { ok: false as const, code: 'FS_ENOENT', message: 'nf' } : { ok: true as const, data: FILES[p]! },
  ),
};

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
        layoutUi: { sidebarOpen: false, sidebarWidth: 300 },
        editor: { openFilePaths: [W2], activePath: W2 },
        search: { pattern: 'todo' },
      },
    ],
  };
}

type SwitchInput = Parameters<NonNullable<ExplorerPersistApi['switchWorkspace']>>[0];
type SwitchReply = { ok: true; data: SwitchInput['save'] | WorkspaceSwitchReply | null };
let switchWorkspace: ReturnType<typeof vi.fn<(input: SwitchInput) => Promise<SwitchReply>>>;
let onRestored: ReturnType<typeof vi.fn<() => void>>;

async function init(): Promise<void> {
  const api: ExplorerPersistApi = {
    read: async () => ({ ok: true, data: startSnap() }),
    write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    switchWorkspace,
  };
  await initExplorerPersistence(api, { fs, windowSeq: 0, onWorkspaceSnapshotRestored: onRestored });
}

const openPaths = (): string[] => useEditorStore.getState().tabs.map((t) => t.filePath);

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
  switchWorkspace = vi.fn(async () => ({ ok: true as const, data: null }));
  onRestored = vi.fn();
});

afterEach(() => setBeforeWorkspaceRootSwitch(null));

describe('切换 root 之前:当前文件夹的状态送 main 存为快照', () => {
  it('在关掉 root 外 tab 之前取状态(tab / 展开 / 侧栏 / 搜索),不带 windowSeq', async () => {
    await init();
    expect(openPaths()).toEqual([W2]);

    useWorkspaceStore.getState().setRoot('/ws3');

    expect(switchWorkspace).toHaveBeenCalledTimes(1);
    const { save, open } = switchWorkspace.mock.calls[0]![0];
    expect(open).toBe('/ws3');
    expect(save).toMatchObject({
      workspace: { root: '/ws2' },
      explorer: { expandedPaths: ['/ws2/src'] },
      layoutUi: { sidebarOpen: false, sidebarWidth: 300 },
      editor: { openFilePaths: [W2], activePath: W2 },
      search: { pattern: 'todo' },
    });
    expect(save).not.toHaveProperty('windowSeq');
  });

  it('切到同一文件夹 → 不发;从空窗口打开文件夹 → 不存(save=null)、只取新文件夹的快照', async () => {
    await init();
    useWorkspaceStore.getState().setRoot('/ws2/');
    expect(switchWorkspace).not.toHaveBeenCalled();

    useWorkspaceStore.getState().setRoot(null);
    useWorkspaceStore.getState().setRoot('/ws3');
    expect(switchWorkspace.mock.calls.map((c) => c[0].open)).toEqual([null, '/ws3']);
    expect(switchWorkspace.mock.calls[1]![0].save).toBeNull();
  });
});

describe('切到有快照的文件夹:恢复', () => {
  it('复现 b:ws2(w2.ts)→ ws3 → 切回 ws2,w2.ts 与侧栏 / 展开 / 搜索输入回来', async () => {
    await init();
    useWorkspaceStore.getState().setRoot('/ws3');
    await flushMicrotasks(5);
    expect(openPaths()).toEqual([]);
    const savedWs2 = switchWorkspace.mock.calls[0]![0].save!;
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: savedWs2 }));
    // 切到 ws3 后用户改了侧栏 / 搜索
    useLayoutUiStore.setState({ sidebarOpen: true });
    useSearchStore.setState({ pattern: 'ws3 query' });

    useWorkspaceStore.getState().setRoot('/ws2');

    await vi.waitFor(() => expect(openPaths()).toEqual([W2]));
    expect(useEditorStore.getState().activeTabId).toBe(W2);
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(false);
    expect([...useExplorerStore.getState().expandedPaths]).toEqual(['/ws2/src']);
    expect(useSearchStore.getState().pattern).toBe('todo');
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it('切到同一文件夹的另一写法(回复带 sameFolder)→ 保留的旧写法未保存 tab 改写为新写法,不与恢复出的 tab 重复,未保存内容保留', async () => {
    FILES['/real/ws2/w2.ts'] = 'two\n';
    FILES['/real/ws2/other.ts'] = 'o\n';
    await init();
    useEditorStore.getState().updateContent(W2, 'edited\n');
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/real/ws2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/real/ws2/other.ts', '/real/ws2/w2.ts'], activePath: '/real/ws2/w2.ts' },
        sameFolder: true,
      },
    }));

    useWorkspaceStore.getState().setRoot('/real/ws2');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(openPaths().sort()).toEqual(['/real/ws2/other.ts', '/real/ws2/w2.ts']);
    const w2 = useEditorStore.getState().tabs.find((t) => t.id === '/real/ws2/w2.ts');
    expect(w2).toMatchObject({ filePath: '/real/ws2/w2.ts', dirty: true, content: 'edited\n' });
    delete FILES['/real/ws2/w2.ts'];
    delete FILES['/real/ws2/other.ts'];
  });

  it('切到同一文件夹的另一写法(回复带 sameFolder)→ 各组记下的查找部件状态保留;别的文件夹仍丢弃(VSCode 换文件夹重载窗口)', async () => {
    const reply = (root: string, sameFolder: boolean) => async () => ({
      ok: true as const,
      data: {
        workspace: { root },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: [], activePath: null },
        ...(sameFolder ? { sameFolder: true as const } : null),
      },
    });
    const found = { open: true, search: 'secret', replace: '' };
    await init();
    groupFindStates.clear();
    groupFindStates.set('editor', found);
    groupFindStates.set('editor:gone', found);
    switchWorkspace.mockImplementationOnce(reply('/WS2', true));

    useWorkspaceStore.getState().setRoot('/WS2');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    // 只放回仍存在的组(组 id 按最小空号复用,不能让已关闭的组复活旧状态)
    expect([...groupFindStates]).toEqual([['editor', found]]);

    switchWorkspace.mockImplementationOnce(reply('/ws3', false));
    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2));
    expect(groupFindStates.size).toBe(0);
  });

  // 第 239 轮 A1-2:多组时 setRoot 关掉旧写法的干净 tab 会把组删空(commitGroups 丢空组),回复到达时组不在;恢复按快照同 id
  // 重建这些组 → 它们的查找状态也要放回(按「快照中将被恢复的组」判断,不按回复到达时的组)
  it('多组 + 同一文件夹另一写法 → 被 setRoot 删空、按快照同 id 重建的组也保留查找状态;切换前就不在的组不复活', async () => {
    FILES['/real/ws2/w2.ts'] = 'two\n';
    FILES['/real/ws2/other.ts'] = 'o\n';
    const base = startSnap();
    const snap: ExplorerSnapshot = {
      ...base,
      windows: [
        {
          ...base.windows[0]!,
          editor: {
            openFilePaths: [W2, '/ws2/other.ts'],
            activePath: W2,
            groups: [
              { id: 'editor', openFilePaths: [W2], activePath: W2 },
              { id: 'editor:2', openFilePaths: ['/ws2/other.ts'], activePath: '/ws2/other.ts' },
            ],
            activeGroup: 'editor',
          },
        },
      ],
    };
    const api: ExplorerPersistApi = {
      read: async () => ({ ok: true, data: snap }),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace,
    };
    await initExplorerPersistence(api, { fs, windowSeq: 0, onWorkspaceSnapshotRestored: onRestored });
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual(['editor', 'editor:2']);
    const one = { open: true, search: 'alpha', replace: '' };
    const two = { open: false, search: 'beta', replace: 'b' };
    groupFindStates.clear();
    groupFindStates.set('editor', one);
    groupFindStates.set('editor:2', two);
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/real/ws2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: {
          openFilePaths: ['/real/ws2/w2.ts', '/real/ws2/other.ts'],
          activePath: '/real/ws2/w2.ts',
          groups: [
            { id: 'editor', openFilePaths: ['/real/ws2/w2.ts'], activePath: '/real/ws2/w2.ts' },
            { id: 'editor:2', openFilePaths: ['/real/ws2/other.ts'], activePath: '/real/ws2/other.ts' },
            { id: 'editor:3', openFilePaths: ['/real/ws2/w2.ts'], activePath: '/real/ws2/w2.ts' },
          ],
          activeGroup: 'editor',
        },
        sameFolder: true,
      },
    }));

    useWorkspaceStore.getState().setRoot('/real/ws2');
    // setRoot 关掉旧写法的干净 tab:editor:2 被删空
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual(['editor']);

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual(['editor', 'editor:2', 'editor:3']);
    // editor:3 切换前不存在(没有记下的状态)→ 不凭空出现
    expect(new Map(groupFindStates)).toEqual(new Map([['editor', one], ['editor:2', two]]));

    // 快照组的文件读不出 → 组没重建,放回的状态也丢掉(之后新组复用 editor:2 不凭空弹出 beta)
    FILES['/real/WS2/w2.ts'] = 'two\n';
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/real/WS2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: {
          openFilePaths: ['/real/WS2/w2.ts', '/real/WS2/gone.ts'],
          activePath: '/real/WS2/w2.ts',
          groups: [
            { id: 'editor', openFilePaths: ['/real/WS2/w2.ts'], activePath: '/real/WS2/w2.ts' },
            { id: 'editor:2', openFilePaths: ['/real/WS2/gone.ts'], activePath: '/real/WS2/gone.ts' },
          ],
          activeGroup: 'editor',
        },
        sameFolder: true,
      },
    }));
    useWorkspaceStore.getState().setRoot('/real/WS2');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().groups.map((g) => g.id)).toEqual(['editor']);
    expect(new Map(groupFindStates)).toEqual(new Map([['editor', one]]));
    delete FILES['/real/ws2/w2.ts'];
    delete FILES['/real/ws2/other.ts'];
    delete FILES['/real/WS2/w2.ts'];
  });

  it('切到别的文件夹(回复不带 sameFolder)→ 旧文件夹的未保存 tab 原样保留,不改写', async () => {
    await init();
    useEditorStore.getState().updateContent(W2, 'edited\n');
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: { workspace: { root: '/ws3' }, explorer: { activePath: null, expandedPaths: [], sort: SORT }, editor: { openFilePaths: ['/ws3/b.ts'], activePath: '/ws3/b.ts' } } }));

    useWorkspaceStore.getState().setRoot('/ws3');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(openPaths().sort()).toEqual(['/ws2/w2.ts', '/ws3/b.ts']);
  });

  it('切走时保留的未保存 tab:切回后按快照顺序回到原位置(不被挪到最前);快照外的已开 tab 仍在恢复出的 tab 之前', async () => {
    FILES['/ws2/c.ts'] = 'c\n';
    FILES['/ws2/a.ts'] = 'a\n';
    await init();
    useEditorStore.getState().updateContent(W2, 'edited\n');
    useWorkspaceStore.getState().setRoot('/ws3');
    await flushMicrotasks(5);
    expect(openPaths()).toEqual([W2]);
    // ws3 里打开的未保存文件,切回 ws2 时同样保留(不在 ws2 快照里)
    useEditorStore.getState().openTab(createTab('/ws3/u.ts', 'u\n'));
    useEditorStore.getState().updateContent('/ws3/u.ts', 'u2\n');
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/ws2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/ws2/c.ts', W2, '/ws2/a.ts'], activePath: '/ws2/a.ts' },
      },
    }));

    useWorkspaceStore.getState().setRoot('/ws2');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(openPaths()).toEqual(['/ws3/u.ts', '/ws2/c.ts', W2, '/ws2/a.ts']);
    expect(useEditorStore.getState().activeTabId).toBe('/ws2/a.ts');
    expect(useEditorStore.getState().tabs.find((t) => t.id === W2)).toMatchObject({ dirty: true, content: 'edited\n' });
  });

  it('tab 顺序恢复不打乱固定区:保留下来的已固定 tab 仍在最左(快照无固定记录的旧数据也一样)', async () => {
    FILES['/ws2/c.ts'] = 'c\n';
    FILES['/ws2/a.ts'] = 'a\n';
    await init();
    useEditorStore.getState().updateContent(W2, 'edited\n');
    useEditorStore.getState().pinEditor(W2);
    useWorkspaceStore.getState().setRoot('/ws3');
    await flushMicrotasks(5);
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/ws2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/ws2/c.ts', W2, '/ws2/a.ts'], activePath: '/ws2/c.ts' },
      },
    }));

    useWorkspaceStore.getState().setRoot('/ws2');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(openPaths()).toEqual([W2, '/ws2/c.ts', '/ws2/a.ts']);
    const g = useEditorStore.getState();
    expect(g.stickyTabs?.get(g.activeGroupId)).toEqual([W2]);
  });

  it('快照里的文件已被删除 → 跳过它,其余照常恢复', async () => {
    await init();
    useWorkspaceStore.getState().setRoot('/ws3');
    await flushMicrotasks(5);
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/ws2' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/ws2/deleted.ts', '/ws2/other.ts'], activePath: '/ws2/deleted.ts' },
      },
    }));

    useWorkspaceStore.getState().setRoot('/ws2');

    await vi.waitFor(() => expect(openPaths()).toEqual(['/ws2/other.ts']));
  });

  it('快照没有搜索输入 / Markdown 模式(= 默认值)→ 回到默认,不带入上一个文件夹的搜索词、历史与模式,也不写进目标文件夹的快照', async () => {
    await init();
    useEditorStore.setState({ mode: 'edit' });
    searchHistory.pattern.add('todo');
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        workspace: { root: '/ws3' },
        explorer: { activePath: null, expandedPaths: [], sort: SORT },
        editor: { openFilePaths: ['/ws3/b.ts'], activePath: '/ws3/b.ts' },
      },
    }));

    useWorkspaceStore.getState().setRoot('/ws3');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useSearchStore.getState().pattern).toBe('');
    expect(searchHistory.pattern.entries()).toEqual([]);
    expect(useEditorStore.getState().mode).toBe('source');
    useWorkspaceStore.getState().setRoot('/ws2');
    const savedWs3 = switchWorkspace.mock.calls[1]![0].save!;
    expect(savedWs3.workspace.root).toBe('/ws3');
    expect(savedWs3).not.toHaveProperty('search');
    expect(savedWs3.editor).not.toHaveProperty('mode');
  });

  const ws3NoSearch = {
    workspace: { root: '/ws3' },
    explorer: { activePath: null, expandedPaths: [], sort: SORT },
    editor: { openFilePaths: ['/ws3/b.ts'], activePath: '/ws3/b.ts' },
  };

  it('换根时已按旧查询在新根重搜、快照搜索为默认 → 取消在途搜索、清空结果(输入框与结果一致)', async () => {
    await init();
    useSearchStore.getState().searchNow();
    expect(useSearchStore.getState().status).toBe('searching');
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: ws3NoSearch }));

    useWorkspaceStore.getState().setRoot('/ws3');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useSearchStore.getState()).toMatchObject({ pattern: '', status: 'idle', files: [], resultCount: 0 });
  });

  it('快照搜索与当前查询不同、换根已重搜 → 按快照的查询重搜(结果对应输入框)', async () => {
    const { coApi } = await import('@/lib/co-api');
    await init();
    useSearchStore.getState().searchNow();
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: { ...ws3NoSearch, search: { pattern: 'fixme' } } }));

    useWorkspaceStore.getState().setRoot('/ws3');

    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'fixme', status: 'searching' });
    const [, query, root] = vi.mocked(coApi.search.start).mock.calls.at(-1) as unknown as [string, { pattern: string }, string];
    expect([query.pattern, root]).toEqual(['fixme', '/ws3']);
  });

  it('从「无文件夹」打开文件夹 → 保留当前查询(不应用快照的搜索输入,快照省略也不清空),在新根重搜', async () => {
    await init();
    useWorkspaceStore.getState().setRoot(null);
    await flushMicrotasks(5);
    useSearchStore.getState().setPattern('hello');
    useSearchStore.getState().searchNow();
    expect(useSearchStore.getState().status).toBe('no-workspace');
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: { ...ws3NoSearch, search: { pattern: 'fixme' } } }));

    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'hello', status: 'searching' });

    useWorkspaceStore.getState().setRoot(null);
    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: ws3NoSearch }));
    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2));
    expect(useSearchStore.getState()).toMatchObject({ pattern: 'hello', status: 'searching' });
  });

  it('从「无文件夹」打开文件夹 → 搜索历史按该文件夹的快照恢复(快照省略 = 清空),上一个文件夹的历史不带进来', async () => {
    await init();
    useSearchStore.getState().recordHistory('pattern', 'from-ws2');
    useWorkspaceStore.getState().setRoot(null);
    await flushMicrotasks(5);
    switchWorkspace.mockImplementationOnce(async () => ({
      ok: true as const,
      data: { ...ws3NoSearch, search: { pattern: 'fixme', history: { pattern: ['fixme'] } } },
    }));

    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(useSearchStore.getState().pattern).toBe('todo');
    expect(searchHistory.pattern.entries()).toEqual(['fixme']);

    // 离开 ws3:快照里的历史是 ws3 的
    useWorkspaceStore.getState().setRoot(null);
    const saved = switchWorkspace.mock.calls.at(-1)![0].save!;
    expect(saved.search?.history).toEqual({ pattern: ['fixme'] });

    switchWorkspace.mockImplementationOnce(async () => ({ ok: true as const, data: ws3NoSearch }));
    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2));
    expect(useSearchStore.getState().pattern).toBe('todo');
    expect(searchHistory.pattern.entries()).toEqual([]);
  });
});

describe('没有快照 / 回复作废:保持原有行为', () => {
  it('没有快照 → 只关掉 root 外的 tab,侧栏 / 展开不动', async () => {
    await init();
    useWorkspaceStore.getState().setRoot('/ws3');
    await flushMicrotasks(5);
    expect(openPaths()).toEqual([]);
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(false);
    expect([...useExplorerStore.getState().expandedPaths]).toEqual(['/ws2/src']);
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('没有快照 → 搜索历史清空(工作区作用域,首次打开为空),离开时新文件夹的快照不含上一个文件夹的历史;查询保留', async () => {
    await init();
    useSearchStore.getState().recordHistory('pattern', 'from-ws2');

    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(searchHistory.pattern.entries()).toEqual([]));
    expect(useSearchStore.getState().pattern).toBe('todo');

    useWorkspaceStore.getState().setRoot('/ws4');
    const saved = switchWorkspace.mock.calls.at(-1)![0].save!;
    expect(saved.workspace.root).toBe('/ws3');
    expect(saved.search?.history).toBeUndefined();
  });

  it('从「无文件夹」打开没有快照的文件夹 → 搜索历史清空', async () => {
    await init();
    useSearchStore.getState().recordHistory('pattern', 'from-ws2');
    useWorkspaceStore.getState().setRoot(null);
    await flushMicrotasks(5);
    expect(searchHistory.pattern.entries()).toEqual(['from-ws2']);

    useWorkspaceStore.getState().setRoot('/ws3');
    await vi.waitFor(() => expect(searchHistory.pattern.entries()).toEqual([]));
    expect(useSearchStore.getState().pattern).toBe('todo');
  });

  it('回复到达前又切到别的文件夹 → 迟到的快照不应用', async () => {
    await init();
    let resolveFirst!: (v: SwitchReply) => void;
    switchWorkspace.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    useWorkspaceStore.getState().setRoot('/ws3');
    useWorkspaceStore.getState().setRoot('/ws4');
    resolveFirst({
      ok: true,
      data: {
        workspace: { root: '/ws3' },
        explorer: { activePath: null, expandedPaths: ['/ws3/lib'], sort: SORT },
        editor: { openFilePaths: ['/ws3/b.ts'], activePath: '/ws3/b.ts' },
      },
    });
    await flushMicrotasks(10);
    expect(openPaths()).toEqual([]);
    expect([...useExplorerStore.getState().expandedPaths]).not.toContain('/ws3/lib');
  });

  // 切到 ws3 后它的快照还没恢复完就切走:store 里还是上一个文件夹的状态(剔除后为空的编辑器、ws2 的侧栏 / 搜索词)。
  // 此前把它当作 ws3 的快照存回 main,覆盖了 ws3 原有的快照(tab / 展开 / 侧栏全丢)
  it('快照恢复完成前又切走 → 不把半途的状态存成该文件夹的快照;恢复完成后再切走照常存', async () => {
    await init();
    let resolveFirst!: (v: SwitchReply) => void;
    switchWorkspace.mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)));
    useWorkspaceStore.getState().setRoot('/ws3');
    useWorkspaceStore.getState().setRoot('/ws4');
    const second = switchWorkspace.mock.calls.at(-1)![0] as { save: unknown; open: string };
    expect(second).toEqual({ save: null, open: '/ws4' });
    resolveFirst({ ok: true, data: null });
    await flushMicrotasks(10);
    useWorkspaceStore.getState().setRoot('/ws5');
    const third = switchWorkspace.mock.calls.at(-1)![0] as { save: { workspace: { root: string } } | null; open: string };
    expect(third.save?.workspace.root).toBe('/ws4');
  });
});
