// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷):A.ts 已被外部删除(tab 标为已删除、未固定)仍开着,固定的 b.ts 另存为 a.ts(与 A.ts 只差
// 大小写,写盘后是同一文件)。写出后认出 A.ts 被取代时,f37b5ff43 / d78c776be 把写出的 tab 换到 A.ts 的位置、继承 A.ts 的(不)固定状态,
// 用户刚另存为的固定 tab 被解除固定(写出的 tab 干净或在核对期间又被输入都是)。
// 期望:另存为的结果留在发起 tab 的位置并保持固定。VSCode 依据:saveAs → editorGroupView.replaceEditors 在源编辑器的 index、按其
// sticky 打开替换者;同一资源(忽略大小写)已在组里的编辑器被移到该 index(移入固定区即固定)—— 同本目录 save-as.spec.ts 第 168 轮
// 「目标换到发起 tab 的位置、固定状态取发起 tab 位置的」。(边界审计第 254 轮)(边界审计第 254 轮)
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
const C = '/w/c.ts';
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
  disk.set(C, { name: 'c.ts', ino: 3, content: 'c' });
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
  st().openTab(createTab(B, 'b'));
  st().pinEditor(B, 'editor');
  st().openTab(createTab(A_DELETED, 'old'));
  st().markPathsDeleted([A_DELETED]);
  st().openTab(createTab(C, 'c'));
});

for (const typed of [false, true]) {
  it(`固定的 tab 另存为已删除 tab 的大小写变体${typed ? '(核对期间又输入)' : ''} → 结果留在原位置并保持固定`, async () => {
    const saving = saveTabAs(B, deps, 'editor');
    await waitFor(() => expect(release).not.toBeNull());
    if (typed) st().updateContent(A, 'b typed');
    release!();
    const r = await saving;
    expect(r.ok).toBe(true);
    expect(st().tabs.map((t) => t.id)).toEqual([A, C]);
    expect(st().stickyTabs?.get('editor') ?? []).toEqual([A]);
  });
}
