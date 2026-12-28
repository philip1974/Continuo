// @vitest-environment jsdom
// BDD: editor-save-as / Windows(大小写不敏感)上同一文件开着两个拼写的 tab P.ts、p.ts。P.ts 另存为只改大小写的 P.TS(排在链里),
// p.ts 随后另存为 P.ts(也排在链里,P.ts 改名后这个拼写已没有 tab);P.TS 改名前、写盘途中在 P.ts 里改一笔并 ⌘S。期望:这次 ⌘S
// 保存的是它自己的 tab(改名后的 P.TS)的内容 —— 报告成功则 P.TS 已不脏;不能报告成功却写了另一个 tab(p.ts 改名成的 P.ts)的内容。
// VSCode:两个拼写是同一工作副本,保存返回成功即该编辑器不脏。现状:moveSaveChain(p.ts → P.ts)按「改回原名」删掉 P.ts → P.TS 的换名,
// P.ts 名下排队的保存沿链取到 P.ts = 另一个 tab(473f8f57a 不完整;之前整文档换名同场景也错,症状不同)。(边界审计第 280 轮)
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const C = 'C:\\work\\c.ts';
const ON_DISK = 'C:\\work\\p.ts';
const TYPED = 'C:\\work\\P.ts';
const RENAMED = 'C:\\work\\P.TS';
// 大小写不敏感的卷:按小写存取,目录列出磁盘上的拼写
const disk = new Map<string, string>();
const key = (p: string) => p.toLowerCase();
let leafOnDisk = 'p.ts';
let dialogAnswer = TYPED;
const writeGates: Array<{ path: string; content: string; release: () => void }> = [];
const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({
        path: p,
        content: c,
        release: () => {
          disk.set(key(p), c);
          resolve({ ok: true, data: undefined });
        },
      });
    }),
);
const readFile = vi.fn<SaveAsDeps['readFile']>(async (p) => {
  const data = disk.get(key(p));
  return data === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data };
});
const fsDeps = { fs: { readFile, writeFile } } as unknown as EditorFileDeps;
const saveAsDeps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: dialogAnswer }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
  rename: async (_p, leaf) => {
    leafOnDisk = leaf;
    return { ok: true, data: `C:\\work\\${leaf}` };
  },
  // 同一文件(忽略大小写)同一 ino
  stat: async (p) => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: key(p) === key(C) ? 3 : 7, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === 'C:/' ? ['work'] : ['c.ts', leafOnDisk]).map((name) => ({ name, path: `${p}/${name}`, isDirectory: false })),
  }),
};
const platform = navigator.platform;
const ticks = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true });
  disk.clear();
  writeGates.length = 0;
  leafOnDisk = 'p.ts';
  dialogAnswer = TYPED;
  disk.set(key(ON_DISK), 'p0');
  disk.set(key(C), 'c0');
  useEditorStore.setState({ tabs: [{ ...createTab(C, 'c0'), content: 'c1', dirty: true }], activeTabId: C });
});

afterEach(() => {
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
});


it('两个拼写的 tab 先后在链里改大小写,先改名的那个改名前排队的 ⌘S 保存它自己的内容', async () => {
  const first = saveTabAs(C, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().openTab({ ...createTab(ON_DISK, 'p0'), content: 'x1', dirty: true });
  writeGates[0]!.release();
  expect(await first).toEqual({ ok: true, data: TYPED });
  // sA:P.ts ⌘S 在途
  useEditorStore.getState().updateContent(TYPED, 'y1');
  const sA = saveFile(TYPED, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  // wA:P.ts 另存为 P.TS(排队)
  dialogAnswer = RENAMED;
  const wA = saveTabAs(TYPED, saveAsDeps);
  await ticks();
  // wB:p.ts 另存为 P.ts(排队)
  dialogAnswer = TYPED;
  const wB = saveTabAs(ON_DISK, saveAsDeps);
  await ticks();
  // c:p.ts ⌘S(排队)
  useEditorStore.getState().updateContent(ON_DISK, 'x2');
  const c = saveFile(ON_DISK, fsDeps);
  await ticks();
  writeGates[1]!.release(); // sA
  await vi.waitFor(() => expect(writeGates).toHaveLength(3)); // wA writing
  // A 在 wA 写盘途中又改一笔并 ⌘S(按 P.ts 发起)
  useEditorStore.getState().updateContent(TYPED, 'y2');
  const a1 = saveFile(TYPED, fsDeps);
  await ticks();
  writeGates[2]!.release(); // wA → 改名 P.TS
  await vi.waitFor(() => expect(writeGates).toHaveLength(4)); // wB writing
  writeGates[3]!.release(); // wB → 改名 P.ts
  await vi.waitFor(() => expect(writeGates).toHaveLength(5)); // c writing
  await ticks();
  writeGates[4]!.release();
  let released = 5;
  const settled = { v: false };
  void Promise.all([sA, wA, wB, c, a1]).then(() => (settled.v = true));
  await vi.waitFor(() => {
    while (released < writeGates.length) writeGates[released++]!.release();
    expect(settled.v).toBe(true);
  });
  // 前提:两次改名都成功,两个 tab 分别是 P.TS(y2,改名前排了 ⌘S)与 P.ts(原 p.ts)
  expect(await wA).toEqual({ ok: true, data: RENAMED });
  expect(await wB).toEqual({ ok: true, data: TYPED });
  expect(useEditorStore.getState().tabs.map((t) => [t.id, t.content])).toEqual([
    [RENAMED, 'y2'],
    [TYPED, 'x2'],
  ]);
  const r = await a1;
  const tabA = useEditorStore.getState().tabs.find((t) => t.id === RENAMED);
  expect({ ok: r.ok, stillDirty: tabA?.dirty === true }).not.toEqual({ ok: true, stillDirty: true });
});
