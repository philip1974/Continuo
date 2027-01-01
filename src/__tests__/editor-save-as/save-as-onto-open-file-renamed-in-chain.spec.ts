// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),a.ts 另存为 A.ts(只改大小写)写盘在途时,从 b.ts 另存为 a.ts(覆盖已打开的文件,
// 排进它的保存串行链);排队期间链里的改名把 a.ts 的 tab 换成了 A.ts。期望:另存为轮到时按目标文档此刻的名字 A.ts 写入并更新它 ——
// 同一文件只留一个 tab、名字与磁盘一致(A.ts)、内容是 b.ts 的且干净;随后在该 tab 上 ⌘S 成功,不误报「磁盘已更改」。
// VSCode 依据:doSaveAsTextFile 按资源身份(macOS 上 extUri 忽略大小写)找到目标工作副本,把源内容交给它再 targetModel.save(),
// 同一文件不会出现两个工作副本;工作副本改名后仍是同一个模型。(边界审计第 244 轮)(边界审计第 244 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const UPPER = '/work/A.ts';
const B = '/work/b.ts';
const disk = new Map<string, string>();
let nameOfA = 'a.ts';
let dialogTarget = UPPER;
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
  showSaveDialog: async () => ({ ok: true, data: dialogTarget }),
  writeFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile,
  rename: async (_p, leaf) => {
    nameOfA = leaf;
    return { ok: true, data: `/work/${leaf}` };
  },
  stat: async (p) => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: p.toLowerCase() === A ? 7 : 8, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [nameOfA, 'b.ts']).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  writeGates.length = 0;
  nameOfA = 'a.ts';
  disk.set(A, 'a0');
  disk.set(B, 'b0');
  useEditorStore.setState({
    tabs: [
      { ...createTab(A, 'a0'), content: 'a1', dirty: true },
      { ...createTab(B, 'b0'), content: 'b1', dirty: true },
    ],
    activeTabId: B,
  });
});

it('排在目标链里的另存为轮到时目标已改大小写:写入并更新改名后的 tab,同一文件只留一个 tab,之后 ⌘S 成功', async () => {
  dialogTarget = UPPER;
  const rename = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  dialogTarget = A;
  const onto = saveTabAs(B, saveAsDeps);
  await tick();
  await tick();
  writeGates[0]!();
  expect(await rename).toEqual({ ok: true, data: UPPER });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));
  writeGates[1]!();
  expect((await onto).ok).toBe(true);

  expect(disk.get(A)).toBe('b1');
  const same = useEditorStore
    .getState()
    .tabs.filter((t) => t.id.toLowerCase() === A)
    .map((t) => ({ id: t.id, content: t.content, dirty: t.dirty }));
  expect(same).toEqual([{ id: UPPER, content: 'b1', dirty: false }]);

  useEditorStore.getState().updateContent(UPPER, 'b2');
  const s = saveFile(UPPER, fsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(3));
  writeGates[2]!();
  expect(await s).toEqual({ ok: true, data: undefined });
  expect(disk.get(A)).toBe('b2');
});
