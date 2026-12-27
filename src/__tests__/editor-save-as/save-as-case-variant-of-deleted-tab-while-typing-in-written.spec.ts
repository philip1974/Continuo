// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷):A.ts 已被外部删除(tab 标为已删除)仍开着,b.ts 另存为 a.ts(与 A.ts 只差大小写,
// 写盘后是同一文件)。写盘完成后、按 dev + ino 认出 A.ts 是同一文件之前(等盘期间),用户在换到 a.ts 的 tab 里继续输入 → 它变脏,
// f37b5ff43 起 adoptSupersededDeletedTabs 见写出的 tab 脏就跳过:已删除的 A.ts tab 留着(旧内容、仍标已删除),同一文件两个 tab,
// 之后在 A.ts 里 ⌘S 会把刚写入的内容盖掉(父提交照样关掉它)。
// 期望:同一文件只剩一个 tab,输入的内容保留。VSCode 依据:同一资源(忽略大小写)只有一个 model,saveAs 后只有一个编辑器显示它。(边界审计第 253 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { createTab, useEditorStore } from '../../stores/editor.store';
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
let written = false;
let release: (() => void) | null = null;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: A }),
  writeFile: async (p, c) => {
    written = true;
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
    if (written && release === null) await new Promise<void>((r) => (release = r));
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
  written = false;
  release = null;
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
  st().openTab(createTab(B, 'b'));
});

it('写出后、认出被取代的已删除 tab 之前在写出的 tab 里输入 → 同一文件仍只留一个 tab,输入保留', async () => {
  const saving = saveTabAs(B, deps, 'editor');
  await waitFor(() => expect(release).not.toBeNull());
  // 写盘已完成、tab 已换到 a.ts;此刻在其中继续输入
  st().updateContent(A, 'b typed');
  release!();
  const r = await saving;
  expect(r.ok).toBe(true);
  const ids = st().tabs.map((t) => t.id.toLowerCase());
  expect(ids.filter((id) => id === A)).toHaveLength(1);
  const t = st().tabs.find((x) => x.id.toLowerCase() === A)!;
  expect(t.content).toBe('b typed');
  expect(t.orphaned).not.toBe(true);
});
