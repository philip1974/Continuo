// @vitest-environment jsdom
// BDD: explorer-batch-transfer / Linux(ext4 等大小写、Unicode 规范化都敏感)上 /r 下并存只差规范化的两个文件夹「café」(NFC)与「café」(NFD),
// 把 NFC 文件夹里的 NFD「café」移到 /r:同名项 /r/café(NFD)是另一个文件夹、不是源的上级 → 照常问是否替换,确认后只把它送进废纸篓、移入成功。
// 上级判定按 sameNameKey 折叠 NFC 后,把这两个不同的文件夹当成同一个、误判同名项是源的上级 → 不问替换,移动报已存在。
// VSCode 在 Linux 上用大小写敏感、不做规范化的 extUri 判上级(isEqualOrParent),同名项不是上级 → 提供替换。(边界审计第 258 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';

type R = { ok: true; data: undefined } | { ok: false; code: string; message: string };
const OK: R = { ok: true, data: undefined };
const NFC = 'caf\u00e9';
const NFD = 'cafe\u0301';

beforeEach(() => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
});
afterEach(() => vi.restoreAllMocks());

// 大小写、规范化都敏感的内存文件系统(ext4):键即原串
function makeFs(paths: readonly string[]) {
  const nodes = new Set(paths);
  const trashed: string[] = [];
  const under = (p: string) => [...nodes].filter((k) => k === p || k.startsWith(`${p}/`));
  const list = (dir: string) =>
    [...nodes].filter((p) => p.slice(0, p.lastIndexOf('/')) === dir).map((p) => p.slice(p.lastIndexOf('/') + 1));
  const fs = {
    move: vi.fn(async (src: string, dest: string): Promise<R> => {
      if (!nodes.has(src)) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
      if (nodes.has(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
      for (const k of under(src)) {
        nodes.delete(k);
        nodes.add(dest + k.slice(src.length));
      }
      return OK;
    }),
    copy: vi.fn(async (): Promise<R> => OK),
    trash: vi.fn(async (p: string): Promise<R> => {
      const ks = under(p);
      if (ks.length === 0) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
      for (const k of ks) {
        trashed.push(k);
        nodes.delete(k);
      }
      return OK;
    }),
  };
  return { fs, trashed, list, has: (p: string) => nodes.has(p) };
}

describe('Linux 移动遇同名:同名项与源的上级只差 Unicode 规范化(两个不同的文件夹)', () => {
  it(`把 /r/${NFC}/${NFD} 移到 /r(/r 下另有 NFD 的 ${NFD} 文件夹):问是否替换,确认后只替换那个文件夹`, async () => {
    const m = makeFs([`/r/${NFC}`, `/r/${NFC}/${NFD}`, `/r/${NFC}/keep.ts`, `/r/${NFD}`, `/r/${NFD}/old.ts`]);
    const confirmOverwrite = vi.fn(async () => 'replace' as const);
    const onItemFailed = vi.fn();
    const deps = {
      fs: m.fs,
      makeUniqueDestPicker: async (dir: string) => makeNamePicker(dir, new Set(m.list(dir))),
      isDirectory: async () => false,
      refreshDir: vi.fn(),
      refreshReplaced: vi.fn(),
      onMoved: vi.fn(),
      onStayed: vi.fn(),
      onItemFailed,
      onException: vi.fn(),
      confirmMoveOverUnsaved: vi.fn(async () => true),
      confirmOverwrite,
      root: '/r',
    } as unknown as BatchTransferDeps;
    await transferEntriesInto('move', [`/r/${NFC}/${NFD}`], '/r', deps);
    expect(confirmOverwrite).toHaveBeenCalledWith([NFD], false);
    expect(onItemFailed).not.toHaveBeenCalled();
    expect(m.trashed).toEqual([`/r/${NFD}`, `/r/${NFD}/old.ts`]);
    expect(m.has(`/r/${NFC}/keep.ts`)).toBe(true);
    expect(m.has(`/r/${NFD}`)).toBe(true);
  });
});
