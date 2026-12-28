// @vitest-environment jsdom
// BDD: editor-save-as / 从 c.ts 另存为磁盘上已存在、但没有打开的 p.ts(覆盖已在对话框确认),写盘在途(慢盘)时用户从资源管理器打开 p.ts、
// 改一笔按 ⌘S。期望:同一文件不并发写两次 —— p.ts 的保存排在另存为的写盘之后才发起(先比对磁盘,发现已被另存为改写)。
// VSCode 依据:textFileService.doSaveAsTextFile 先 files.resolve(target) 拿到目标工作副本、updateModel 换成源内容,再 targetModel.save();
// 之后打开 p.ts 的编辑器用的是同一个工作副本,其保存经同一个 saveSequentializer 串行,不会与另存为的写盘并发。
// 修复前:目标未打开时另存为的写盘不进任何保存链,p.ts 的 ⌘S 读到旧磁盘内容即发起第二次写盘,两次写同一文件并发,
// 落盘顺序取决于 IO(先落盘的另存为被 ⌘S 盖掉:另存为报成功,磁盘却不是另存的内容)。(边界审计第 277 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const P = '/work/p.ts';
const C = '/work/c.ts';
const disk = new Map<string, string>();
const writeGates: Array<{ path: string; content: string; release: () => void }> = [];
const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({
        path: p,
        content: c,
        release: () => {
          disk.set(p, c);
          resolve({ ok: true, data: undefined });
        },
      });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(p);
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: P }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
};

beforeEach(() => {
  disk.clear();
  writeGates.length = 0;
  disk.set(P, 'p0');
  disk.set(C, 'c0');
  useEditorStore.setState({ tabs: [{ ...createTab(C, 'c0'), content: 'c1', dirty: true }], activeTabId: C });
});

it('另存为写盘在途时打开目标并保存:目标的保存等另存为落盘后才写,不并发写同一文件', async () => {
  const as = saveTabAs(C, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  expect(writeGates[0]).toMatchObject({ path: P, content: 'c1' });
  // 写盘在途:用户打开 p.ts(读到的还是旧磁盘内容)、改一笔、⌘S
  useEditorStore.getState().openTab({ ...createTab(P, 'p0'), content: 'p1', dirty: true });
  const s = saveFile(P, fsDeps);
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  // 另存为的写盘尚未完成:不应再对同一文件发起第二次写盘
  expect(writeGates.map((g) => g.path)).toEqual([P]);
  writeGates[0]!.release();
  expect(await as).toEqual({ ok: true, data: P });
  for (const g of writeGates.slice(1)) g.release();
  await s;
  expect(disk.get(P)).toBe('c1');
});
