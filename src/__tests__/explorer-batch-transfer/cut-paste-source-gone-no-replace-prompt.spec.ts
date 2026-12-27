// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 剪切的源已不在(被外部删除 / 改名,或上一次在途的粘贴已把它移走)、目标目录有同名项 → 粘贴直接报
// 「找不到」,不弹「是否替换」确认框。此前只在用户点了「替换」之后才探测源:先问一个替换不了的问题(替换后又报找不到;连按两次 ⌘V
// 时第二次粘贴问的是刚移过去的那一项本身)。VSCode pasteFileHandler 对每个要粘贴的源先 fileService.stat(源不在即报错),
// 之后才 findValidPasteFileTarget(目标已存在才问是否覆盖)。(边界审计第 258 轮)
import { describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';

type R<T> = { ok: true; data: T } | { ok: false; code: string; message: string };
const ok = <T,>(data: T): R<T> => ({ ok: true, data });
const notFound = <T,>(): R<T> => ({ ok: false, code: 'FS_NOT_FOUND', message: 'not found' });
const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/** 内存里的工作区:paths 是现存的文件。 */
function makeWorld(initial: readonly string[]) {
  const files = new Set(initial);
  const fs = {
    stat: vi.fn(async (p: string) => (files.has(p) ? ok({ mtimeMs: 1, size: 1, ino: [...files].indexOf(p) + 1, dev: 1 }) : notFound())),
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

describe('剪切粘贴:源已不在时不问是否替换同名项', () => {
  it('剪切的 a.ts 已被外部删除、目标目录有 a.ts → 报找不到,不弹替换确认,目标不动', async () => {
    const w = makeWorld(['/w/dest/a.ts']);
    await transferEntriesInto('move', ['/w/src/a.ts'], '/w/dest', w.deps);
    expect(w.confirmOverwrite).not.toHaveBeenCalled();
    expect(w.onItemFailed).toHaveBeenCalledWith('/w/src/a.ts', 'FS_NOT_FOUND', expect.any(String));
    expect(w.fs.trash).not.toHaveBeenCalled();
    expect([...w.files]).toEqual(['/w/dest/a.ts']);
  });

  it('连按两次 ⌘V(第二次读到的是同一份剪贴板):第二次不问「替换 a.ts」—— 那正是第一次刚移过去的 a.ts', async () => {
    const w = makeWorld(['/w/src/a.ts']);
    const clipboard = ['/w/src/a.ts'];
    await transferEntriesInto('move', clipboard, '/w/dest', w.deps);
    expect([...w.files]).toEqual(['/w/dest/a.ts']);
    await transferEntriesInto('move', clipboard, '/w/dest', w.deps);
    expect(w.confirmOverwrite).not.toHaveBeenCalled();
    expect([...w.files]).toEqual(['/w/dest/a.ts']);
  });
});
