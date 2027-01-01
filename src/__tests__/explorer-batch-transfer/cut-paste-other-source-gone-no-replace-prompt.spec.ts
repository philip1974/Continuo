// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 剪切了 q.ts 与 x.ts,q.ts 随后被外部删除(文件监听尚未把它从剪贴板摘掉),粘贴到已有 x.ts 的目录:
// 期望直接报 q.ts 找不到、不弹「是否替换 x.ts」、目标不动。现状:粘贴前只探测「要替换」的源,不替换的 q.ts 没探测 → 先弹替换确认,
// 用户点了「替换」后才报 q.ts 找不到、x.ts 也没移(问了一个不会执行的问题)。VSCode pasteFileHandler 对每个要粘贴的源先
// fileService.stat(Promise.all,任一源不在即整批报错),之后才确认覆盖。(边界审计第 259 轮)
import { describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';

type R<T> = { ok: true; data: T } | { ok: false; code: string; message: string };
const ok = <T,>(data: T): R<T> => ({ ok: true, data });
const notFound = <T,>(): R<T> => ({ ok: false, code: 'FS_NOT_FOUND', message: 'not found' });
const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

function makeWorld(initial: readonly string[]) {
  const files = new Set(initial);
  const fs = {
    stat: vi.fn(async (p: string) =>
      files.has(p) ? ok({ mtimeMs: 1, size: 1, ino: [...files].indexOf(p) + 1, dev: 1 }) : notFound(),
    ),
    move: vi.fn(async (src: string, dest: string): Promise<R<undefined>> => {
      if (!files.has(src)) return notFound();
      if (files.has(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
      files.delete(src);
      files.add(dest);
      return ok(undefined);
    }),
    copy: vi.fn(async (): Promise<R<undefined>> => ok(undefined)),
    trash: vi.fn(async (p: string): Promise<R<undefined>> => (files.delete(p) ? ok(undefined) : notFound())),
  };
  const confirmOverwrite = vi.fn(async () => 'replace' as const);
  const onItemFailed = vi.fn();
  const deps: BatchTransferDeps = {
    fs: fs as unknown as BatchTransferDeps['fs'],
    makeUniqueDestPicker: async (dir) =>
      makeNamePicker(dir, new Set([...files].filter((p) => dirOf(p) === dir).map(nameOf))),
    refreshDir: () => {},
    refreshReplaced: () => {},
    onMoved: () => {},
    onItemFailed,
    onException: (err) => {
      throw err;
    },
    confirmMoveOverUnsaved: async () => true,
    confirmOverwrite,
  };
  return { files, fs, deps, confirmOverwrite, onItemFailed };
}

describe('剪切粘贴:同批另一项源已不在时不问是否替换同名项', () => {
  it('剪切 q.ts、x.ts,q.ts 已被外部删除,目标有 x.ts → 报 q.ts 找不到,不弹替换确认,目标不动', async () => {
    const w = makeWorld(['/w/src/x.ts', '/w/dest/x.ts']);
    await transferEntriesInto('move', ['/w/src/q.ts', '/w/src/x.ts'], '/w/dest', w.deps);
    expect(w.confirmOverwrite).not.toHaveBeenCalled();
    expect(w.onItemFailed).toHaveBeenCalledWith('/w/src/q.ts', 'FS_NOT_FOUND', expect.any(String));
    expect(w.fs.trash).not.toHaveBeenCalled();
    expect([...w.files].sort()).toEqual(['/w/dest/x.ts', '/w/src/x.ts']);
  });
});
