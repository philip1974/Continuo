// @vitest-environment jsdom
// BDD: explorer-file-undo / 删除时目标已不在(读回内容之后被改名 / 移走)→ 不入撤销栈(边界审计第 182 轮)
// 删除先读回内容供 ⌘Z 重建(captureForUndo),再移到废纸篓。两步之间该项不在了(在途的重命名先完成 / 外部移走)时,废纸篓报
// 「找不到」被当成「已删除」(removed 含它,用于关 tab 等清理)—— 撤销记录也据此带上读回的内容:此后 ⌘Z 在已改名的文件旁
// 再建出旧名文件(这次删除实际没有删掉任何东西)。
import { describe, expect, it, vi } from 'vitest';
import { captureForUndo, deleteOpFor } from '../../panels/Explorer/file-undo';
import { trashItemsAndCleanup } from '../../panels/Explorer/mutate-actions';

const OLD = '/work/old.ts';

async function deleteOp(trashResult: { ok: true } | { ok: false; code: string; message: string }) {
  const backup = await captureForUndo(
    { readForUndo: vi.fn(async () => ({ ok: true as const, data: { kind: 'file' as const, content: 'body\n' } })) } as never,
    [OLD],
  );
  const result = await trashItemsAndCleanup(
    [OLD],
    { fs: { trash: vi.fn(async () => trashResult) } } as never,
    { invalidateChildrenIds: vi.fn() },
    vi.fn(),
  );
  return deleteOpFor(backup, result.deleted);
}

describe('删除的撤销记录只含这次真的删掉的项', () => {
  it('对照:移到废纸篓成功 → 记录带读回的内容', async () => {
    expect((await deleteOp({ ok: true })).entries.map((e) => e.path)).toEqual([OLD]);
  });

  it('读回内容之后该项已不在(废纸篓报找不到)→ 不记录(⌘Z 不凭空建出旧名文件)', async () => {
    expect((await deleteOp({ ok: false, code: 'FS_NOT_FOUND', message: 'nf' })).entries).toEqual([]);
  });
});
