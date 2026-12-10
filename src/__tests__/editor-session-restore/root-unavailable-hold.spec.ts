// @vitest-environment jsdom
// BDD: editor-session-restore「启动时工作区根不可用」
// 启动时上次的工作区根不存在 / 不是目录 / 读不了(改名移走、卷没挂、换成同名文件):编辑器会话不清空写回 —— 本窗段的 editor
// 原样写回磁盘上的那份(组 / MRU / 预览 / 固定 / 视图状态都在),重启后根回来照常恢复。VSCode 根 stat 失败不恢复该文件夹窗口,
// 工作区存储不被改写(windowsMainService doGetPathsFromLastSession → resolveOpenable → doResolveFilePath)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerStore } from '../../stores/explorer.store';
import { usePinnedStore } from '../../stores/pinned.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '../../stores/layout-ui.store';
import {
  flushExplorerPersistence,
  initExplorerPersistence,
  rootAvailableFromFs,
  snapshotFromStores,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
  type ExplorerWindowEntry,
} from '../../lib/persist/explorer-persist';
import { mapNodeErrnoCode } from '../../../electron/main/ipc/fs/path-utils';

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

const EDITOR: NonNullable<ExplorerWindowEntry['editor']> = {
  openFilePaths: ['/w/a.ts', '/w/b.ts'],
  activePath: '/w/b.ts',
  mruPaths: ['/w/b.ts', '/w/a.ts'],
  stickyPaths: ['/w/a.ts'],
  viewStates: [{ path: '/w/a.ts', selection: { anchor: 3, head: 3 }, topLine: 2 }],
};

function snap(editor = EDITOR): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: ['/w'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: '/w' },
        explorer: { activePath: null, expandedPaths: ['/w/src'], sort: { by: 'name', reverse: false } },
        editor,
      },
    ],
  } as ExplorerSnapshot;
}

function makeApi(s: ExplorerSnapshot): ExplorerPersistApi & { write: ReturnType<typeof vi.fn> } {
  return {
    read: vi.fn(async () => ({ ok: true as const, data: s })),
    write: vi.fn(async () => ({ ok: true as const, data: undefined })),
  };
}

function makeFs(rootOk: boolean | 'reject'): EditorSessionFsApi {
  return {
    readFile: vi.fn(async (p: string) =>
      rootOk === true ? { ok: true as const, data: `// ${p}` } : { ok: false as const, code: 'FS_NOT_FOUND', message: 'gone' },
    ),
    rootAvailable: vi.fn(async () => {
      if (rootOk === 'reject') throw new Error('bridge');
      return rootOk;
    }),
  };
}

function writtenEntry(api: { write: ReturnType<typeof vi.fn> }): ExplorerWindowEntry {
  const calls = api.write.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return (calls[calls.length - 1]![0] as ExplorerSnapshot).windows[0]!;
}

describe('启动时工作区根不可用 → 编辑器会话原样保留', () => {
  it('根不可用:不恢复 tab,退出落盘写回磁盘上的整份 editor 段(不是空会话),展开状态也原样', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: makeFs(false) });
    expect(useEditorStore.getState().tabs).toEqual([]);
    await flushExplorerPersistence();
    const entry = writtenEntry(api);
    expect(entry.workspace.root).toBe('/w');
    expect(entry.editor).toEqual(EDITOR);
    expect(entry.explorer.expandedPaths).toEqual(['/w/src']);
  });

  it('根可用:照常恢复,写回当前会话', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: makeFs(true) });
    expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual(['/w/a.ts', '/w/b.ts']);
    useEditorStore.getState().closeTab('/w/b.ts');
    await flushExplorerPersistence();
    expect(writtenEntry(api).editor?.openFilePaths).toEqual(['/w/a.ts']);
  });

  it('根判定本身失败(桥异常)→ 按不可用处理(宁可保留)', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: makeFs('reject') });
    await flushExplorerPersistence();
    expect(writtenEntry(api).editor).toEqual(EDITOR);
  });

  it('保留期间切到别的文件夹:离开时存的文件夹快照带保留的会话;之后本窗段按新文件夹写', async () => {
    const api = makeApi(snap());
    const switchWorkspace = vi.fn(async () => ({ ok: true as const, data: null }));
    await initExplorerPersistence({ ...api, switchWorkspace }, { fs: makeFs(false) });
    useWorkspaceStore.getState().setRoot('/other');
    expect(switchWorkspace).toHaveBeenCalledTimes(1);
    const input = (switchWorkspace.mock.calls[0] as unknown as [{ save: { editor: unknown; workspace: { root: string } } }])[0];
    expect(input.save.workspace.root).toBe('/w');
    expect(input.save.editor).toEqual(EDITOR);
    useEditorStore.getState().openTab(createTab('/other/x.ts', 'x'));
    await flushExplorerPersistence();
    const entry = writtenEntry(api);
    expect(entry.workspace.root).toBe('/other');
    expect(entry.editor?.openFilePaths).toEqual(['/other/x.ts']);
    // 再回到原文件夹也不再沿用(恢复走文件夹快照)
    useWorkspaceStore.setState({ root: '/w' });
    expect(snapshotFromStores(undefined, 0).windows[0]!.editor?.openFilePaths).toEqual(['/other/x.ts']);
  });

  it('不传 rootAvailable(旧接线 / 测试)→ 行为不变,照常恢复', async () => {
    const api = makeApi(snap());
    const fs = makeFs(true);
    const { rootAvailable: _omit, ...plain } = fs;
    await initExplorerPersistence(api, { fs: plain });
    expect(useEditorStore.getState().tabs).toHaveLength(2);
  });
});

type R = Awaited<ReturnType<Parameters<typeof rootAvailableFromFs>[0]['stat']>>;
const fail = (code: string): R => ({ ok: false, code, message: code });
const OK: R = { ok: true, data: {} };
function judge(stat: R, listDir: R): Promise<boolean> {
  return rootAvailableFromFs({ stat: async () => stat, listDir: async () => listDir }, '/w');
}

describe('生产判定 rootAvailableFromFs:根 stat 失败(任何原因)/ 不是目录 / 无权限算不可用', () => {
  // 网络盘 / FUSE 挂载点失联:根 stat 的 errno 不在专门映射里 → FS_IO;listDir 第一步同样 stat 根,也是 FS_IO
  it.each(['EHOSTDOWN', 'ETIMEDOUT', 'ENXIO', 'ENOTCONN', 'ESTALE', 'EIO'])(
    '根 stat 失败 %s(映射为 FS_IO)→ 不可用,保留会话',
    async (errno) => {
      const code = mapNodeErrnoCode({ code: errno });
      expect(code).toBe('FS_IO');
      expect(await judge(fail(code), fail(code))).toBe(false);
    },
  );

  it.each(['FS_NOT_FOUND', 'FS_DENIED'])('根 stat 失败 %s → 不可用', async (code) => {
    expect(await judge(fail(code), fail(code))).toBe(false);
  });

  it.each([
    ['FS_NOT_FOUND', false],
    ['FS_NOT_DIRECTORY', false],
    ['FS_DENIED', false],
    // 根本身在(stat 成功),只是列不全 / 列的过程出错(opendir / readdir):照常恢复 tab
    ['FS_DIR_TOO_LARGE', true],
    ['FS_IO', true],
  ])('根 stat 成功、listDir 失败 %s → 可用 = %s', async (code, available) => {
    expect(await judge(OK, fail(code))).toBe(available);
  });

  it('根 stat 与 listDir 都成功 → 可用', async () => {
    expect(await judge(OK, { ok: true, data: [] })).toBe(true);
  });
});
