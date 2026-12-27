// @vitest-environment jsdom
// BDD: editor-save-as / 另存为选原路径 = 普通保存,与同一文件在途的保存按发起顺序串行(边界审计第 237 轮)
// 场景:⌘S(或自动保存)写盘在途(慢盘),用户继续输入后 ⇧⌘S 选了原路径。另存为直接调 fs:write-file,不进 saveFile 的按 tab 串行链,
// 两次写盘可乱序完成:较新的另存为内容先落盘,较早发起的保存随后用旧内容覆盖 —— 磁盘停在旧内容、tab 又变脏,用户刚显式保存的内容没在盘上。
// 期望:最后落盘的是最后一次保存请求时的内容(另存为的),tab 干净。
// VSCode 依据:textFileService.saveAs 目标与源相同 → this.save(source),走工作副本的 saveSequentializer(在途保存结束后再写下一次)。(边界审计第 237 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const disk = new Map<string, string>();
const writeGates: Array<() => void> = [];

const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push(() => {
        disk.set(p, c);
        resolve({ ok: true, data: undefined });
      });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(p);
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  disk.clear();
  writeGates.length = 0;
  writeFile.mockClear();
  disk.set(A, 'orig');
  useEditorStore.setState({
    tabs: [{ ...createTab(A, 'orig'), content: 'first', dirty: true }],
    activeTabId: A,
  });
});

it('保存写盘在途时另存为到原路径:另存为的内容最后落盘,tab 干净', async () => {
  const saving = saveFile(A, fsDeps);
  await settle();
  expect(writeGates).toHaveLength(1); // 第一次保存的写盘在途

  useEditorStore.getState().updateContent(A, 'second');
  const savingAs = saveTabAs(A, {
    showSaveDialog: async () => ({ ok: true, data: A }),
    writeFile,
    copyFile: async () => ({ ok: true, data: undefined }),
    readFile,
  });
  await settle();

  // 另存为的写盘(若已发起)先完成,较早的保存随后完成
  const saveAsWriteStarted = writeGates.length === 2;
  if (saveAsWriteStarted) writeGates[1]!();
  await settle();
  writeGates[0]!();
  await settle();
  // 串行实现下另存为的写盘排在第一次保存之后才发起(此时才出现)
  if (!saveAsWriteStarted) {
    await vi.waitFor(() => expect(writeGates).toHaveLength(2));
    writeGates[1]!();
  }
  await saving;
  await savingAs;

  expect(disk.get(A)).toBe('second');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === A);
  expect(tab?.dirty).toBe(false);
});
