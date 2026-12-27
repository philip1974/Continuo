// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),a.ts、b.ts 都开着。a.ts 被外部删除(tab 标为已删除,内容仍在)。随后从 b.ts
// 另存为、对话框里输入 A.Ts(与已打开的 a.ts 只差大小写)。期望:写盘后同一个磁盘文件只对应一个 tab —— 不出现 a.ts(已删除)与
// A.Ts 两个 tab 指向同一文件(之后在 a.ts 里 ⌘S 会把 A.Ts 刚写入的内容盖掉)。现状:按 dev + ino 认同一文件要求目标在盘上,
// a.ts 已删除 → 认不出,写出 A.Ts 并把 b.ts 换过去,已删除的 a.ts tab 留着 → 两个 tab。
// VSCode 依据:macOS 上 extUri 忽略路径大小写(uriIdentityService.asCanonicalUri 把 A.Ts 归一到已知的 a.ts),
// textFileService.doSaveAsTextFile 找到已存在的目标 model(a.ts,即便已标删除)→ 把源内容写进它并替换源编辑器,只剩一个编辑器。(边界审计第 251 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const A_CASE = '/work/A.Ts';
const B = '/work/b.ts';
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; text: string; ino: number }>();
let nextIno = 20;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: A_CASE }),
  writeFile: async (p, content) => {
    const e = disk.get(p.toLowerCase());
    if (e !== undefined) e.text = content;
    else disk.set(p.toLowerCase(), { name: p.slice(p.lastIndexOf('/') + 1), text: content, ino: nextIno++ });
    return { ok: true, data: undefined };
  },
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data: e.text };
  },
  rename: async (p, leaf) => ({ ok: true, data: p.slice(0, p.lastIndexOf('/') + 1) + leaf }),
  stat: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined
      ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' }
      : { ok: true, data: { mtimeMs: 1, size: 1, ino: e.ino, dev: 1 } };
  },
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [...disk.values()].map((e) => e.name)).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  disk.set(A, { name: 'a.ts', text: 'a0', ino: 7 });
  disk.set(B, { name: 'b.ts', text: 'b0', ino: 8 });
  useEditorStore.setState({ tabs: [createTab(A, 'a0'), createTab(B, 'b0')], activeTabId: B });
});

it('已打开的 a.ts 被外部删除后,从 b.ts 另存为 A.Ts → 同一文件只有一个 tab', async () => {
  disk.delete(A);
  useEditorStore.getState().markPathsDeleted([A]);
  expect(useEditorStore.getState().tabs.find((t) => t.id === A)?.orphaned).toBe(true);

  const r = await saveTabAs(B, deps);
  expect(r.ok).toBe(true);
  expect(disk.get(A)?.text).toBe('b0');
  const sameFile = useEditorStore.getState().tabs.filter((t) => t.id.toLowerCase() === A);
  expect(sameFile.map((t) => t.id)).toHaveLength(1);
});
