// @vitest-environment jsdom
// BDD: editor-save-as / macOS(大小写不敏感卷),图片 q.png、p.png 都开着。先把 q.png 另存为 q.Png(只改大小写,走改名),再从 p.png
// 另存为、对话框里输入 Q.PNG(与已打开的 q.png 同一文件 → 复制到它那里)。0a9f933fb 起复制立即发起、目标定为发起时 tab 的拼写
// q.png,复制期间改名完成后 tab 跟随换到 q.Png。若复制完成前该文件被外部删除(tab 标为已删除),复制按旧拼写 q.png 重新建出文件,
// 而 p.png 的 tab 换到 q.Png → tab 名与磁盘上的文件名不一致。0a9f933fb^ 复制排在改名之后、按此刻的 q.Png 复制,一致。
// 期望:复制完成后图片 tab 的文件名与磁盘上该文件的名字一致。
// VSCode 依据:mediaPreviewSaveAs 按对话框给出的目标资源 fileService.copy 后打开同一资源,编辑器与磁盘文件同名。(边界审计第 252 轮)(边界审计第 252 轮)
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
const leafOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; bytes: string; ino: number }>();
const pendingRenames: Array<() => void> = [];
const pendingCopies: Array<() => void> = [];
let dialogAnswer = Q_CASE;
let nextIno = 20;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: dialogAnswer }),
  writeFile: async () => ({ ok: true, data: undefined }),
  copyFile: (from, to) =>
    new Promise((resolve) => {
      pendingCopies.push(() => {
        const src = disk.get(from.toLowerCase());
        const dst = disk.get(to.toLowerCase());
        if (src === undefined) return resolve({ ok: false, code: 'FS_NOT_FOUND', message: 'missing' });
        // 目标已有 → 覆盖内容、保留磁盘上的拼写;不存在 → 按给出的路径新建
        if (dst !== undefined) dst.bytes = src.bytes;
        else disk.set(to.toLowerCase(), { name: leafOf(to), bytes: src.bytes, ino: nextIno++ });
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

it('复制在途时目标改名完成、随后被外部删除 → 复制完成后图片 tab 的名字与磁盘上的文件名一致', async () => {
  dialogAnswer = Q_CASE;
  const renaming = saveTabAs(Q, deps);
  await waitFor(() => expect(pendingRenames).toHaveLength(1));
  dialogAnswer = '/work/Q.PNG';
  const copying = saveTabAs(P, deps);
  await new Promise((r) => setTimeout(r, 0));
  pendingRenames.shift()!();
  expect((await renaming).ok).toBe(true);
  // 外部删除改名后的文件
  disk.delete(Q);
  useEditorStore.getState().markPathsDeleted([Q_CASE]);
  await waitFor(() => expect(pendingCopies).toHaveLength(1));
  pendingCopies.shift()!();
  expect((await copying).ok).toBe(true);

  const tabs = useEditorStore.getState().tabs.filter((t) => t.orphaned !== true);
  expect(tabs).toHaveLength(1);
  expect(disk.get(tabs[0]!.id.toLowerCase())?.name).toBe(leafOf(tabs[0]!.id));
});
