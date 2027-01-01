// @vitest-environment jsdom
// BDD: editor-save-as / b.ts 的保存写盘在途时从 a.ts 另存为 b.ts(覆盖已打开的文件),排队期间关掉 a.ts(选「不保存」)。
// 期望:另存为写进 b.ts 后,仍开着的 b.ts tab 显示写进去的内容且干净(tab 与磁盘一致);之后在 b.ts 里继续编辑再 ⌘S
// 不报「磁盘已更改」。现状:磁盘已是 a.ts 的内容,b.ts tab 仍显示旧内容且标为干净,下一次 ⌘S 被误报磁盘已更改。
// VSCode 依据:textFileService.doSaveAsTextFile 目标 model 已存在 → 先把源内容写进目标 model 再 targetModel.save(),
// 保存后目标编辑器显示的就是另存为的内容、非脏;关闭源编辑器不影响。(边界审计第 243 轮)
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

it('源 tab 在排队期间被关:另存为完成后目标 tab 与磁盘一致,之后编辑再保存不报磁盘已更改', async () => {
  const s = saveFile(B, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  const as = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(readFile).toHaveBeenCalled());
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  useEditorStore.getState().closeTab(A);
  writeGates[0]!();
  expect(await s).toEqual({ ok: true, data: undefined });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  writeGates[1]!();
  expect(await as).toEqual({ ok: true, data: B });
  expect(disk.get(B)).toBe('a1');
  const target = useEditorStore.getState().tabs.find((t) => t.id === B);
  expect({ content: target?.content, dirty: target?.dirty }).toEqual({ content: 'a1', dirty: false });

  useEditorStore.getState().updateContent(B, 'a1 more');
  const again = saveFile(B, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(3));
  writeGates[2]!();
  expect(await again).toEqual({ ok: true, data: undefined });
  expect(disk.get(B)).toBe('a1 more');
});
