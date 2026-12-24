// BDD: editor-hooks / 读盘在途时新建无标题文件 / 搜索编辑器(更晚的用户选择),迟到的打开不抢走活动 tab(边界审计第 171 轮)
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openFileByPath, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { newUntitledFile } from '../../panels/Editor/untitled';
import { openNewSearchEditor } from '../../panels/SearchEditor/search-editor-open';
type FsReadFileResult = Awaited<ReturnType<EditorFileDeps['fs']['readFile']>>;

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

describe('读盘在途时新建无标题文件', () => {
  it('慢读盘的打开完成后只在后台加入,活动 tab 仍是之后新建的无标题文件(同读盘期间 switchTab)', async () => {
    useEditorStore.getState().openTab(createTab('/w/a.ts', 'a'));
    let resolveRead!: (r: FsReadFileResult) => void;
    const deps: EditorFileDeps = {
      fs: {
        readFile: vi.fn(() => new Promise<FsReadFileResult>((r) => (resolveRead = r))),
        writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      },
    };
    const opening = openFileByPath('/w/big.ts', deps); // ⌘P 打开大文件,读盘慢
    await Promise.resolve();
    const untitled = newUntitledFile(); // ⌘N:更晚的用户选择
    expect(useEditorStore.getState().activeTabId).toBe(untitled);
    resolveRead({ ok: true, data: 'big' } as FsReadFileResult);
    await opening;
    const s = useEditorStore.getState();
    expect(s.tabs.map((t) => t.id)).toContain('/w/big.ts'); // 照常加入
    expect(s.activeTabId).toBe(untitled); // 不抢走(现在:活动 tab 变成 /w/big.ts,随后的输入落进它)
  });

  it('新建搜索编辑器同理', async () => {
    let resolveRead!: (r: FsReadFileResult) => void;
    const deps: EditorFileDeps = {
      fs: {
        readFile: vi.fn(() => new Promise<FsReadFileResult>((r) => (resolveRead = r))),
        writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      },
    };
    const opening = openFileByPath('/w/big.ts', deps);
    await Promise.resolve();
    const id = openNewSearchEditor();
    expect(id).not.toBeNull();
    resolveRead({ ok: true, data: 'big' } as FsReadFileResult);
    await opening;
    expect(useEditorStore.getState().activeTabId).toBe(id);
  });
});
