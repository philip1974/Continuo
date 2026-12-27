// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),图片 q.png、p.png 都开着。先把 q.png 另存为 q.Png(只差大小写 = 同一文件,走改名),
// 改名还在途时,从 p.png 另存为、在对话框里也输入 q.Png(与已打开的 q.png 是同一文件,977c8a3bb 起按 dev + ino 认作「目标已打开」)。
// 改名先完成、复制后完成。期望:同一文件只留一个 tab(名字随磁盘 = q.Png,内容按复制后的磁盘重读),不出现两个指向同一文件的 tab。
// 现状:977c8a3bb 在发起时就把复制目标定成已打开 tab 此刻的 id(q.png);图片复制不进保存串行链,改名完成后那个 tab 已换成 q.Png,
// 复制完成后 p.png 的 tab 仍换到旧拼写 q.png → q.png(新内容)与 q.Png(干净却显示旧图)两个 tab 指向同一文件,且 q.png 与磁盘名不符。
// 5fc47a188^ 按对话框原样的 q.Png 复制并换过去,与改名后的 tab 合并,只剩一个。
// VSCode 依据:mediaPreviewSaveAs 复制后打开目标资源;编辑器资源经 uriIdentityService.asCanonicalUri 归一(macOS 上忽略大小写),
// 同一文件不会出现两个编辑器。文本另存为在这里排进目标文档的保存链、轮到时取目标此刻的 id(7c1c4917c),图片没有同样处理。(边界审计第 250 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const Q = '/work/q.png';
const Q_CASE = '/work/q.Png';
const P = '/work/p.png';
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; bytes: string; ino: number }>();
const pendingRenames: Array<() => void> = [];
const pendingCopies: Array<() => void> = [];
let dialogAnswer = Q_CASE;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: dialogAnswer }),
  writeFile: async () => ({ ok: true, data: undefined }),
  copyFile: (from, to) =>
    new Promise((resolve) => {
      pendingCopies.push(() => {
        const src = disk.get(from.toLowerCase());
        const dst = disk.get(to.toLowerCase());
        if (src !== undefined && dst !== undefined) dst.bytes = src.bytes;
        resolve({ ok: true, data: undefined });
      });
    }),
  readFile: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true, data: e.bytes };
  },
  rename: (p, leaf) =>
    new Promise((resolve) => {
      pendingRenames.push(() => {
        const e = disk.get(p.toLowerCase());
        if (e !== undefined) e.name = leaf;
        resolve({ ok: true, data: `/work/${leaf}` });
      });
    }),
  stat: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined
      ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' }
      : { ok: true, data: { mtimeMs: 1, size: 1, ino: e.ino, dev: 1 } };
  },
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [...disk.values()].map((e) => e.name)).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  pendingRenames.length = 0;
  pendingCopies.length = 0;
  disk.set(Q, { name: 'q.png', bytes: 'png-q', ino: 7 });
  disk.set(P, { name: 'p.png', bytes: 'png-p', ino: 8 });
  useEditorStore.setState({ tabs: [createTab(Q, 'png-q'), createTab(P, 'png-p')], activeTabId: P });
});

it('图片另存为到正在改大小写的已打开文件:改名先完成、复制后完成,同一文件只留一个 tab', async () => {
  dialogAnswer = Q_CASE;
  const renaming = saveTabAs(Q, deps);
  await waitFor(() => expect(pendingRenames).toHaveLength(1));
  dialogAnswer = Q_CASE;
  const copying = saveTabAs(P, deps);
  // 改名先完成(复制排在它之后,或已发起在途)
  await new Promise((r) => setTimeout(r, 0));
  pendingRenames.shift()!();
  expect((await renaming).ok).toBe(true);
  await waitFor(() => expect(pendingCopies).toHaveLength(1));
  pendingCopies.shift()!();
  expect((await copying).ok).toBe(true);

  await waitFor(() => expect(disk.get(Q)?.bytes).toBe('png-p'));
  expect(disk.get(Q)?.name).toBe('q.Png');
  // 同一磁盘文件只有一个 tab,名字与磁盘上的一致
  expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual([Q_CASE]);
});
