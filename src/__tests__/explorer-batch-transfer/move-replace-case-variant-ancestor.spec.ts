// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 移动遇同名时,同名项只差大小写地是源(或同批另一个源)的上级 —— macOS / Windows 默认大小写不敏感,
// `/r/button` 就是 `/r/Button`:不提供替换(否则「替换」先把含源的文件夹整个送进废纸篓,随后移动报找不到),与大小写相同时
// (`/r/A/A` 移到 `/r`)的既有拒绝一致。VSCode 按文件系统大小写口径(uriIdentityService.extUri)判上级,同样拒绝。(边界审计第 257 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';

type R = { ok: true; data: undefined } | { ok: false; code: string; message: string };
const OK: R = { ok: true, data: undefined };

beforeEach(() => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
});
afterEach(() => vi.restoreAllMocks());

// 大小写不敏感的内存文件系统(APFS 默认):键按小写,值保留原拼写
function makeFs(paths: readonly string[]) {
  const nodes = new Map<string, string>(paths.map((p) => [p.toLowerCase(), p]));
  const trashed: string[] = [];
  const under = (p: string) =>
    [...nodes.keys()].filter((k) => k === p.toLowerCase() || k.startsWith(`${p.toLowerCase()}/`));
  const list = (dir: string) =>
    [...nodes.values()]
      .filter((p) => p.slice(0, p.lastIndexOf('/')).toLowerCase() === dir.toLowerCase())
      .map((p) => p.slice(p.lastIndexOf('/') + 1));
  const fs = {
    move: vi.fn(async (src: string, dest: string): Promise<R> => {
      if (!nodes.has(src.toLowerCase())) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
      if (nodes.has(dest.toLowerCase())) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
      for (const k of under(src)) {
        const p = nodes.get(k)!;
        nodes.delete(k);
        const np = dest + p.slice(src.length);
        nodes.set(np.toLowerCase(), np);
      }
      return OK;
    }),
    copy: vi.fn(async (): Promise<R> => OK),
    trash: vi.fn(async (p: string): Promise<R> => {
      const ks = under(p);
      if (ks.length === 0) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
      for (const k of ks) {
        trashed.push(nodes.get(k)!);
        nodes.delete(k);
      }
      return OK;
    }),
  };
  return { fs, trashed, list, has: (p: string) => nodes.has(p.toLowerCase()) };
}

function makeDeps(m: ReturnType<typeof makeFs>) {
  const deps = {
    fs: m.fs,
    makeUniqueDestPicker: async (dir: string) => makeNamePicker(dir, new Set(m.list(dir))),
    isDirectory: async () => false,
    refreshDir: vi.fn(),
    refreshReplaced: vi.fn(),
    onMoved: vi.fn(),
    onStayed: vi.fn(),
    onItemFailed: vi.fn(),
    onException: vi.fn(),
    confirmMoveOverUnsaved: vi.fn(async () => true),
    confirmOverwrite: vi.fn(async () => 'replace' as const),
    root: '/r',
  };
  return { deps: deps as unknown as BatchTransferDeps, spies: deps };
}

describe('移动遇同名:只差大小写的同名项是源的上级', () => {
  it('把 /r/Button/button 移到 /r(/r 下已有只差大小写的 Button):不问替换、不把含源的 /r/Button 送进废纸篓', async () => {
    const m = makeFs(['/r/Button', '/r/Button/button', '/r/Button/index.ts']);
    const { deps, spies } = makeDeps(m);
    await transferEntriesInto('move', ['/r/Button/button'], '/r', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(m.fs.trash).not.toHaveBeenCalled();
    expect(m.trashed).toEqual([]);
    expect(m.has('/r/Button/button')).toBe(true);
    expect(m.has('/r/Button/index.ts')).toBe(true);
  });

  it('同批另一个源(/r/Lib,已在 /r 不动)与 /r/pkg/lib 同名只差大小写:不提供替换,不把剪切的 /r/Lib 送进废纸篓', async () => {
    const m = makeFs(['/r/Lib', '/r/Lib/a.ts', '/r/pkg', '/r/pkg/lib']);
    const { deps, spies } = makeDeps(m);
    await transferEntriesInto('move', ['/r/Lib', '/r/pkg/lib'], '/r', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(m.trashed).toEqual([]);
    expect(m.has('/r/Lib/a.ts')).toBe(true);
  });
});
