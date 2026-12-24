// @vitest-environment jsdom
// BDD: editor-session-restore / 瞬时读不出而保留的 tab 并回会话时,两次启动之间组的形态变了(拆组 / 关组 / 组因空被丢 / 组数到上限):
// 组数不超上限、固定不丢、回到原组(边界审计第 132 轮复审)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useExplorerStore } from '@/stores/explorer.store';
import { usePinnedStore } from '@/stores/pinned.store';
import { clearEditorViewStates } from '@/panels/Editor/editor-view-state-cache';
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

function reset(): void {
  setBeforeWorkspaceRootSwitch(null);
  clearEditorViewStates();
  useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useEditorStore.setState({
    tabs: [], activeTabId: null, groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor',
    mode: 'source', tabMru: new Map(), previewTabs: new Map(), stickyTabs: new Map(), groupMru: [],
  });
}
beforeEach(reset);
afterEach(() => setBeforeWorkspaceRootSwitch(null));

function snapOf(editor: Editor, root = '/w'): ExplorerSnapshot {
  return {
    version: 3, workspace: { recentRoots: [root] }, pinned: { paths: [] }, nextWindowSeq: 1,
    windows: [{ windowSeq: 0, workspace: { root }, explorer: { activePath: null, expandedPaths: [], sort: SORT }, editor }],
  } as ExplorerSnapshot;
}
type Api = ExplorerPersistApi & { write: ReturnType<typeof vi.fn> };
function makeApi(s: ExplorerSnapshot): Api {
  return { read: vi.fn(async () => ({ ok: true as const, data: s })), write: vi.fn(async () => ({ ok: true as const, data: undefined })) } as Api;
}
type Bad = Record<string, string>;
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
const storeNow = (): unknown => {
  const s = useEditorStore.getState();
  return {
    groups: s.groups.map((g) => ({ id: g.id, tabIds: g.tabIds, active: g.activeTabId })),
    activeGroupId: s.activeGroupId,
    sticky: [...s.stickyTabs.entries()],
    preview: [...s.previewTabs.entries()],
  };
};
/** 一次启动:读盘(bad 读不出)→ act → 写盘。返回写出的整份快照、editor 段、schema 是否通过。 */
async function run(input: ExplorerSnapshot, bad: Bad, act?: () => void): Promise<{ written: ExplorerSnapshot; editor: Editor | undefined; schemaOk: boolean; store: unknown }> {
  reset();
  const api = makeApi(input);
  await initExplorerPersistence(api, { fs: fsOf(bad) });
  const afterRestore = storeNow();
  if (act) act();
  else {
    useEditorStore.getState().openTab(createTab('/w/zz.ts', 'z'));
  }
  await flushExplorerPersistence();
  const c = api.write.mock.calls;
  expect(c.length).toBeGreaterThan(0);
  const written = c[c.length - 1]![0] as ExplorerSnapshot;
  const parsed = ExplorerWritableSnapshotSchema.safeParse(written);
  return { written, editor: written.windows[0]!.editor, schemaOk: parsed.success, store: afterRestore };
}
const ed = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();


/** 第二次启动(全部读得到)后的编辑器 store。 */
async function second(written: ExplorerSnapshot): Promise<ReturnType<typeof useEditorStore.getState>> {
  reset();
  await initExplorerPersistence(makeApi(written), { fs: fsOf({}) });
  return useEditorStore.getState();
}

describe('保留的 tab 并回会话:组的形态变了', () => {
  it('16 个组(id 不连续)其中一组只含保留的 tab;用户新拆一组 → 写出的快照不得超过 EDITOR_GROUPS_MAX(否则整份被 main 拒写)', async () => {
    const ids = ['editor', ...Array.from({ length: 15 }, (_, i) => `editor:${i + 3}`)];
    const groups = ids.map((id, i) => ({ id, openFilePaths: [i === 15 ? '/w/b.ts' : `/w/f${i}.ts`], activePath: i === 15 ? '/w/b.ts' : `/w/f${i}.ts` }));
    const r = await run(snapOf({ openFilePaths: groups.map((g) => g.openFilePaths[0]!), activePath: '/w/f0.ts', activeGroup: 'editor', groups } as Editor), { '/w/b.ts': 'FS_IO' }, () => {
      expect(ed().splitGroup('editor', 'editor:2', '/w/f0.ts')).toBe(true);
    });
    expect(r.editor?.groups?.length).toBeLessThanOrEqual(16);
    expect(r.schemaOk).toBe(true);
  });
  it('上次多组、保留的固定 tab 所在组还在;用户关掉另一个组(变单组)→ 固定应保留', async () => {
    const r = await run(snapOf({
      openFilePaths: ['/w/p.ts', '/w/a.ts', '/w/c.ts'], activePath: '/w/a.ts', activeGroup: 'editor',
      groups: [{ id: 'editor', openFilePaths: ['/w/p.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts'] }, { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' }],
    } as Editor), { '/w/p.ts': 'FS_IO' }, () => { ed().removeGroup('editor:2', 'none'); });
    expect(r.schemaOk).toBe(true);
    expect(r.editor?.openFilePaths).toEqual(['/w/p.ts', '/w/a.ts']);
    expect(r.editor?.stickyPaths).toEqual(['/w/p.ts']);
    const s = await second(r.written);
    expect([...s.stickyTabs.entries()]).toEqual([['editor', ['/w/p.ts']]]);
  });
  it('同上,另一个组是因文件已删而消失(无用户操作)', async () => {
    const r = await run(snapOf({
      openFilePaths: ['/w/p.ts', '/w/a.ts', '/w/c.ts'], activePath: '/w/a.ts', activeGroup: 'editor',
      groups: [{ id: 'editor', openFilePaths: ['/w/p.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts'] }, { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' }],
    } as Editor), { '/w/p.ts': 'FS_IO', '/w/c.ts': 'FS_NOT_FOUND' });
    expect(r.editor?.stickyPaths).toEqual(['/w/p.ts']);
  });
  it('上次单组、保留的固定 tab;用户拆出一组(变多组)→ 下次启动 p 应回到原组并保持固定', async () => {
    const r = await run(snapOf({ openFilePaths: ['/w/p.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts'] } as Editor), { '/w/p.ts': 'FS_IO' }, () => {
      expect(ed().splitGroup('editor', 'editor:2', '/w/a.ts')).toBe(true);
    });
    expect(r.schemaOk).toBe(true);
    const s = await second(r.written);
    expect(s.groups.find((g) => g.id === 'editor')?.tabIds).toEqual(['/w/p.ts', '/w/a.ts']);
    expect(s.stickyTabs.get('editor')).toEqual(['/w/p.ts']);
  });
});

const tabsOf = (): string[] => useEditorStore.getState().tabs.map((t) => t.id);
const noop = (): void => {
  useExplorerStore.setState({ expandedPaths: new Set(['/w/x']) });
};

describe('保留的 tab 并回会话:固定顺序与单组 groups(第 133 轮复审)', () => {
  it('R1 固定的 tab 瞬时读不出一次:下次启动(读得到)固定顺序应与原来一致 [p, q]', async () => {
    const input = snapOf({ openFilePaths: ['/w/p.ts', '/w/q.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts', '/w/q.ts'] } as Editor);
    // 对照:全读得到
    await second(input);
    const base = { tabs: tabsOf(), sticky: useEditorStore.getState().stickyTabs.get('editor') };
    expect(base).toEqual({ tabs: ['/w/p.ts', '/w/q.ts', '/w/a.ts'], sticky: ['/w/p.ts', '/w/q.ts'] });
    const r = await run(input, { '/w/p.ts': 'FS_IO' }, noop);
    expect(r.schemaOk).toBe(true);
    expect(r.editor?.openFilePaths).toEqual(['/w/p.ts', '/w/q.ts', '/w/a.ts']);
    const s = await second(r.written);
    expect({ written: r.editor?.stickyPaths, tabs: s.tabs.map((t) => t.id), sticky: s.stickyTabs.get('editor') }).toEqual({
      written: ['/w/p.ts', '/w/q.ts'], tabs: ['/w/p.ts', '/w/q.ts', '/w/a.ts'], sticky: ['/w/p.ts', '/w/q.ts'],
    });
  });
  it('R1b 同上,多组形态', async () => {
    const input = snapOf({
      openFilePaths: ['/w/p.ts', '/w/q.ts', '/w/a.ts', '/w/c.ts'], activePath: '/w/a.ts', activeGroup: 'editor',
      groups: [{ id: 'editor', openFilePaths: ['/w/p.ts', '/w/q.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts', '/w/q.ts'] }, { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' }],
    } as Editor);
    const r = await run(input, { '/w/p.ts': 'FS_IO' }, noop);
    const s = await second(r.written);
    expect({ written: r.editor?.groups?.[0]?.stickyPaths, tabs: s.groups[0]!.tabIds, sticky: s.stickyTabs.get('editor') }).toEqual({
      written: ['/w/p.ts', '/w/q.ts'], tabs: ['/w/p.ts', '/w/q.ts', '/w/a.ts'], sticky: ['/w/p.ts', '/w/q.ts'],
    });
  });
  it('R2 磁盘上 groups 只有 1 个(读回端按单组处理):保留的固定 tab 不应另起一个组、不应丢固定', async () => {
    const input = snapOf({ openFilePaths: ['/w/p.ts', '/w/a.ts'], activePath: '/w/a.ts', stickyPaths: ['/w/p.ts'], groups: [{ id: 'editor:5', openFilePaths: ['/w/p.ts', '/w/a.ts'], activePath: '/w/a.ts' }], activeGroup: 'editor:5' } as Editor);
    // 对照:全读得到 → 单组、p 固定
    const s0 = await second(input);
    expect({ n: s0.groups.length, sticky: [...s0.stickyTabs.entries()] }).toEqual({ n: 1, sticky: [['editor', ['/w/p.ts']]] });
    const r = await run(input, { '/w/p.ts': 'FS_IO' }, noop);
    const s = await second(r.written);
    expect({ groupsWritten: r.editor?.groups?.length ?? 1, n: s.groups.length, sticky: [...s.stickyTabs.entries()] }).toEqual({ groupsWritten: 1, n: 1, sticky: [['editor', ['/w/p.ts']]] });
  });
  it('保留的 tab 只在顶层(不在任何组;写出端到组数上限时的形态),另一组因文件已删消失(变单组)→ 不应丢', async () => {
    const input = snapOf({
      openFilePaths: ['/w/a.ts', '/w/c.ts', '/w/p.ts'], activePath: '/w/a.ts', activeGroup: 'editor',
      groups: [{ id: 'editor', openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' }, { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' }],
    } as Editor);
    // 对照:组都还在 → p 留在顶层
    const keep = await run(input, { '/w/p.ts': 'FS_IO' }, noop);
    expect(keep.editor?.openFilePaths).toEqual(['/w/a.ts', '/w/c.ts', '/w/p.ts']);
    const r = await run(input, { '/w/p.ts': 'FS_IO', ['/w/c.ts']: 'FS_NOT_FOUND' }, noop);
    expect(r.schemaOk).toBe(true);
    expect(r.editor?.openFilePaths).toContain('/w/p.ts');
  });
});
