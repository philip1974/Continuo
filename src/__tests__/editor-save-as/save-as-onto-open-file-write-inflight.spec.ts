// @vitest-environment jsdom
// BDD: editor-save-as / a.ts 的保存写盘在途(慢盘)时,从 c.ts 另存为 a.ts(覆盖已打开的文件,写盘先完成)。
// 期望:另存为的内容排在 a.ts 在途的保存之后落盘 —— 磁盘最终是 c.ts 的内容,a.ts 的 tab 是该内容且干净(另存为报告成功即已落盘)。
// VSCode 依据:目标已打开时 textFileService.doSaveAsTextFile 把内容写进目标工作副本再 targetModel.save(),经目标的 saveSequentializer
// 排在它在途的保存之后,不会被迟到的旧写盘盖回。(边界审计第 241 轮)(边界审计第 241 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const C = '/work/c.ts';
const disk = new Map<string, string>();
const writeGates: Array<{ path: string; release: () => void }> = [];
const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({ path: p, release: () => { disk.set(p, c); resolve({ ok: true, data: undefined }); } });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(p);
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: A }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
};

beforeEach(() => {
  disk.clear(); writeGates.length = 0; disk.set(A, 'a0'); disk.set(C, 'c0');
  useEditorStore.setState({
    tabs: [{ ...createTab(A, 'a0'), content: 'a1', dirty: true }, { ...createTab(C, 'c0'), content: 'c1', dirty: true }],
    activeTabId: C,
  });
});

it('目标文件写盘在途时另存为覆盖它:磁盘最终是另存为的内容,tab 干净', async () => {
  const s = saveFile(A, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  const as = saveTabAs(C, saveAsDeps);
  // 慢盘乱序:另存为的写盘若已发起,让它先完成,在途的旧保存后完成
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  const early = writeGates[1];
  early?.release();
  await new Promise((r) => setTimeout(r, 0));
  writeGates[0]!.release();
  expect(await s).toEqual({ ok: true, data: undefined });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  if (early === undefined) writeGates[1]!.release();
  expect(await as).toEqual({ ok: true, data: A });
  expect(disk.get(A)).toBe('c1');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === A);
  expect({ content: tab?.content, dirty: tab?.dirty }).toEqual({ content: 'c1', dirty: false });
});
