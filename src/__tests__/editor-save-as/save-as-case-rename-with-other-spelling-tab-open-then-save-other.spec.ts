// @vitest-environment jsdom
// BDD: editor-save-as / Windows(大小写不敏感)上同一文件开着两个拼写不同的 tab(c.ts 另存为键入 P.ts、写盘途中按磁盘拼写打开 p.ts,
// 见 save-as-onto-unopened-file-opened-in-other-case-mid-write),P.ts 的 ⌘S 在途时把它另存为只改大小写的 P.TS(改名),随后在 p.ts 里 ⌘S。
// 期望:p.ts 的保存按 p.ts 自己的内容处理 —— 要么写入、要么如实报告失败(磁盘已更改);不能报告成功却什么都没写、p.ts 仍是脏的
// (VSCode:保存返回成功即该编辑器的工作副本已不脏;Windows 上两个拼写是同一工作副本,不会出现保存一个 tab 却落盘另一个 tab 的内容)。
// 现状:保存链按文件身份合并后,链里任何一次改名都让之后轮到的所有任务拿改名后的 id,p.ts 的保存变成保存 P.TS,返回成功,p.ts 的修改
// 没写、也没有任何提示(918270b38 之前 p.ts 自成一条链,按自己的 id 保存,报「磁盘已更改」)。(边界审计第 279 轮)(边界审计第 279 轮)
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

it('同一文件两个拼写的 tab,一个在链里改了大小写后另一个 ⌘S:不报告成功却不写它的内容', async () => {
  // 1. c.ts 另存为 P.ts(磁盘上是 p.ts),写盘途中按磁盘拼写打开 p.ts 并改一笔 → 同一文件两个 tab
  const first = saveTabAs(C, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().openTab({ ...createTab(ON_DISK, 'p0'), content: 'x1', dirty: true });
  writeGates[0]!.release();
  expect(await first).toEqual({ ok: true, data: TYPED });
  expect(useEditorStore.getState().tabs.map((t) => t.id).sort()).toEqual([TYPED, ON_DISK].sort());

  // 2. 在 P.ts 里输入并 ⌘S(写盘在途),再把它另存为只改大小写的 P.TS,随后在 p.ts 里 ⌘S
  useEditorStore.getState().updateContent(TYPED, 'y1');
  const saveTyped = saveFile(TYPED, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  dialogAnswer = RENAMED;
  const rename = saveTabAs(TYPED, saveAsDeps);
  await ticks();
  const saveOnDisk = saveFile(ON_DISK, fsDeps);

  const settled = { a: false, b: false, c: false };
  void saveTyped.then(() => (settled.a = true));
  void rename.then(() => (settled.b = true));
  void saveOnDisk.then(() => (settled.c = true));
  let released = 1;
  await vi.waitFor(() => {
    while (released < writeGates.length) writeGates[released++]!.release();
    expect(settled).toEqual({ a: true, b: true, c: true });
  });
  expect(await rename).toEqual({ ok: true, data: RENAMED });

  const r = await saveOnDisk;
  const tab = useEditorStore.getState().tabs.find((t) => t.id === ON_DISK);
  // 报告成功 ⇒ p.ts 的修改已写盘、tab 不再脏
  expect({ ok: r.ok, stillDirty: tab?.dirty === true }).not.toEqual({ ok: true, stillDirty: true });
});
