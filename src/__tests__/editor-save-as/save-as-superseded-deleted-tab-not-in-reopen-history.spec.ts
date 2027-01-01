// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷):A.ts 已被外部删除仍开着,同组的 b.ts 另存为 a.ts(与 A.ts 只差大小写,写盘后是同一文件),
// 被取代的 A.ts 被关掉、只留写出的 a.ts —— 这不是用户关闭的编辑器,不应进「最近关闭」。现状 bb36c19e4 用普通 closeTab 关它,A.ts 入栈:
// 之后 a.ts 被拖到另一组,⇧⌘T 读 A.ts(盘上即 a.ts)在原组再开出一个 a.ts,复活了用户从没关过的编辑器。
// 期望:⇧⌘T 不重开它(栈里没有别的可开 → 什么都不做)。VSCode 依据:saveAs → replaceEditors,同资源的既有编辑器被移位而非关闭;
// HistoryService 对 EditorCloseContext.REPLACE / MOVE 的关闭不记入 recentlyClosedEditors。(边界审计第 255 轮)(边界审计第 255 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { popRecentlyClosedEditorBatch } from '../../panels/Editor/recently-closed-editors';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import type { EditorFileDeps } from '../../panels/Editor/editor-file-actions';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A_DELETED = '/w/A.ts';
const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const X = '/w/x.ts';
const st = () => useEditorStore.getState();
const leafOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; ino: number; content: string }>();

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: A }),
  writeFile: async (p, c) => {
    disk.set(p.toLowerCase(), { name: leafOf(p), ino: 10, content: c });
    return { ok: true, data: undefined };
  },
  readFile: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data: e.content };
  },
  copyFile: async () => ({ ok: true, data: undefined }),
  rename: async () => ({ ok: false, code: 'FS_EACCES', message: 'denied' }),
  stat: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined
      ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' }
      : { ok: true, data: { mtimeMs: 1, size: 1, ino: e.ino, dev: 1 } };
  },
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['w'] : [...disk.values()].map((e) => e.name)).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};

// ⇧⌘T 读盘:大小写不敏感的卷上旧拼写照样读得到,并报出磁盘上的拼写(同 main fs:readFile 的 pathOnDisk)
const reopenDeps = {
  fs: {
    readFile: async (p: string) => {
      const e = disk.get(p.toLowerCase());
      if (e === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'missing' };
      return e.name === leafOf(p) ? { ok: true, data: e.content } : { ok: true, data: e.content, pathOnDisk: `/w/${e.name}` };
    },
  },
} as unknown as EditorFileDeps;

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  while (popRecentlyClosedEditorBatch().length > 0) {
    // 清空最近关闭栈
  }
  disk.clear();
  disk.set(B, { name: 'b.ts', ino: 2, content: 'b' });
  disk.set(C, { name: 'c.ts', ino: 3, content: 'c' });
  disk.set(X, { name: 'x.ts', ino: 4, content: 'x' });
  useEditorStore.setState({
    tabs: [createTab(B, 'b'), createTab(A_DELETED, 'old'), createTab(C, 'c'), createTab(X, 'x')],
    activeTabId: B,
    groups: [
      { id: 'editor', tabIds: [B, A_DELETED, C], activeTabId: B },
      { id: 'g2', tabIds: [X], activeTabId: X },
    ],
    activeGroupId: 'editor',
    groupMru: ['editor', 'g2'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
  });
  st().markPathsDeleted([A_DELETED]);
});

it('另存为取代同组已删除的大小写变体后,⇧⌘T 不复活被取代的编辑器', async () => {
  const r = await saveTabAs(B, deps, 'editor');
  expect(r.ok).toBe(true);
  expect(editorGroupsOf(st()).find((g) => g.id === 'editor')?.tabIds).toEqual([A, C]);
  // 把写出的 a.ts 拖到另一组
  st().moveTab(A, 'editor', 'g2', 1);
  expect(editorGroupsOf(st()).find((g) => g.id === 'editor')?.tabIds).toEqual([C]);
  expect(await reopenClosedEditor(reopenDeps)).toBe(false);
  expect(editorGroupsOf(st()).find((g) => g.id === 'editor')?.tabIds).toEqual([C]);
});
