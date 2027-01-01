// @vitest-environment jsdom
// BDD: editor-save-as / 另存为只差文件名大小写(同一文件:写原路径后改名)写盘 / 改名在途时用户继续输入并按 ⌘S,这次保存照常写进文件
// 场景:a.ts 另存为 A.ts(大小写不敏感的卷,同一文件),写盘较慢;期间用户继续输入后按 ⌘S(此刻 tab 仍叫 a.ts)。
// 期望:⌘S 成功,磁盘是最新输入,tab(换成 A.ts 后)干净;不报「保存失败 a.ts:找不到 tab」、不丢下这次输入。
// VSCode 依据:textFileService.saveAs 同一身份只差大小写 → 改名后保存,期间的 save 经同一工作副本的 saveSequentializer 串行,
// 不因编辑器换了资源名而失败。(边界审计第 238 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const UPPER = '/work/A.ts';
// 大小写不敏感的卷:按小写存内容,目录列出磁盘上的拼写
const disk = new Map<string, string>();
let onDiskName = 'a.ts';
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

it('改大小写的另存为写盘在途时继续输入并 ⌘S:保存成功,磁盘是最新输入,tab 干净', async () => {
  const savingAs = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1)); // 另存为的写盘在途

  useEditorStore.getState().updateContent(A, 'second');
  const saving = saveFile(A, fsDeps); // ⌘S:tab 此刻仍叫 a.ts

  // 依次放行所有写盘(含之后才发起的)
  let released = 0;
  const settled = { saveAs: false, save: false };
  void savingAs.then(() => (settled.saveAs = true));
  void saving.then(() => (settled.save = true));
  await vi.waitFor(() => {
    while (released < writeGates.length) writeGates[released++]!();
    expect(settled).toEqual({ saveAs: true, save: true });
  });

  expect(await savingAs).toEqual({ ok: true, data: UPPER });
  expect(await saving).toEqual({ ok: true, data: undefined });
  expect(disk.get(A)).toBe('second');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === UPPER);
  expect(tab?.dirty).toBe(false);
});
