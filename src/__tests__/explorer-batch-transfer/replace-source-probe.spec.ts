// BDD: explorer-batch-transfer / 「替换」前探测源:悬空符号链接照常替换(不跟随链接);探测失败不动目标;目标已进废纸篓而移入失败时告知(第 134 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { transferEntriesInto, type BatchTransferDeps, type DestNamePicker } from '../../panels/Explorer/batch-transfer';

type R = { ok: true; data: undefined } | { ok: false; code: string; message: string };
const OK: R = { ok: true, data: undefined };
let ws: string;
let trashDir: string;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-replace-probe-')));
  trashDir = path.join(ws, '.trash');
  mkdirSync(trashDir);
  mkdirSync(path.join(ws, 'src'));
  mkdirSync(path.join(ws, 'dest'));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));
const lexists = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };

function makeDeps(statOverride?: (p: string) => R | null) {
  const events: string[] = [];
  // 事件里的相对路径统一用 / 写(Windows 上 path.relative 用 \)
  const rel = (p: string) => path.relative(ws, p).replaceAll(path.sep, '/');
  const deps = {
    fs: {
      // 同主进程 fs:move:rename 不跟随链接
      move: async (src: string, dest: string): Promise<R> => {
        if (!lexists(src)) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
        if (lexists(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
        try { renameSync(src, dest); } catch { return { ok: false, code: 'FS_PERMISSION_DENIED', message: 'eacces' }; }
        return OK;
      },
      copy: async (): Promise<R> => OK,
      // 同主进程 statHandler:默认 fs.stat(跟随链接),noFollow → lstat
      stat: async (p: string, o?: { noFollow?: boolean }) => {
        const forced = statOverride?.(p);
        if (forced) return forced;
        try {
          const st = o?.noFollow === true ? lstatSync(p) : statSync(p);
          return { ok: true, data: { ino: st.ino, dev: st.dev } };
        } catch {
          return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
        }
      },
      trash: async (p: string): Promise<R> => {
        if (!lexists(p)) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
        renameSync(p, path.join(trashDir, path.basename(p)));
        events.push(`trash:${rel(p)}`);
        return OK;
      },
    },
    makeUniqueDestPicker: async (dir: string): Promise<DestNamePicker> => {
      const names = new Set(readdirSync(dir));
      return (name) => path.join(dir, names.has(name) ? `${name} copy` : name);
    },
    confirmOverwrite: async () => 'replace' as const,
    confirmMoveOverUnsaved: async () => true,
    refreshDir: () => {},
    refreshReplaced: () => {},
    onMoved: (s: string, d: string) => void events.push(`moved:${rel(s)}->${rel(d)}`),
    onItemFailed: (s: string, code: string, _m: string, replacedInTrash?: boolean) =>
      void events.push(`failed:${rel(s)}:${code}${replacedInTrash ? ':replaced-in-trash' : ''}`),
    onException: (e: unknown) => void events.push(`exception:${String(e)}`),
  };
  return { deps: deps as unknown as BatchTransferDeps, events };
}

describe('替换移动:探测源与目标去向', () => {
  it('对照:悬空符号链接移动到没有同名项的目录 → 成功(不经 stat)', async () => {
    const src = path.join(ws, 'src/link');
    symlinkSync('./nowhere', src);
    const { deps, events } = makeDeps();
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect(events).toEqual(['moved:src/link->dest/link']);
  });

  it('悬空符号链接替换同名项 → 应照常替换(回归:被当成「源已不存在」)', async () => {
    const src = path.join(ws, 'src/link');
    const dest = path.join(ws, 'dest/link');
    symlinkSync('./nowhere', src);
    writeFileSync(dest, 'old');
    const { deps, events } = makeDeps();
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect({ events, destIsLink: lexists(dest) && lstatSync(dest).isSymbolicLink() && readlinkSync(dest).replaceAll(path.sep, '/') }).toEqual({
      events: ['trash:dest/link', 'moved:src/link->dest/link'],
      destIsLink: './nowhere',
    });
  });

  it('源 stat 报权限(其它失败码)→ 不动目标', async () => {
    const src = path.join(ws, 'src/a.txt');
    const dest = path.join(ws, 'dest/a.txt');
    writeFileSync(src, 'new');
    writeFileSync(dest, 'precious');
    const { deps, events } = makeDeps((p) => (p === src ? { ok: false, code: 'FS_PERMISSION_DENIED', message: 'eacces' } : null));
    // 让 move 也失败(源所在目录不可搜索时 rename 同样 EACCES)
    (deps.fs as { move: unknown }).move = async (): Promise<R> => ({ ok: false, code: 'FS_PERMISSION_DENIED', message: 'eacces' });
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect({ events, destStillThere: existsSync(dest) }).toEqual({ events: ['failed:src/a.txt:FS_PERMISSION_DENIED'], destStillThere: true });
  });

  it('源探测得到、目标已进废纸篓、随后移入失败 → 失败回调带「目标已在废纸篓」', async () => {
    const src = path.join(ws, 'src/a.txt');
    const dest = path.join(ws, 'dest/a.txt');
    writeFileSync(src, 'new');
    writeFileSync(dest, 'precious');
    const { deps, events } = makeDeps();
    (deps.fs as { move: unknown }).move = async (): Promise<R> => ({ ok: false, code: 'FS_PERMISSION_DENIED', message: 'eacces' });
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect(events).toEqual(['trash:dest/a.txt', 'failed:src/a.txt:FS_PERMISSION_DENIED:replaced-in-trash']);
  });
});
