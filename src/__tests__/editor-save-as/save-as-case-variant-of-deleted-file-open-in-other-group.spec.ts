// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷)两个编辑器组:A.ts 已被外部删除(tab 标为已删除),在左组与右组都开着;左组的 b.ts
// 另存为 a.ts(与 A.ts 只差大小写,写盘后是同一文件)。0a9f933fb 起写出后「各组里都关」被取代的已删除 tab → 右组只有这一个
// tab,随之被关、整个右组消失。同一场景在 Windows 上(pathEquals 忽略大小写)走「目标已打开」分支,右组保留该编辑器并显示写入的内容。
// 期望:右组的编辑器不被关掉,改为显示写入后的文件(不再是已删除状态),右组保留。
// VSCode 依据:textFileService.saveAs 只在发起组里把源编辑器换成目标(editorService.save → replaceEditors 限于该组);别的组里
// 打开着的同一资源的编辑器不会被关闭,其模型换成写入的内容。(边界审计第 252 轮)(边界审计第 252 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, editorGroupIdsOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A_DELETED = '/w/A.ts';
const A = '/w/a.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const leafOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; ino: number; content: string }>();
let nextIno = 10;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: A }),
  writeFile: async (p, c) => {
    const e = disk.get(p.toLowerCase());
    if (e !== undefined) e.content = c;
    else disk.set(p.toLowerCase(), { name: leafOf(p), ino: nextIno++, content: c });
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

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  disk.set(B, { name: 'b.ts', ino: 2, content: 'b' });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
  });
  st().openTab(createTab(A_DELETED, 'old'));
  st().markPathsDeleted([A_DELETED]);
  st().splitGroup('editor', 'editor:2', A_DELETED);
  st().openTab(createTab(B, 'b'), { groupId: 'editor' });
});

it('另存为到别组也开着的已删除文件的大小写变体 → 别组的编辑器保留并显示写入的文件', async () => {
  expect(editorGroupIdsOf(st())).toEqual(['editor', 'editor:2']);
  const r = await saveTabAs(B, deps, 'editor');
  expect(r.ok).toBe(true);
  expect(disk.get(A)?.content).toBe('b');
  expect(editorGroupIdsOf(st())).toEqual(['editor', 'editor:2']);
  const right = groupTabsOf(st(), 'editor:2');
  expect(right.map((t) => t.id.toLowerCase())).toEqual([A]);
  expect(right[0]!.orphaned).not.toBe(true);
});
