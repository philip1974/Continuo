// @vitest-environment jsdom
// BDD: editor-session-restore / 瞬时读不出而保留在持久化里的 tab 并回会话时:不超 schema 上限、独占的组与固定保留、
// 按相邻项回到原位置、Windows 上只差大小写的打开算同一文件(边界审计第 131 轮复审)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useExplorerStore } from '@/stores/explorer.store';
import { usePinnedStore } from '@/stores/pinned.store';
import { clearEditorViewStates, seedPersistedEditorViewState } from '@/panels/Editor/editor-view-state-cache';
import {
  flushExplorerPersistence,
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
  type ExplorerWindowEntry,
} from '@/lib/persist/explorer-persist';
import { ExplorerWritableSnapshotSchema } from '../../../electron/shared/explorer-persistence-schema';


type Editor = NonNullable<ExplorerWindowEntry['editor']>;
const SORT = { by: 'name', reverse: false } as const;

beforeEach(() => {
  clearEditorViewStates();
  useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
  });
});
afterEach(() => setBeforeWorkspaceRootSwitch(null));

function snapOf(editor: Editor, root = '/w'): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: [root] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [{ windowSeq: 0, workspace: { root }, explorer: { activePath: null, expandedPaths: [], sort: SORT }, editor }],
  } as ExplorerSnapshot;
}
type Api = ExplorerPersistApi & { write: ReturnType<typeof vi.fn> };
function makeApi(s: ExplorerSnapshot, extra?: Partial<ExplorerPersistApi>): Api {
  return {
    read: vi.fn(async () => ({ ok: true as const, data: s })),
    write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    ...extra,
  } as Api;
}
function last(api: Api): ExplorerSnapshot {
  const c = api.write.mock.calls;
  expect(c.length).toBeGreaterThan(0);
  return c[c.length - 1]![0] as ExplorerSnapshot;
}
type Bad = Record<string, string>; // path → code('REJECT' = reject)
function fsOf(bad: Bad): EditorSessionFsApi {
  return {
    readFile: vi.fn(async (p: string) => {
      const code = bad[p];
      if (code === 'REJECT') throw new Error('ipc');
      if (code !== undefined) return { ok: false as const, code, message: code };
      return { ok: true as const, data: `// ${p}` };
    }),
    rootAvailable: vi.fn(async () => true),
  } as EditorSessionFsApi;
}
const groupsNow = (): unknown => useEditorStore.getState().groups.map((g) => ({ id: g.id, tabIds: g.tabIds, active: g.activeTabId }));
const stickyNow = (): unknown => [...useEditorStore.getState().stickyTabs.entries()];

/** 第一次启动(bad 里的读不出)→ 开一个新 tab 触发写盘 → 返回写出的 editor 段。 */
async function firstRun(editor: Editor, bad: Bad): Promise<{ written: ExplorerSnapshot; editor: Editor | undefined }> {
  const api = makeApi(snapOf(editor));
  await initExplorerPersistence(api, { fs: fsOf(bad) });
  useEditorStore.getState().openTab(createTab('/w/zz.ts', 'z'));
  await flushExplorerPersistence();
  const written = last(api);
  expect(ExplorerWritableSnapshotSchema.safeParse(written).success).toBe(true);
  return { written, editor: written.windows[0]!.editor };
}

describe('保留的 tab 并回会话', () => {
  it('保留的视图状态追加后不超过 schema 上限(超出的丢保留的)—— 否则整份快照被 main 拒写', async () => {
    const paths = Array.from({ length: 256 }, (_, i) => `/w/f${i}.ts`);
    const editor = { openFilePaths: paths, activePath: paths[1]!, viewStates: paths.map((p) => ({ path: p, selection: { anchor: 1, head: 1 }, topLine: 1 })) } as Editor;
    const api = makeApi(snapOf(editor));
    await initExplorerPersistence(api, { fs: fsOf({ [paths[0]!]: 'FS_IO' }) });
    useEditorStore.getState().openTab(createTab('/w/new.ts', 'n'));
    seedPersistedEditorViewState('/w/new.ts', { selection: { anchor: 0, head: 0 }, topLine: 1 } as never);
    useEditorStore.getState().openTab(createTab('/w/new2.ts', 'n'));
    await flushExplorerPersistence();
    expect(ExplorerWritableSnapshotSchema.safeParse(last(api)).success).toBe(true);
  });
  it('保留的 tab 独占一个组(该组恢复时因空被丢)→ 写出的快照仍保留它的组与固定,下次启动回到该组', async () => {
    const { written, editor: e } = await firstRun({
      openFilePaths: ['/w/a.ts', '/w/c.ts', '/w/b.ts'], activePath: '/w/a.ts', activeGroup: 'editor',
      groups: [
        { id: 'editor', openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' },
        { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' },
        { id: 'editor:3', openFilePaths: ['/w/b.ts'], activePath: '/w/b.ts', stickyPaths: ['/w/b.ts'] },
      ],
    } as Editor, { '/w/b.ts': 'FS_IO' });
    const g3 = e?.groups?.find((g) => g.id === 'editor:3');
    expect(g3?.openFilePaths).toEqual(['/w/b.ts']);
    expect(g3?.stickyPaths).toEqual(['/w/b.ts']);
    expect(e?.groups?.map((g) => g.id)).toEqual(['editor', 'editor:2', 'editor:3']);
    // 第二次启动:读盘全部成功 → b.ts 回到 editor:3 且固定
    setBeforeWorkspaceRootSwitch(null);
    clearEditorViewStates();
    useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false });
    useEditorStore.setState({
      tabs: [], activeTabId: null, groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor',
      tabMru: new Map(), previewTabs: new Map(), stickyTabs: new Map(),
    });
    await initExplorerPersistence(makeApi(written), { fs: fsOf({}) });
    expect(groupsNow()).toContainEqual(expect.objectContaining({ id: 'editor:3', tabIds: ['/w/b.ts'] }));
    expect(stickyNow()).toContainEqual(['editor:3', expect.anything()]);
  });
  it('保留的 tab 之前的 tab 没了(文件已删)→ 仍排在它原来的后继之前', async () => {
    const { editor: e } = await firstRun({ openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts', '/w/d.ts'], activePath: '/w/c.ts' }, { '/w/a.ts': 'FS_NOT_FOUND', '/w/b.ts': 'FS_IO' });
    expect(e?.openFilePaths).toEqual(['/w/b.ts', '/w/c.ts', '/w/d.ts', '/w/zz.ts']);
  });
  it('Windows:保留的是 C:\\w\\B.ts,用户打开 C:\\w\\b.ts → 同一文件,释放保留', async () => {
    Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
    try {
      const api = makeApi(snapOf({ openFilePaths: ['C:\\w\\a.ts', 'C:\\w\\B.ts'], activePath: 'C:\\w\\a.ts' }, 'C:\\w'));
      await initExplorerPersistence(api, { fs: fsOf({ 'C:\\w\\B.ts': 'FS_IO' }) });
      useEditorStore.getState().openTab(createTab('C:\\w\\b.ts', 'b'));
      await flushExplorerPersistence();
      expect(last(api).windows[0]!.editor?.openFilePaths).toEqual(['C:\\w\\a.ts', 'C:\\w\\b.ts']);
    } finally {
      delete (window.navigator as unknown as { platform?: string }).platform;
    }
  });
});
