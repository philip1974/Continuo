// BDD: explorer-batch-transfer / 「替换」确认框开着时源被外部删除:不动目标(不白白进废纸篓);目标被删照常移动(边界审计第 133 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FsApi } from '../../lib/fs/api';
import { transferEntriesInto, type BatchTransferDeps, type DestNamePicker } from '../../panels/Explorer/batch-transfer';

type R = { ok: true; data: undefined } | { ok: false; code: string; message: string };
const OK: R = { ok: true, data: undefined };
let ws: string;
let trashDir: string;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-replace-gone-')));
  trashDir = path.join(ws, '.trash');
  mkdirSync(trashDir);
  mkdirSync(path.join(ws, 'src'));
  mkdirSync(path.join(ws, 'dest'));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));

function makeDeps(whileConfirmOpen: () => void) {
  const events: string[] = [];
  // 事件里的相对路径统一用 / 写(Windows 上 path.relative 用 \)
  const rel = (p: string) => path.relative(ws, p).replaceAll(path.sep, '/');
  const deps = {
    fs: {
      move: async (src: string, dest: string): Promise<R> => {
        if (!existsSync(src)) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
        if (existsSync(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
        renameSync(src, dest);
        return OK;
      },
      copy: async (): Promise<R> => OK,
      stat: (async (p: string) =>
        existsSync(p) ? { ok: true, data: { ino: statSync(p).ino, dev: statSync(p).dev } } : { ok: false, code: 'FS_NOT_FOUND', message: 'nf' }) as unknown as FsApi['stat'],
      trash: async (p: string): Promise<R> => {
        if (!existsSync(p)) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
        renameSync(p, path.join(trashDir, path.basename(p)));
        events.push(`trash:${rel(p)}`);
        return OK;
      },
    },
    makeUniqueDestPicker: async (dir: string): Promise<DestNamePicker> => {
      const names = new Set(readdirSync(dir));
      return (name) => path.join(dir, names.has(name) ? `${name} copy` : name);
    },
    confirmOverwrite: async (names: readonly string[]) => {
      events.push(`overwrite?${names.join(',')}`);
      whileConfirmOpen();
      return 'replace' as const;
    },
    confirmMoveOverUnsaved: async () => true,
    refreshDir: () => {},
    refreshReplaced: () => {},
    onMoved: (s: string, d: string) => void events.push(`moved:${rel(s)}->${rel(d)}`),
    onItemFailed: (s: string, code: string) => void events.push(`failed:${rel(s)}:${code}`),
    onException: (e: unknown) => void events.push(`exception:${String(e)}`),
  };
  return { deps: deps as unknown as BatchTransferDeps, events };
}

describe('替换确认框开着时源 / 目标消失', () => {
  it('源在确认框开着时被外部删除 → 点「替换」:目标不应被移进废纸篓', async () => {
    const src = path.join(ws, 'src/a.txt');
    const dest = path.join(ws, 'dest/a.txt');
    writeFileSync(src, 'new');
    writeFileSync(dest, 'precious');
    const { deps, events } = makeDeps(() => rmSync(src));
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect({ events, destStillThere: existsSync(dest), inTrash: readdirSync(trashDir) }).toEqual({
      events: ['overwrite?a.txt', 'failed:src/a.txt:FS_NOT_FOUND'],
      destStillThere: true,
      inTrash: [],
    });
  });

  it('批量三项都同名,第 2 项源被删 → 第 2 项的目标不应进废纸篓', async () => {
    for (const n of ['a.txt', 'b.txt', 'c.txt']) {
      writeFileSync(path.join(ws, 'src', n), `new-${n}`);
      writeFileSync(path.join(ws, 'dest', n), `old-${n}`);
    }
    const { deps, events } = makeDeps(() => rmSync(path.join(ws, 'src/b.txt')));
    await transferEntriesInto('move', ['a.txt', 'b.txt', 'c.txt'].map((n) => path.join(ws, 'src', n)), path.join(ws, 'dest'), deps);
    expect({ events, destB: existsSync(path.join(ws, 'dest/b.txt')), destC: readFileSync(path.join(ws, 'dest/c.txt'), 'utf8') }).toEqual({
      events: ['overwrite?a.txt,b.txt,c.txt', 'trash:dest/a.txt', 'moved:src/a.txt->dest/a.txt', 'failed:src/b.txt:FS_NOT_FOUND'],
      destB: true,
      destC: 'old-c.txt',
    });
  });

  it('对照:目标在确认框开着时被外部删除 → 点「替换」照常移动', async () => {
    const src = path.join(ws, 'src/a.txt');
    const dest = path.join(ws, 'dest/a.txt');
    writeFileSync(src, 'new');
    writeFileSync(dest, 'old');
    const { deps, events } = makeDeps(() => rmSync(dest));
    await transferEntriesInto('move', [src], path.join(ws, 'dest'), deps);
    expect({ events, dest: readFileSync(dest, 'utf8') }).toEqual({ events: ['overwrite?a.txt', 'moved:src/a.txt->dest/a.txt'], dest: 'new' });
  });
});
