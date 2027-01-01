// @vitest-environment jsdom
// BDD: editor-save-as / 另存为只改大小写(链内改名)后,旧 id 链里排队的 ⌘S 尚未落盘时,对新 id 再次「另存为原路径」仍与之串行
// 场景:a.ts 另存为 A.ts(大小写不敏感卷,同一文件),写盘慢;期间输入并 ⌘S(排在 a.ts 的保存链里)。改名完成、⌘S 写盘在途时
// 继续输入,再 ⇧⌘S 选原路径 A.ts。
// 期望:另存为排在在途 ⌘S 之后写盘,最后落盘的是另存为时的内容,tab 干净。
// VSCode 依据:textFileService.saveAs 源与目标相同 → save,同一工作副本的 saveSequentializer 串行,不因换名而断开。(边界审计第 239 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const UPPER = '/work/A.ts';
const disk = new Map<string, string>();
let onDiskName = 'a.ts';
const writeGates: Array<{ content: string; release: () => void }> = [];

const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({
        content: c,
        release: () => {
          disk.set(p.toLowerCase(), c);
          resolve({ ok: true, data: undefined });
        },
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
  rename: async (_p, leaf) => {
    onDiskName = leaf;
    return { ok: true, data: `/work/${leaf}` };
  },
  stat: async () => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: 7, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [onDiskName]).map((name) => ({ name, path: `${p}/${name}`, isDirectory: false })),
  }),
};

beforeEach(() => {
  disk.clear();
  writeGates.length = 0;
  onDiskName = 'a.ts';
  disk.set(A, 'orig');
  useEditorStore.setState({
    tabs: [{ ...createTab(A, 'orig'), content: 'first', dirty: true }],
    activeTabId: A,
  });
});

it('改名后旧链里在途的 ⌘S 与新 id 的另存为原路径串行:磁盘是最后一次的内容,tab 干净', async () => {
  const savingAs = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().updateContent(A, 'second');
  const saving = saveFile(A, fsDeps); // 排在 a.ts 的链里
  writeGates[0]!.release(); // 另存为写好 → 改名为 A.ts
  expect(await savingAs).toEqual({ ok: true, data: UPPER });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2)); // ⌘S 写盘在途

  useEditorStore.getState().updateContent(UPPER, 'third');
  const savingAs2 = saveTabAs(UPPER, saveAsDeps); // ⇧⌘S 选原路径
  // 依次放行此后出现的写盘:先放 ⌘S 之外的(若另存为未排队,它会先落盘),最后放 ⌘S
  const settled = { saveAs2: false, save: false };
  void savingAs2.then(() => (settled.saveAs2 = true));
  void saving.then(() => (settled.save = true));
  let released = 2;
  await new Promise((r) => setTimeout(r, 0));
  while (released < writeGates.length) writeGates[released++]!.release();
  await new Promise((r) => setTimeout(r, 0));
  writeGates[1]!.release();
  await vi.waitFor(() => {
    while (released < writeGates.length) writeGates[released++]!.release();
    expect(settled).toEqual({ saveAs2: true, save: true });
  });

  expect(disk.get(A)).toBe('third');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === UPPER);
  expect({ content: tab?.content, dirty: tab?.dirty }).toEqual({ content: 'third', dirty: false });
});
