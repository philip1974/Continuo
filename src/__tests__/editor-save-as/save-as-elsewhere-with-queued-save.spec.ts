// @vitest-environment jsdom
// BDD: editor-save-as / a.ts 的保存写盘在途(慢盘)时继续输入并 ⌘S(排在 a.ts 的保存串行链里),随后另存为 b.ts(tab 换到 b.ts)。
// 期望:排队的那次 ⌘S 轮到时不报「找不到标签页」(不弹「保存失败 a.ts」),另存为后的 b.ts 是最新输入、tab 干净。
// VSCode 依据:排队的保存属于源工作副本(saveSequentializer),另存为成功后源被还原(textFileService.doSaveAs → revert(source)),
// 轮到时已不脏 → 什么也不做,不报错;另存为同时会撤掉原文件的保存失败提示(dismissSaveFailureNotice(beforePath))。(边界审计第 241 轮)(边界审计第 241 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const B = '/work/b.ts';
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
  showSaveDialog: async () => ({ ok: true, data: B }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
};

beforeEach(() => {
  disk.clear(); writeGates.length = 0; disk.set(A, 'orig');
  useEditorStore.setState({ tabs: [{ ...createTab(A, 'orig'), content: 'first', dirty: true }], activeTabId: A });
});

it('另存为到别的路径前排队的 ⌘S:轮到时不报找不到标签页,b.ts 是最新输入', async () => {
  const s0 = saveFile(A, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().updateContent(A, 'second');
  const s1 = saveFile(A, fsDeps);
  const as = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  writeGates[1]!.release();
  expect(await as).toEqual({ ok: true, data: B });
  writeGates[0]!.release();
  expect(await s0).toEqual({ ok: true, data: undefined });
  await vi.waitFor(() => expect(writeGates.length === 2 || writeGates.length === 3).toBe(true));
  writeGates[2]?.release();
  expect(await s1).toEqual({ ok: true, data: undefined });
  expect(disk.get(B)).toBe('second');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === B);
  expect({ content: tab?.content, dirty: tab?.dirty }).toEqual({ content: 'second', dirty: false });
});
