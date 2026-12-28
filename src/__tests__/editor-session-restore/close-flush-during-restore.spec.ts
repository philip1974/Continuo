// @vitest-environment jsdom
// BDD: editor-session-restore / 启动恢复的编辑器 tab 还在读盘时(慢盘 / 网络盘,Splash 已在 rootRestored 放行)关窗 / 退出:
// 用户在此期间做的改动(新打开的文件、切到的文件夹)在关窗立即落盘(flushExplorerPersistence)时写盘,重启后仍在。
// 现状:写订阅与立即落盘句柄要等 tab 读盘结束才注册,这段时间 flush 是 no-op,ack 后窗口销毁,改动丢失(重启回到旧文件夹 /
// 少了刚开的文件)。VSCode 关窗 / 退出时无条件 flush 工作区存储与窗口状态(StorageMainService onWillShutdown),不看会话恢复是否结束。(边界审计第 274 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerStore } from '../../stores/explorer.store';
import { usePinnedStore } from '../../stores/pinned.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '../../stores/layout-ui.store';
import {
  flushExplorerPersistence,
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '../../lib/persist/explorer-persist';

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

const SNAP = {
  version: 3,
  workspace: { recentRoots: ['/w'] },
  pinned: { paths: [] },
  nextWindowSeq: 1,
  windows: [
    {
      windowSeq: 0,
      workspace: { root: '/w' },
      explorer: { activePath: null, expandedPaths: [], sort: { by: 'name', reverse: false } },
      editor: { openFilePaths: ['/w/a.ts'], activePath: '/w/a.ts' },
    },
  ],
} as unknown as ExplorerSnapshot;

function setup(): {
  api: ExplorerPersistApi & { write: ReturnType<typeof vi.fn> };
  fs: EditorSessionFsApi & { readFile: ReturnType<typeof vi.fn> };
  release: () => void;
} {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  return {
    api: {
      read: vi.fn(async () => ({ ok: true as const, data: SNAP })),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    },
    fs: {
      // 恢复读盘挂起(慢盘 / 网络盘),由测试放行
      readFile: vi.fn(async (p: string) => {
        await gate;
        return { ok: true as const, data: `// ${p}` };
      }),
    },
    release,
  };
}

function lastEntry(api: { write: ReturnType<typeof vi.fn> }): ExplorerSnapshot['windows'][number] {
  const calls = api.write.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return (calls[calls.length - 1]![0] as ExplorerSnapshot).windows[0]!;
}

describe('启动 tab 恢复读盘途中关窗', () => {
  it('恢复期间用户新打开的文件在关窗 flush 时落盘', async () => {
    const { api, fs, release } = setup();
    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(1));
    expect(useWorkspaceStore.getState().rootRestored).toBe(true);

    useEditorStore.getState().openTab(createTab('/w/c.ts', 'c'));
    await flushExplorerPersistence(); // 关窗 / 退出的立即落盘

    expect(lastEntry(api).editor?.openFilePaths).toContain('/w/c.ts');
    // 还在读盘、没恢复成 tab 的上次会话 tab 仍留在会话里(不按半途的 store 写丢)
    expect(lastEntry(api).editor?.openFilePaths).toContain('/w/a.ts');
    release();
    await done;
  });

  it('恢复期间用户切到的文件夹在关窗 flush 时落盘', async () => {
    const { api, fs, release } = setup();
    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(1));

    useWorkspaceStore.getState().setRoot('/x');
    await flushExplorerPersistence();

    expect(lastEntry(api).workspace.root).toBe('/x');
    release();
    await done;
  });
});
