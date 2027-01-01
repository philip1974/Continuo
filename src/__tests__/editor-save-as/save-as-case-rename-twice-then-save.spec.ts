// @vitest-environment jsdom
// BDD: editor-save-as / a.ts 另存为 A.ts、再另存为 A.TS(大小写不敏感卷,同一文件,连续两次只改大小写),期间的 ⌘S 都排在 a.ts 的保存串行链里;
// 第二次改名后链里的 ⌘S 写盘在途时继续输入再 ⌘S(tab 此刻叫 A.TS)。期望:新的 ⌘S 排在在途保存之后写盘,磁盘是最后一次的内容、tab 干净;
// 关 tab 前等待在途保存(pendingSavesOf)能等到那条链。
// VSCode 依据:同一工作副本的 saveSequentializer 串行所有保存,不因编辑器资源名改了几次大小写而断开;editorGroupView 关闭前等正在保存的编辑器。(边界审计第 240 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { pendingSavesOf, saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const MID = '/work/A.ts';
const LAST = '/work/A.TS';
const disk = new Map<string, string>();
let onDiskName = 'a.ts';
let dialogTarget = MID;
const writeGates: Array<{ content: string; release: () => void }> = [];
const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({ content: c, release: () => { disk.set(p.toLowerCase(), c); resolve({ ok: true, data: undefined }); } });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(p.toLowerCase());
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: dialogTarget }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
  rename: async (_p, leaf) => { onDiskName = leaf; return { ok: true, data: `/work/${leaf}` }; },
  stat: async () => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: 7, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [onDiskName]).map((name) => ({ name, path: `${p}/${name}`, isDirectory: false })),
  }),
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  disk.clear(); writeGates.length = 0; onDiskName = 'a.ts'; dialogTarget = MID; disk.set(A, 'orig');
  useEditorStore.setState({ tabs: [{ ...createTab(A, 'orig'), content: 'first', dirty: true }], activeTabId: A });
});


async function renameTwiceWithSaveInFlight(): Promise<{ readonly s2: Promise<unknown> }> {
  const as1 = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().updateContent(A, 'second');
  const s1 = saveFile(A, fsDeps);
  writeGates[0]!.release();
  expect(await as1).toEqual({ ok: true, data: MID });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));

  useEditorStore.getState().updateContent(MID, 'third');
  dialogTarget = LAST;
  const as2 = saveTabAs(MID, saveAsDeps);
  await tick();
  await tick();
  writeGates[1]!.release();
  expect(await s1).toEqual({ ok: true, data: undefined });
  await vi.waitFor(() => expect(writeGates).toHaveLength(3));

  useEditorStore.getState().updateContent(MID, 'fourth');
  const s2 = saveFile(MID, fsDeps);
  writeGates[2]!.release();
  expect(await as2).toEqual({ ok: true, data: LAST });
  await vi.waitFor(() => expect(writeGates).toHaveLength(4));
  return { s2 }; // 写 'fourth' 在途
}

it('两次只改大小写后,链里在途的保存写完前再 ⌘S:新保存排在其后,磁盘是最新输入,tab 干净', async () => {
  const { s2 } = await renameTwiceWithSaveInFlight();
  useEditorStore.getState().updateContent(LAST, 'fifth');
  const s3 = saveFile(LAST, fsDeps);
  // 慢盘:先放行最晚发起的写盘(若它没排队就已发起),再放行在途的那次
  await tick();
  await tick();
  await tick();
  const early = writeGates[4];
  early?.release();
  await tick();
  writeGates[3]!.release();
  await vi.waitFor(() => expect(writeGates.length).toBeGreaterThanOrEqual(5));
  if (early === undefined) writeGates[4]!.release();
  await Promise.all([s2, s3]);
  expect(await s3).toEqual({ ok: true, data: undefined });
  expect(disk.get(A)).toBe('fifth');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === LAST);
  expect({ content: tab?.content, dirty: tab?.dirty }).toEqual({ content: 'fifth', dirty: false });
});

it('两次只改大小写后,链里的保存写盘在途:关 tab 前的等待能等到它', async () => {
  const { s2 } = await renameTwiceWithSaveInFlight();
  expect(pendingSavesOf([LAST])).not.toBeUndefined();
  writeGates[3]!.release();
  await s2;
});
