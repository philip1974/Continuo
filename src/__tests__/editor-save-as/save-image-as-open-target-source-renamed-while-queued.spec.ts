// @vitest-environment jsdom
// BDD: editor-save-as / macOS,图片 p.png、q.png 都开着。先把 p.png 另存为 P.png(只差大小写,走改名,慢盘上在途);
// 期间从 q.png 另存为、对话框里选 p.png(已打开的目标)→ a8a053cd3 起复制排进 p 的保存链等改名结束。排队期间在资源管理器里把
// q.png 改名为 r.png(改名只等 q 自己的保存,q 没有在途保存 → 立即改名,tab 随之换成 r.png)。改名完成后轮到复制。
// 期望:另存为成功,按源图片此刻的路径复制,目标文件变成 q 的内容、目标文件只有一个 tab。现状:复制仍按发起时的 /work/q.png,
// 该路径已不存在 → FS_NOT_FOUND,另存为失败。文本另存为同一情形按发起时的内容写目标(save-as.ts 注释「排在目标链里等它在途的
// 保存期间源 tab 被关 / 改名」),图片没有对应处理。a8a053cd3^ 复制在发起时立即执行,不受随后改名影响。
// VSCode 依据:mediaPreviewSaveAs 直接 fileService.copy(源, 目标),不排队,源随后改名不影响已发起的另存为。(边界审计第 251 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { pendingSavesUnder } from '../../panels/Editor/editor-file-actions';

vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const P = '/work/p.png';
const P_CASE = '/work/P.png';
const Q = '/work/q.png';
const R = '/work/r.png';
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; bytes: string; ino: number }>();
const pendingRenames: Array<() => void> = [];
let dialogAnswer = P_CASE;

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: dialogAnswer }),
  writeFile: async () => ({ ok: true, data: undefined }),
  copyFile: async (from, to) => {
    const src = disk.get(from.toLowerCase());
    const dst = disk.get(to.toLowerCase());
    if (src === undefined) return { ok: false, code: 'FS_NOT_FOUND', message: 'missing' };
    if (dst !== undefined) dst.bytes = src.bytes;
    return { ok: true, data: undefined };
  },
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

/** 资源管理器改名(同 explorer:动盘前先等该路径下已打开 tab 的保存)。 */
async function explorerRename(from: string, to: string): Promise<void> {
  const wait = pendingSavesUnder([from]);
  if (wait !== undefined) await wait;
  const e = disk.get(from.toLowerCase())!;
  disk.delete(from.toLowerCase());
  disk.set(to.toLowerCase(), { ...e, name: to.slice(to.lastIndexOf('/') + 1) });
  useEditorStore.getState().renamePath(from, to);
}

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  pendingRenames.length = 0;
  disk.set(P, { name: 'p.png', bytes: 'png-p', ino: 7 });
  disk.set(Q, { name: 'q.png', bytes: 'png-q', ino: 8 });
  useEditorStore.setState({ tabs: [createTab(P, 'png-p'), createTab(Q, 'png-q')], activeTabId: Q });
});

it('图片另存为到已打开目标、排队期间源图片被改名 → 轮到时按源此刻的路径复制,另存为成功', async () => {
  dialogAnswer = P_CASE;
  const renaming = saveTabAs(P, deps);
  await waitFor(() => expect(pendingRenames).toHaveLength(1));
  dialogAnswer = P;
  const copying = saveTabAs(Q, deps);
  await new Promise((r) => setTimeout(r, 0));
  await explorerRename(Q, R);
  pendingRenames.shift()!();
  expect((await renaming).ok).toBe(true);

  const r = await copying;
  expect(r.ok).toBe(true);
  expect(disk.get(P)?.bytes).toBe('png-q');
  // 目标文件只有一个 tab(名字随磁盘)
  expect(useEditorStore.getState().tabs.filter((t) => t.id.toLowerCase() === P).map((t) => t.id)).toEqual([P_CASE]);
});
