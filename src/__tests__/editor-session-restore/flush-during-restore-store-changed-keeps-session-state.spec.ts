// @vitest-environment jsdom
// BDD: editor-session-restore / 启动恢复的编辑器 tab 还在读盘时关窗 / 退出(flushExplorerPersistence),编辑器 store 期间因
// 与上次会话无关的原因变了 —— 恢复出的 dock 布局挂载第二个编辑器组面板(EditorPanel 挂载即 ensureGroup 建出空组,真实启动
// 在读盘途中发生),或用户自己打开了会话里还在读的那个文件 —— 写出的会话仍须保留上次会话里还在读的 tab 的活动组 / 活动 tab /
// 预览 tab(用户没动的那些)。现状:store 引用一变就退回「空 store + 还在读的 tab」拼接,activeGroup 写成占位的活动组、
// activePath 写成 null / 用户的、previewPath 丢失;重启后活动组 / 活动 tab 错位,预览 tab 变成常驻(18856935a 之前此时
// flush 不写盘,会话原样)。VSCode:编辑器组模型在编辑器解析(读盘)前就已含全部编辑器及活动 / 预览 / MRU;挂载组视图
// 或打开已在模型里的编辑器都不改其余编辑器的预览状态与活动组,关窗时按模型序列化。(边界审计第 276 轮)(边界审计第 276 轮)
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

type EditorSegment = NonNullable<ExplorerSnapshot['windows'][number]['editor']>;

const INITIAL_EDITOR = useEditorStore.getInitialState();

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState(INITIAL_EDITOR, true);
});

function snapOf(editor: EditorSegment): ExplorerSnapshot {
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
        editor,
      },
    ],
  } as unknown as ExplorerSnapshot;
}

/** 启动恢复,tab 读盘挂起期间先做 duringRead,再关窗落盘;返回此次写出的编辑器段(没写盘 = undefined,即盘上会话原样)。 */
async function flushWhileReading(editor: EditorSegment, duringRead: () => void): Promise<EditorSegment | undefined> {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const write = vi.fn(async (_snap: ExplorerSnapshot) => ({ ok: true as const, data: undefined }));
  const api: ExplorerPersistApi = { read: vi.fn(async () => ({ ok: true as const, data: snapOf(editor) })), write };
  const fs: EditorSessionFsApi & { readFile: ReturnType<typeof vi.fn> } = {
    readFile: vi.fn(async (p: string) => {
      await gate;
      return { ok: true as const, data: `// ${p}` };
    }),
  };
  const done = initExplorerPersistence(api, { fs, windowSeq: 0 });
  await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalledTimes(editor.openFilePaths.length));
  duringRead();
  await flushExplorerPersistence(); // 关窗 / 退出的立即落盘
  const written = write.mock.calls.at(-1)?.[0].windows[0]?.editor;
  release();
  await done;
  return written;
}

describe('启动 tab 恢复读盘途中关窗,store 因无关原因变了:写出的会话不丢上次的活动组 / 活动 tab / 预览 tab', () => {
  it('多组:第二个编辑器组的面板在读盘途中挂载(ensureGroup)', async () => {
    const editor = {
      openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
      activePath: '/w/c.ts',
      groups: [
        { id: 'editor', openFilePaths: ['/w/a.ts', '/w/b.ts'], activePath: '/w/b.ts', previewPath: '/w/a.ts' },
        { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' },
      ],
      activeGroup: 'editor:2',
    } as EditorSegment;
    const written = await flushWhileReading(editor, () => useEditorStore.getState().ensureGroup('editor:2'));
    if (written === undefined) return; // 没写盘:盘上会话原样
    expect(written.activeGroup).toBe('editor:2');
    expect(written.activePath).toBe('/w/c.ts');
    expect(written.groups?.find((g) => g.id === 'editor')).toMatchObject({ activePath: '/w/b.ts', previewPath: '/w/a.ts' });
  });

  it('单组:用户自己打开(常驻)会话里还在读的文件,其余 tab 的预览状态照上次', async () => {
    const editor = {
      openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
      activePath: '/w/c.ts',
      previewPath: '/w/a.ts',
    } as EditorSegment;
    const written = await flushWhileReading(editor, () =>
      useEditorStore.getState().openTab(createTab('/w/b.ts', '// /w/b.ts'), { preview: false }),
    );
    if (written === undefined) return;
    expect(written.openFilePaths).toEqual(['/w/a.ts', '/w/b.ts', '/w/c.ts']);
    expect(written.activePath).toBe('/w/b.ts');
    expect(written.previewPath).toBe('/w/a.ts');
  });
});
