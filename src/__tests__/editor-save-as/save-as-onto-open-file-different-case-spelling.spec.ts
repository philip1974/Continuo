// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),a.ts 已打开且它的保存在途,从 b.ts 另存为、在对话框里输入 A.ts(与已打开的 a.ts 只差
// 大小写 = 同一个文件)。期望:按「目标已打开」处理 —— 写盘排在 a.ts 在途的保存之后(在途的旧内容不会最后落盘盖掉另存为的内容),
// 同一文件只留一个 tab、内容是 b.ts 的且干净。现状:目标是否已打开按 tab id 精确比较,A.ts ≠ a.ts → 不排进它的链、并行写盘,
// 结果出现两个指向同一文件的 tab(a.ts 显示旧内容且标记干净),磁盘被在途保存的旧内容盖回。
// VSCode 依据:textFileService.saveAs / doSaveAsTextFile 按资源身份(macOS 上 extUri 忽略大小写)找目标工作副本,经它的
// saveSequentializer 保存;编辑器资源经 uriIdentityService.asCanonicalUri 归一,同一文件不会出现两个编辑器。Continuo 打开文件
// 同样按平台感知的 pathEquals 复用已有 tab(findEditorFileTabByPath)。(边界审计第 245 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const UPPER = '/work/A.ts';
const B = '/work/b.ts';
const disk = new Map<string, string>();
const writeGates: Array<() => void> = [];
const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push(() => {
        disk.set(p.toLowerCase(), c);
        resolve({ ok: true, data: undefined });
      });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(p.toLowerCase());
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: UPPER }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
  rename: async (_p, leaf) => ({ ok: true, data: `/work/${leaf}` }),
  stat: async (p) => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: p.toLowerCase() === A ? 7 : 8, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : ['a.ts', 'b.ts']).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  writeGates.length = 0;
  disk.set(A, 'a0');
  disk.set(B, 'b0');
  useEditorStore.setState({
    tabs: [
      { ...createTab(A, 'a0'), content: 'a1', dirty: true },
      { ...createTab(B, 'b0'), content: 'b1', dirty: true },
    ],
    activeTabId: B,
  });
});

it('另存为到只差大小写的已打开文件:排在它在途的保存之后写,同一文件只留一个 tab', async () => {
  const inflight = saveFile(A, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  const onto = saveTabAs(B, saveAsDeps);
  await tick();
  await tick();
  // 在途的 a.ts 保存落盘前,另存为不应已经发起写盘
  expect(writeGates).toHaveLength(1);
  writeGates[0]!();
  await inflight;
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  writeGates[1]!();
  expect((await onto).ok).toBe(true);

  expect(disk.get(A)).toBe('b1');
  const same = useEditorStore
    .getState()
    .tabs.filter((t) => t.id.toLowerCase() === A)
    .map((t) => ({ content: t.content, dirty: t.dirty }));
  expect(same).toEqual([{ content: 'b1', dirty: false }]);
});
