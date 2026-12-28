// @vitest-environment jsdom
// BDD: editor-session-restore / 启动恢复的编辑器 tab 还在读盘时(慢盘 / 网络盘)关窗 / 退出,用户期间什么都没做:立即落盘
// (flushExplorerPersistence)写出的会话须保留上次会话的活动 tab、预览 tab、tab MRU 与活动编辑器组 —— 重启后恢复成与上次一致。
// 现状:读盘期间写出的会话由「空 store + 还在读的 tab」拼成,activePath 写成 null、previewPath / mruPaths 丢失,多组时
// 活动组写成一个空的占位组;重启后活动 tab 变成别的、预览 tab 变成常驻、活动组错位(18856935a 之前此时 flush 不写盘,会话原样)。
// VSCode:编辑器组模型在编辑器解析(读盘)前就已含全部编辑器及活动 / 预览 / MRU,关窗时按模型序列化,不因还没读完而丢。(边界审计第 275 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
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

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({ paths: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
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

/** 启动恢复,在 tab 读盘挂起期间关窗落盘;返回此次写出的编辑器段(没写盘 = undefined,即盘上会话原样)。 */
async function flushWhileReading(editor: EditorSegment): Promise<EditorSegment | undefined> {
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
  await vi.waitFor(() => expect(fs.readFile).toHaveBeenCalled());
  await flushExplorerPersistence(); // 关窗 / 退出的立即落盘
  const written = write.mock.calls.at(-1)?.[0].windows[0]?.editor;
  release();
  await done;
  return written;
}

describe('启动 tab 恢复读盘途中关窗:写出的会话不丢活动 / 预览 / MRU / 活动组', () => {
  it('单组:活动 tab、预览 tab、MRU 照上次', async () => {
    const editor = {
      openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
      activePath: '/w/b.ts',
      mruPaths: ['/w/b.ts', '/w/c.ts', '/w/a.ts'],
      previewPath: '/w/c.ts',
    } as EditorSegment;
    const written = await flushWhileReading(editor);
    if (written === undefined) return; // 没写盘:盘上会话原样
    expect(written).toMatchObject({
      openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
      activePath: '/w/b.ts',
      mruPaths: ['/w/b.ts', '/w/c.ts', '/w/a.ts'],
      previewPath: '/w/c.ts',
    });
  });

  it('多组:活动组照上次,不写出空的占位组', async () => {
    const editor = {
      openFilePaths: ['/w/a.ts', '/w/b.ts', '/w/c.ts'],
      activePath: '/w/c.ts',
      groups: [
        { id: 'editor:1', openFilePaths: ['/w/a.ts', '/w/b.ts'], activePath: '/w/b.ts' },
        { id: 'editor:2', openFilePaths: ['/w/c.ts'], activePath: '/w/c.ts' },
      ],
      activeGroup: 'editor:2',
    } as EditorSegment;
    const written = await flushWhileReading(editor);
    if (written === undefined) return;
    expect(written.activePath).toBe('/w/c.ts');
    expect(written.activeGroup).toBe('editor:2');
    expect(written.groups?.map((g) => g.id)).toEqual(['editor:1', 'editor:2']);
  });
});
