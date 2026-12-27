// @vitest-environment jsdom
// BDD: editor-save-as / a.ts 另存为 A.ts 后再另存为改回 a.ts(大小写不敏感卷,同一文件),第二次改名写盘在途时按 ⌘S(tab 此刻仍叫 A.ts),
// 这次保存照常写进文件。期望:⌘S 成功,磁盘是最新输入,tab(换回 a.ts 后)干净;不报「找不到 tab A.ts」、不丢下这次输入。
// VSCode 依据:textFileService.saveAs 同一身份只差大小写 → 改名后保存,期间的 save 经同一工作副本的 saveSequentializer 串行,
// 不因编辑器换了资源名而失败(改名几次都一样)。(边界审计第 239 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const UPPER = '/work/A.ts';
const disk = new Map<string, string>();
let onDiskName = 'a.ts';
let dialogTarget = UPPER;
const writeGates: Array<{ content: string; release: () => void }> = [];

const writeFile = vi.fn<SaveAsDeps['writeFile']>(
  (p, c) =>
    new Promise((resolve) => {
      writeGates.push({
        content: c,
        release: () => {
          disk.set(p.toLowerCase(), c);
          resolve({ ok: true, data: undefined });
        },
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
    onDiskName = leaf;
    return { ok: true, data: `/work/${leaf}` };
  },
  stat: async () => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: 7, dev: 1 } }),
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [onDiskName]).map((name) => ({ name, path: `${p}/${name}`, isDirectory: false })),
  }),
};

beforeEach(() => {
  disk.clear();
  writeGates.length = 0;
  onDiskName = 'a.ts';
  dialogTarget = UPPER;
  disk.set(A, 'orig');
  useEditorStore.setState({
    tabs: [{ ...createTab(A, 'orig'), content: 'first', dirty: true }],
    activeTabId: A,
  });
});

it('改回原大小写的另存为写盘在途时按 ⌘S:保存成功,磁盘是最新输入,tab 干净', async () => {
  // 1) a.ts → A.ts;期间 ⌘S(排在 a.ts 的链里),改名后它写盘在途
  const first = saveTabAs(A, saveAsDeps);
  await vi.waitFor(() => expect(writeGates).toHaveLength(1));
  useEditorStore.getState().updateContent(A, 'second');
  const save1 = saveFile(A, fsDeps);
  writeGates[0]!.release();
  expect(await first).toEqual({ ok: true, data: UPPER });
  await vi.waitFor(() => expect(writeGates).toHaveLength(2));

  // 2) A.ts → a.ts;接着输入并 ⌘S(tab 此刻仍叫 A.ts)
  useEditorStore.getState().updateContent(UPPER, 'third');
  dialogTarget = A;
  const second = saveTabAs(UPPER, saveAsDeps);
  await new Promise((r) => setTimeout(r, 0));
  useEditorStore.getState().updateContent(UPPER, 'fourth');
  const save2 = saveFile(UPPER, fsDeps);

  // 慢盘:每次放行最晚发起、尚未放行的写盘
  const settled = { second: false, save2: false, save1: false };
  void second.then(() => (settled.second = true));
  void save2.then(() => (settled.save2 = true));
  void save1.then(() => (settled.save1 = true));
  const released = new Set<number>([0]);
  await vi.waitFor(async () => {
    for (let i = writeGates.length - 1; i >= 0; i--) {
      if (released.has(i)) continue;
      released.add(i);
      writeGates[i]!.release();
      break;
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toEqual({ second: true, save2: true, save1: true });
  });

  expect(await save2).toEqual({ ok: true, data: undefined });
  expect(disk.get(A)).toBe('fourth');
  const tab = useEditorStore.getState().tabs.find((t) => t.id === A);
  expect({ content: tab?.content, dirty: tab?.dirty }).toEqual({ content: 'fourth', dirty: false });
});
