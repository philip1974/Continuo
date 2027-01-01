// @vitest-environment jsdom
// BDD: workspace-snapshot / 同一窗口从 /x 切到有快照的 /w,/x 下有未保存改动的 tab 按设计留在窗口里;/w 快照的 tab 还在读盘时
// 关窗 / 退出(flushExplorerPersistence):写出的会话须同时含 /w 快照的 tab 与那个仍开着的未保存 tab。现状:读盘开始后 store 没再
// 变,写出的就是 /w 快照原样,仍开着的 /x/d.ts 从会话里消失(df06f4d09 之前它在写出的会话里;读完后正常写盘也含它)—— 重启后该
// tab 没了。VSCode:关窗按编辑器组模型序列化,模型里开着的编辑器(含未保存的)都在,不因另一批编辑器还在解析而少写。(边界审计第 276 轮)(边界审计第 276 轮)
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

const INITIAL_EDITOR = useEditorStore.getInitialState();
const EXPLORER = { activePath: null, expandedPaths: [], sort: { by: 'name' as const, reverse: false } };

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState(INITIAL_EDITOR, true);
});

describe('切到有快照的文件夹、快照 tab 读盘途中关窗:仍开着的未保存 tab 留在写出的会话里', () => {
  it('写出的会话含 /w 快照的 tab 与 /x 下未保存的 tab', async () => {
    const disk = {
      version: 3,
      workspace: { recentRoots: ['/x'] },
      pinned: { paths: [] },
      nextWindowSeq: 1,
      windows: [{ windowSeq: 0, workspace: { root: '/x' }, explorer: EXPLORER }],
    } as unknown as ExplorerSnapshot;
    const write = vi.fn(async (_snap: ExplorerSnapshot) => ({ ok: true as const, data: undefined }));
    const api: ExplorerPersistApi = {
      read: vi.fn(async () => ({ ok: true as const, data: disk })),
      write,
      switchWorkspace: vi.fn(async (input) => ({
        ok: true as const,
        data:
          input.open === '/w'
            ? { workspace: { root: '/w' }, explorer: EXPLORER, editor: { openFilePaths: ['/w/a.ts', '/w/b.ts'], activePath: '/w/b.ts' } }
            : null,
      })),
    };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fs: EditorSessionFsApi & { readFile: ReturnType<typeof vi.fn> } = {
      readFile: vi.fn(async (p: string) => {
        if (p.startsWith('/w/')) await gate;
        return { ok: true as const, data: `// ${p}` };
      }),
    };
    await initExplorerPersistence(api, { fs, windowSeq: 0 });
    useEditorStore.getState().openTab(createTab('/x/d.ts', 'orig\n'));
    useEditorStore.getState().updateContent('/x/d.ts', 'edited\n');
    useWorkspaceStore.getState().setRoot('/w');
    await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledWith('/w/a.ts'));
    expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual(['/x/d.ts']); // 未保存的 tab 按设计留着

    await flushExplorerPersistence(); // 关窗 / 退出的立即落盘
    const written = write.mock.calls.at(-1)?.[0].windows[0]?.editor;
    release();
    await vi.waitFor(() => expect(useEditorStore.getState().tabs).toHaveLength(3));

    expect(written?.openFilePaths).toEqual(expect.arrayContaining(['/w/a.ts', '/w/b.ts', '/x/d.ts']));
  });
});
