// @vitest-environment jsdom
// BDD: editor-save-as / Windows(大小写不敏感)上从 c.ts 另存为磁盘上已存在、但没有打开的 p.ts,对话框里键入的拼写是 P.ts(系统确认覆盖)。
// 写盘在途(慢盘)时用户从资源管理器按磁盘拼写打开 p.ts、改一笔按 ⌘S。期望:同一文件不并发写两次 —— p.ts 的保存排在另存为的写盘之后
// (同 save-as-onto-unopened-file-opened-and-saved-mid-write,只是拼写只差大小写)。
// VSCode 依据:Windows 上 uriIdentityService 按忽略大小写的资源身份取工作副本,P.ts 与 p.ts 是同一个工作副本、经同一个
// saveSequentializer 串行(textFileService.doSaveAsTextFile → targetModel.save())。
// 现状:另存为的写盘按选定路径的原样字符串排进保存链,⌘S 按 p.ts 的 tab id 排进另一条链,两次写盘并发,落盘顺序取决于 IO。(边界审计第 278 轮)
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
// 大小写不敏感的卷:按小写存取
const disk = new Map<string, string>();
const key = (p: string) => p.toLowerCase();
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
  showSaveDialog: async () => ({ ok: true, data: TYPED }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
};
const platform = navigator.platform;

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true });
  disk.clear();
  writeGates.length = 0;
  disk.set(key(ON_DISK), 'p0');
  disk.set(key(C), 'c0');
  useEditorStore.setState({ tabs: [{ ...createTab(C, 'c0'), content: 'c1', dirty: true }], activeTabId: C });
});

afterEach(() => {
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
});

it('另存为写盘在途时按另一种大小写打开目标并保存:目标的保存等另存为落盘后才写,不并发写同一文件', async () => {
  const as = saveTabAs(C, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  expect(writeGates[0]).toMatchObject({ path: TYPED, content: 'c1' });
  // 写盘在途:用户按磁盘拼写打开 p.ts(读到的还是旧磁盘内容)、改一笔、⌘S
  useEditorStore.getState().openTab({ ...createTab(ON_DISK, 'p0'), content: 'p1', dirty: true });
  const s = saveFile(ON_DISK, fsDeps);
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  // 另存为的写盘尚未完成:不应再对同一文件发起第二次写盘
  expect(writeGates.map((g) => key(g.path))).toEqual([key(ON_DISK)]);
  writeGates[0]!.release();
  expect(await as).toEqual({ ok: true, data: TYPED });
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  for (const g of writeGates.slice(1)) g.release();
  await s;
  expect(disk.get(key(ON_DISK))).toBe('c1');
});
