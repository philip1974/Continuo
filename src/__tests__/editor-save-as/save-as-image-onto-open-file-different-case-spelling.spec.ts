// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),a.png 已打开,从图片 tab b.png 另存为、在对话框里输入 A.png(与已打开的 a.png 只差大小写 =
// 同一个文件)。期望:按「目标已打开」处理 —— 同一文件只留一个 tab(沿用已打开的 a.png),不出现两个指向同一文件的 tab。
// 现状:6daa6ca74 只给文本另存为加了按 dev + ino 认只差大小写的已打开目标,图片另存为(copyImageTabTo)仍按 tab id 精确比较,
// b.png 换成 A.png,a.png 留着 → 同一文件两个 tab。
// VSCode 依据:mediaPreviewSaveAs 复制后在原组打开目标;编辑器资源经 uriIdentityService.asCanonicalUri 归一(macOS 上 extUri 忽略大小写),
// 同一文件不会出现两个编辑器。Continuo 文本另存为同样按 dev + ino 认目标已打开。(边界审计第 246 轮)(边界审计第 246 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.png';
const UPPER = '/work/A.png';
const B = '/work/b.png';
const disk = new Map<string, string>();
const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: UPPER }),
  writeFile: async () => ({ ok: true, data: undefined }),
  copyFile: async (from, to) => {
    disk.set(to.toLowerCase(), disk.get(from.toLowerCase()) ?? '');
    return { ok: true, data: undefined };
  },
  readFile: async (p) => {
    const data = disk.get(p.toLowerCase());
    return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
  },
  rename: async (_p, leaf) => ({ ok: true, data: `/work/${leaf}` }),
  stat: async (p) => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: p.toLowerCase() === A ? 7 : 8, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : ['a.png', 'b.png']).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  disk.set(A, 'png-a');
  disk.set(B, 'png-b');
  useEditorStore.setState({ tabs: [createTab(A, 'fp-a'), createTab(B, 'fp-b')], activeTabId: B });
});

it('图片另存为到只差大小写的已打开文件:同一文件只留一个 tab', async () => {
  expect((await saveTabAs(B, deps)).ok).toBe(true);
  expect(disk.get(A)).toBe('png-b');
  expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual([A]);
});
