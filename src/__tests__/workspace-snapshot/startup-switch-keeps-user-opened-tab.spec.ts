// @vitest-environment jsdom
// BDD: workspace-snapshot / 启动恢复的编辑器 tab 还在读盘(Splash 已放行)时,用户在原文件夹 /w 新开了 /w/u.ts,随即切到 /x:
//   为 /w 存的快照须含上次会话的 tab 与用户新开的 /w/u.ts(切回 /w 时它还在)。现状:切换钩子在启动读盘期间直接用盘上那份
//   会话(startupRestoring.editor),用户此间新开的 tab 不进快照;它是干净 tab,切到 /x 时按设计被关掉 → 切回 /w 后丢失。
//   同一时刻关窗的立即落盘(restoringEditorOverlay)已含该 tab,两条路径不一致。VSCode:切换文件夹时按编辑器组模型序列化
//   原工作区的编辑器,模型里开着的编辑器都在,不因另一批编辑器还在解析而少存。(既有缺陷,自 8a21cab31)(边界审计第 277 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useExplorerStore } from '../../stores/explorer.store';
import { usePinnedStore } from '../../stores/pinned.store';
import { SIDEBAR_DEFAULT_WIDTH, useLayoutUiStore } from '../../stores/layout-ui.store';
import {
  initExplorerPersistence,
  type EditorSessionFsApi,
  type ExplorerPersistApi,
  type ExplorerSnapshot,
} from '../../lib/persist/explorer-persist';

const INITIAL_EDITOR = useEditorStore.getInitialState();
const EXPLORER = { activePath: null, expandedPaths: [], sort: { by: 'name' as const, reverse: false } };

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState(INITIAL_EDITOR, true);
});

describe('启动恢复读盘途中切换文件夹:原文件夹快照含用户此间新开的 tab', () => {
  it('/w 的快照含 /w/a.ts、/w/b.ts 与用户新开的 /w/u.ts', async () => {
    const disk = {
      version: 3,
      workspace: { recentRoots: ['/w'] },
      pinned: { paths: [] },
      nextWindowSeq: 1,
      windows: [
        {
          windowSeq: 0,
          workspace: { root: '/w' },
          explorer: EXPLORER,
          editor: { openFilePaths: ['/w/a.ts', '/w/b.ts'], activePath: '/w/b.ts' },
        },
      ],
    } as unknown as ExplorerSnapshot;
    const switchWorkspace = vi.fn<NonNullable<ExplorerPersistApi['switchWorkspace']>>(async () => ({
      ok: true as const,
      data: null,
    }));
    const api: ExplorerPersistApi = {
      read: vi.fn(async () => ({ ok: true as const, data: disk })),
      write: vi.fn(async () => ({ ok: true as const, data: undefined })),
      switchWorkspace,
    };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fs: EditorSessionFsApi & { readFile: ReturnType<typeof vi.fn> } = {
      readFile: vi.fn(async (p: string) => {
        await gate;
        return { ok: true as const, data: `// ${p}` };
      }),
    };
    const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledWith('/w/a.ts'));

    useEditorStore.getState().openTab(createTab('/w/u.ts', 'u\n')); // 读盘期间用户新开
    useWorkspaceStore.getState().setRoot('/x');
    await vi.waitFor(() => expect(switchWorkspace).toHaveBeenCalledTimes(1));
    const saved = switchWorkspace.mock.calls[0]![0].save;
    release();
    await done;

    expect(saved?.workspace.root).toBe('/w');
    expect(saved?.editor?.openFilePaths).toEqual(['/w/a.ts', '/w/b.ts', '/w/u.ts']);
  });
});
