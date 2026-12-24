// @vitest-environment jsdom
// BDD: editor-session-restore / 恢复时单个文件**瞬时**读不出(IO 错 / 无权限 / IPC 异常;不是「找不到」)→ 该 tab 留在持久化里,
// 下次启动再试(边界审计第 130 轮)。「找不到」照旧剔除;用户自己打开了该文件 → 以打开的为准。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerStore } from '../../stores/explorer.store';
import { usePinnedStore } from '../../stores/pinned.store';
import {
  flushExplorerPersistence,
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
  type ExplorerWindowEntry,
} from '../../lib/persist/explorer-persist';

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

function snap(): ExplorerSnapshot {
  return {
    version: 3,
    workspace: { recentRoots: ['/w'] },
    pinned: { paths: [] },
    nextWindowSeq: 1,
    windows: [
      {
        windowSeq: 0,
        workspace: { root: '/w' },
        explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
        editor: {
          openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
          activePath: '/w/b.ts',
          stickyPaths: ['/w/b.ts'],
          viewStates: [{ path: '/w/b.ts', selection: { anchor: 3, head: 3 }, topLine: 2 }],
        },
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
function lastEntry(api: { write: ReturnType<typeof vi.fn> }): ExplorerWindowEntry {
  const calls = api.write.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return (calls[calls.length - 1]![0] as ExplorerSnapshot).windows[0]!;
}
const fsWith = (bad: (p: string) => Promise<never> | { ok: false; code: string; message: string }): EditorSessionFsApi => ({
  readFile: vi.fn(async (p: string) => (p === '/w/b.ts' ? bad(p) : { ok: true as const, data: `// ${p}` })),
  rootAvailable: vi.fn(async () => true),
});

describe('会话恢复:单文件读盘瞬时失败', () => {
  for (const [name, bad] of [
    ['FS_IO', () => ({ ok: false as const, code: 'FS_IO', message: 'EIO' })],
    ['FS_DENIED', () => ({ ok: false as const, code: 'FS_DENIED', message: 'EACCES' })],
    ['reject(IPC 超时)', () => Promise.reject(new Error('timeout'))],
  ] as const) {
    it(`${name}:b.ts 未恢复;之后任一会话变化写盘 → b.ts 连同固定 / 视图状态仍在持久化里(原位置)`, async () => {
      const api = makeApi(snap());
      await initExplorerPersistence(api, { fs: fsWith(bad as never) });
      expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual(['/w/a.ts', '/w/c.ts']);
      // 用户随手开一个文件(任何会话变化)
      useEditorStore.getState().openTab(createTab('/w/d.ts', 'd'));
      await flushExplorerPersistence();
      const e = lastEntry(api);
      expect(e.editor?.openFilePaths).toEqual(['/w/a.ts', '/w/b.ts', '/w/c.ts', '/w/d.ts']);
      expect(e.editor?.stickyPaths).toEqual(['/w/b.ts']);
      expect(e.editor?.viewStates?.map((v) => v.path)).toEqual(['/w/b.ts']);
    });
  }
  it('对照 FS_NOT_FOUND:b.ts 被剔除', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: fsWith(() => ({ ok: false as const, code: 'FS_NOT_FOUND', message: 'x' })) });
    useEditorStore.getState().openTab(createTab('/w/d.ts', 'd'));
    await flushExplorerPersistence();
    expect(lastEntry(api).editor?.openFilePaths).toEqual(['/w/a.ts', '/w/c.ts', '/w/d.ts']);
  });
  it('FS_IO 且之后没有任何会话变化:退出 flush 也不把 b.ts 写掉', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: fsWith(() => ({ ok: false as const, code: 'FS_IO', message: 'EIO' })) });
    await flushExplorerPersistence();
    const calls = api.write.mock.calls;
    const paths = calls.length === 0 ? 'NO_WRITE' : (calls[calls.length - 1]![0] as ExplorerSnapshot).windows[0]!.editor?.openFilePaths;
    expect(paths === 'NO_WRITE' || (paths as string[]).includes('/w/b.ts')).toBe(true);
  });
  it('用户随后自己打开了 b.ts → 释放保留,以打开的为准(关掉后不再回来);换文件夹 → 不带进新文件夹', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: fsWith(() => ({ ok: false as const, code: 'FS_IO', message: 'EIO' })) });
    useEditorStore.getState().openTab(createTab('/w/b.ts', 'b'));
    await flushExplorerPersistence();
    expect(lastEntry(api).editor?.openFilePaths).toEqual(['/w/a.ts', '/w/c.ts', '/w/b.ts']);
    useEditorStore.getState().closeTab('/w/b.ts');
    await flushExplorerPersistence();
    expect(lastEntry(api).editor?.openFilePaths).toEqual(['/w/a.ts', '/w/c.ts']);
  });

  it('换文件夹 → 保留的 tab 不带进新文件夹的会话', async () => {
    const api = makeApi(snap());
    await initExplorerPersistence(api, { fs: fsWith(() => ({ ok: false as const, code: 'FS_IO', message: 'EIO' })) });
    useWorkspaceStore.getState().setRoot('/w2');
    await flushExplorerPersistence();
    expect(lastEntry(api).editor?.openFilePaths ?? []).not.toContain('/w/b.ts');
  });
});
