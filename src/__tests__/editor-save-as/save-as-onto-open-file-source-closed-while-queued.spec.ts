// @vitest-environment jsdom
// BDD: editor-save-as / b.ts 的保存写盘在途(慢盘)时从 a.ts 另存为 b.ts(覆盖已打开的文件),另存为排在 b.ts 的保存之后;
// 排队期间关掉 a.ts 的 tab(确认框选「不保存」)。
// 期望:另存为照常完成 —— 选定时的内容写进 b.ts(磁盘 = a.ts 的内容),返回成功;不因源 tab 已关而放弃写盘、报「找不到标签页」。
// VSCode 依据:textFileService.doSaveAsTextFile 在目标模型已存在时先把源内容写进目标模型(updateModel)再 targetModel.save(),
// 排队等的是目标的 saveSequentializer,内容在选定那一刻已交给目标;之后关闭源编辑器不影响目标的保存。(边界审计第 242 轮)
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
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: B }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
};

beforeEach(() => {
  disk.clear();
  writeGates.length = 0;
  disk.set(A, 'a0');
  disk.set(B, 'b0');
  useEditorStore.setState({
    tabs: [{ ...createTab(A, 'a0'), content: 'a1', dirty: true }, { ...createTab(B, 'b0'), content: 'b1', dirty: true }],
    activeTabId: A,
  });
});

it('另存为排队等目标在途的保存时源 tab 被关:内容仍写进目标,另存为成功', async () => {
  const s = saveFile(B, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  const as = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(readFile).toHaveBeenCalled());
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  // 用户在确认框里对 a.ts 选「不保存」
  useEditorStore.getState().closeTab(A);
  writeGates[0]!();
  expect(await s).toEqual({ ok: true, data: undefined });
  await vi.waitFor(() => expect(writeGates.length).toBeGreaterThan(1), { timeout: 500 }).catch(() => undefined);
  for (const release of writeGates.slice(1)) release();
  expect(await as).toEqual({ ok: true, data: B });
  expect(disk.get(B)).toBe('a1');
});
