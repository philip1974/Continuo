// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 复制了 x.ts 与 q.ts,q.ts 随后被外部删除(文件监听尚未把它从剪贴板摘掉),粘贴到目录 c:
// 期望整批报 q.ts 找不到、什么都不复制(c 里不出现 x.ts 的副本,撤销栈不记录)。现状:复制不预先探测源,逐项执行 → x.ts 已复制进 c、
// 随后 q.ts 报找不到,得到半截粘贴。VSCode pasteFileHandler 对每个要粘贴的源(剪切与复制同一路径)先 fileService.stat
//(Promise.all,任一源不在即整批报错),之后才 bulkEdit;移动已按此预先探测(第 259 / 260 轮),复制这一兄弟入口没有。(边界审计第 381 轮)
import { describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';

type R<T> = { ok: true; data: T } | { ok: false; code: string; message: string };
const ok = <T,>(data: T): R<T> => ({ ok: true, data });
const notFound = <T,>(): R<T> => ({ ok: false, code: 'FS_NOT_FOUND', message: 'not found' });
const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

describe('explorer-batch-transfer / 复制粘贴时某个源已不在', () => {
  it('整批报找不到,其余源也不复制', async () => {
    const files = new Set(['/r/a/x.ts', '/r/c/keep.ts']);
    const fs = {
      stat: vi.fn(async (p: string) =>
        files.has(p) ? ok({ mtimeMs: 1, size: 1, ino: [...files].indexOf(p) + 1, dev: 1 }) : notFound(),
      ),
      move: vi.fn(async (): Promise<R<undefined>> => ok(undefined)),
      copy: vi.fn(async (src: string, dest: string): Promise<R<undefined>> => {
        if (!files.has(src)) return notFound();
        if (files.has(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
        files.add(dest);
        return ok(undefined);
      }),
      trash: vi.fn(async (): Promise<R<undefined>> => ok(undefined)),
    };
    const onItemFailed = vi.fn();
    const onCopied = vi.fn();
    const deps: BatchTransferDeps = {
      fs: fs as unknown as BatchTransferDeps['fs'],
      makeUniqueDestPicker: async (dir) =>
        makeNamePicker(dir, new Set([...files].filter((p) => dirOf(p) === dir).map(nameOf))),
      isDirectory: async () => false,
      refreshDir: () => {},
      refreshReplaced: () => {},
      onMoved: () => {},
      onCopied,
      onItemFailed,
      onException: () => {},
      confirmMoveOverUnsaved: async () => true,
      confirmOverwrite: async () => 'replace',
    };

    await transferEntriesInto('copy', ['/r/a/x.ts', '/r/b/q.ts'], '/r/c', deps);

    expect(onItemFailed).toHaveBeenCalledWith('/r/b/q.ts', 'FS_NOT_FOUND', 'not found');
    expect(files.has('/r/c/x.ts')).toBe(false);
    expect(onCopied).not.toHaveBeenCalled();
  });
});
