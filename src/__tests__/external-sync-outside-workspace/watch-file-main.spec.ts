// main 侧 fs:watch-file(工作区外可见文件的父目录 watcher):只接受本窗口经 fs:read-file 读过 / 经 fs:write-file 写过(另存为)的文件;对父目录装**非递归**
// watcher,同目录按引用计数共享;变化经 fs:dir-changed 广播(带文件名);unwatch / 关窗 / reload 释放;数量有上限(超出拒绝)。
// 对齐 VSCode editorService.handleVisibleEditorsChange(可见的工作区外资源单独 fileService.watch)。

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { FS_CHANNELS } from '../../../electron/shared/fs-channels';

const m = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  senderToWindow: new Map<object, { id: number }>(),
  watchers: [] as Array<{
    path: string;
    opts: { recursive?: boolean };
    cb: (eventType: string, filename: string | null) => void;
    close: ReturnType<typeof vi.fn>;
    emitter: import('node:events').EventEmitter;
  }>,
  sent: [] as Array<{ channel: string; payload: unknown }>,
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, h: (event: unknown, raw: unknown) => Promise<unknown>) => m.handlers.set(channel, h),
  },
  BrowserWindow: {
    fromWebContents: (sender: object) => m.senderToWindow.get(sender) ?? null,
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (channel: string, payload: unknown) => m.sent.push({ channel, payload }),
        },
      },
    ],
    fromId: (id: number) => ({
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => m.sent.push({ channel: `${channel}@${String(id)}`, payload }),
      },
    }),
  },
  dialog: {},
  shell: {},
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const watch = vi.fn(
    (p: string, opts: { recursive?: boolean }, cb: (eventType: string, filename: string | null) => void) => {
      const close = vi.fn();
      const emitter = Object.assign(new EventEmitter(), { close });
      m.watchers.push({ path: p, opts, cb, close, emitter });
      return emitter;
    },
  );
  return { ...actual, default: { ...actual, watch }, watch };
});

// fs:read-file 的读取本身不是这里的关注点:桩成固定文本(登记「本窗口读过」走真实 recordingReadFileHandler)。
vi.mock('../../../electron/main/ipc/fs/read-file', () => ({
  readFile: vi.fn(async () => ({ content: 'log\n', encoding: 'utf8' })),
}));
vi.mock('../../../electron/main/ipc/fs/atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../electron/main/ipc/fs/atomic-write')>();
  return {
    ...actual,
    // /links/ 下的文件是指向 /opt/real/ 同名文件的符号链接
    resolveSymlinkTarget: async (p: string) => (p.startsWith('/links/') ? `/opt/real/${p.slice('/links/'.length)}` : p),
    // 编辑器写盘(fs:write-file):路径含 /fail/ 的写失败,其余成功
    atomicWriteFile: vi.fn(async (p: string) => {
      if (p.includes('/fail/')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return { mtimeMs: 1, size: 1, ino: 1 };
    }),
  };
});

import { MAX_FILE_WATCHERS, registerFsIpc, releaseFsWatchersForWindow } from '../../../electron/main/ipc/fs.ipc';
import { _reset as resetEditorDocuments } from '../../../electron/main/services/window-editor-documents.service';

let nextWcId = 500;
function makeSender(windowId: number) {
  const emitter = new EventEmitter();
  const sender = Object.assign(emitter, { id: nextWcId++ });
  m.senderToWindow.set(sender, { id: windowId });
  return {
    event: { sender, senderFrame: { url: 'file:///app/index.html' } },
    reload: () => emitter.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }),
  };
}

type Result = { ok: boolean; code?: string };
const invoke = async (channel: string, event: unknown, payload: unknown): Promise<Result> =>
  (await m.handlers.get(channel)!(event, payload)) as Result;

async function open(event: unknown, path: string): Promise<void> {
  expect((await invoke(FS_CHANNELS.READ_FILE, event, { path })).ok).toBe(true);
}

const watchersOf = (p: string) => m.watchers.filter((w) => w.path === p);
// 多数用例的夹具是 POSIX 绝对路径(/var/log/app.log),链接 / 写失败按 `/links/`、`/fail/` 字面桩出。Windows 上这些不是规范的
// 绝对路径(path.resolve 补上盘符),main 按设计拒绝(只认规范路径)→ 这些用例只在 POSIX 跑;Windows 上真实路径的同一链路
// 由下方「被 watch 的目录自身被删除 / 改名」组(tmpdir 下的真实目录)覆盖。
const posixFixture = it.skipIf(process.platform === 'win32');
const flushImmediate = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  m.handlers.clear();
  registerFsIpc();
});
afterEach(() => {
  releaseFsWatchersForWindow(1);
  releaseFsWatchersForWindow(2);
  resetEditorDocuments();
  m.watchers.length = 0;
  m.sent.length = 0;
  m.senderToWindow.clear();
});

describe('fs:watch-file · 工作区外已打开文件的父目录 watcher', () => {
  posixFixture('父目录 watcher 异步失效(error)→ 按文件向持有窗口推 fs:watch-lost;已 unwatch 的文件不推(边界审计第 122 轮)', async () => {
    const win = makeSender(1);
    for (const p of ['/var/log/app.log', '/var/log/b.log', '/var/log/c.log']) {
      await open(win.event, p);
      expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: p })).ok).toBe(true);
    }
    await invoke(FS_CHANNELS.UNWATCH_FILE, win.event, { path: '/var/log/c.log' });
    // 同一文件 watch 两次、unwatch 一次(在途时切走又切回):仍持有 → 仍通知(第 123 轮复审)
    await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/var/log/b.log' });
    await invoke(FS_CHANNELS.UNWATCH_FILE, win.event, { path: '/var/log/b.log' });
    const [w] = watchersOf('/var/log');
    w!.emitter.emit('error', Object.assign(new Error('EIO'), { code: 'EIO' }));
    await flushImmediate();
    const lost = m.sent.filter((s) => s.channel === `${FS_CHANNELS.WATCH_LOST}@1`).map((s) => (s.payload as { path: string }).path);
    expect(lost.sort()).toEqual(['/var/log/app.log', '/var/log/b.log']);
    // renderer 收到后重新申请 → 新 watcher
    expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/var/log/app.log' })).ok).toBe(true);
    expect(watchersOf('/var/log')).toHaveLength(2);
  });

  posixFixture('本窗口读过的文件 → 对父目录装非递归 watcher;目录内变化经 fs:dir-changed 广播(带文件名)', async () => {
    const win = makeSender(1);
    await open(win.event, '/var/log/app.log');
    expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/var/log/app.log' })).ok).toBe(true);

    const [w] = watchersOf('/var/log');
    expect(w).toBeDefined();
    expect(w!.opts.recursive).toBe(false);

    w!.cb('change', 'app.log');
    await flushImmediate();
    expect(m.sent).toContainEqual({
      channel: FS_CHANNELS.DIR_CHANGED,
      payload: { path: '/var/log', files: ['app.log'], changeOnly: true },
    });
  });

  it('本窗口没读过的文件、不规范路径(含 ..)→ 拒绝,不装 watcher', async () => {
    const a = makeSender(1);
    const b = makeSender(2);
    await open(b.event, '/etc/hosts');
    expect(await invoke(FS_CHANNELS.WATCH_FILE, a.event, { path: '/etc/hosts' })).toMatchObject({ ok: false, code: 'FS_DENIED' });
    await open(a.event, '/tmp/x/../y.log');
    expect(await invoke(FS_CHANNELS.WATCH_FILE, a.event, { path: '/tmp/x/../y.log' })).toMatchObject({ ok: false, code: 'FS_DENIED' });
    expect(m.watchers).toHaveLength(0);
  });

  posixFixture('另存为:本窗口经 fs:write-file 写成功的新路径(从未读过)同样接受;写失败 / 别的窗口写的不接受', async () => {
    const a = makeSender(1);
    const b = makeSender(2);
    expect((await invoke(FS_CHANNELS.WRITE_FILE, a.event, { path: '/saved/new.log', content: 'x' })).ok).toBe(true);
    expect((await invoke(FS_CHANNELS.WATCH_FILE, a.event, { path: '/saved/new.log' })).ok).toBe(true);
    expect(watchersOf('/saved')).toHaveLength(1);

    expect((await invoke(FS_CHANNELS.WRITE_FILE, a.event, { path: '/fail/new.log', content: 'x' })).ok).toBe(false);
    expect(await invoke(FS_CHANNELS.WATCH_FILE, a.event, { path: '/fail/new.log' })).toMatchObject({ ok: false, code: 'FS_DENIED' });

    expect((await invoke(FS_CHANNELS.WRITE_FILE, b.event, { path: '/other/b.log', content: 'x' })).ok).toBe(true);
    expect(await invoke(FS_CHANNELS.WATCH_FILE, a.event, { path: '/other/b.log' })).toMatchObject({ ok: false, code: 'FS_DENIED' });
    expect(watchersOf('/fail')).toHaveLength(0);
    expect(watchersOf('/other')).toHaveLength(0);
  });

  // 第 314 轮 B:经符号链接读过的文件,其真实目标同样算本窗口读过(对齐 VSCode nodejsWatcher 按 realpath 监视):renderer 对链接 tab
  // 另 watch realPath,目标所在目录的变化才送得到。
  posixFixture('经符号链接读过 → 链接真实目标(fs:read-file 带回的 realPath)同样接受,对目标的父目录装 watcher', async () => {
    const win = makeSender(1);
    const other = makeSender(2);
    await open(win.event, '/links/app.log');
    expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/opt/real/app.log' })).ok).toBe(true);
    expect(watchersOf('/opt/real')).toHaveLength(1);
    expect(await invoke(FS_CHANNELS.WATCH_FILE, other.event, { path: '/opt/real/app.log' })).toMatchObject({
      ok: false,
      code: 'FS_DENIED',
    });
  });

  posixFixture('同目录两个文件共用一个 watcher,两个都 unwatch 才关闭', async () => {
    const win = makeSender(1);
    await open(win.event, '/logs/a.log');
    await open(win.event, '/logs/b.log');
    await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/logs/a.log' });
    await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/logs/b.log' });
    expect(watchersOf('/logs')).toHaveLength(1);
    const { close } = watchersOf('/logs')[0]!;

    await invoke(FS_CHANNELS.UNWATCH_FILE, win.event, { path: '/logs/a.log' });
    expect(close).not.toHaveBeenCalled();
    await invoke(FS_CHANNELS.UNWATCH_FILE, win.event, { path: '/logs/b.log' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  posixFixture('关窗 / renderer reload 释放该窗口的全部 file watcher', async () => {
    const win = makeSender(1);
    await open(win.event, '/o1/a.log');
    await open(win.event, '/o2/b.log');
    await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/o1/a.log' });
    await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/o2/b.log' });
    win.reload();
    expect(watchersOf('/o1')[0]!.close).toHaveBeenCalledTimes(1);

    const other = makeSender(2);
    await open(other.event, '/o3/c.log');
    await invoke(FS_CHANNELS.WATCH_FILE, other.event, { path: '/o3/c.log' });
    releaseFsWatchersForWindow(2);
    expect(watchersOf('/o3')[0]!.close).toHaveBeenCalledTimes(1);
  });

  describe('被 watch 的目录自身被删除 / 改名 / 恢复(第 263 轮)', () => {
    // macOS 实测:`rm -rf dir` 只回调一次 change + filename = 目录名(不逐个报目录内文件),`mv dir dir2` 回调 rename + 目录名;
    // Windows 删除被 watch 的目录 → FSWatcher error。此时须以「父目录 + 目录名」报变化,renderer 才能命中目录下的 tab 标记已删除。
    let base: string;
    let dir: string;
    let file: string;
    let stat: MockInstance<(p: fs.PathLike) => Promise<unknown>>;
    beforeEach(() => {
      base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'watch-file-self-')));
      dir = path.join(base, 'sub');
      file = path.join(dir, 'x.txt');
      fs.mkdirSync(dir);
      stat = vi.spyOn(fs.promises, 'stat') as unknown as typeof stat;
    });
    afterEach(() => {
      stat.mockRestore();
      fs.rmSync(base, { recursive: true, force: true });
    });
    // 等对该目录的 stat 全部结算(其后的通知在同一轮微任务里跑完),再等合并广播(setImmediate)。
    const dirStats = () => stat.mock.calls.flatMap((c, i) => (c[0] === dir ? [stat.mock.results[i]!.value] : []));
    const dirChecked = async (trigger: () => void): Promise<void> => {
      await Promise.allSettled(dirStats()); // watch 时记基线的那次
      const before = dirStats().length;
      trigger();
      const calls = dirStats;
      await vi.waitFor(() => expect(calls().length).toBeGreaterThan(before), { timeout: 5_000 });
      await Promise.allSettled(calls());
      await new Promise((r) => setTimeout(r, 0));
      await flushImmediate();
    };
    const parentSends = () =>
      m.sent.filter((s) => s.channel === FS_CHANNELS.DIR_CHANGED && (s.payload as { path: string }).path === base);
    const watchDir = async () => {
      const win = makeSender(1);
      await open(win.event, file);
      expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: file })).ok).toBe(true);
      return watchersOf(dir)[0]!;
    };

    it.each([
      ['rm -rf(change + 目录名)', 'change'],
      ['mv(rename + 目录名)', 'rename'],
    ])('%s 且目录已不存在 → 以 { path: 父目录, files: [目录名] } 广播;目录恢复后的同一回调 → 再广播一次', async (_l, ev) => {
      const w = await watchDir();
      fs.rmSync(dir, { recursive: true });
      await dirChecked(() => w.cb(ev, 'sub'));
      expect(parentSends()).toEqual([{ channel: FS_CHANNELS.DIR_CHANGED, payload: { path: base, files: ['sub'] } }]);

      fs.mkdirSync(dir);
      await dirChecked(() => w.cb('rename', 'sub'));
      expect(parentSends()).toHaveLength(2);
    });

    it('watcher error(Windows 删除被 watch 的目录)且目录已不存在 → 同样广播', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const w = await watchDir();
      fs.rmSync(dir, { recursive: true });
      await dirChecked(() => w.emitter.emit('error', Object.assign(new Error('EPERM'), { code: 'EPERM' })));
      expect(parentSends()).toEqual([{ channel: FS_CHANNELS.DIR_CHANGED, payload: { path: base, files: ['sub'] } }]);
      warn.mockRestore();
    });

    it('目录仍在(目录下恰有同名子项变化)→ 不向父目录广播', async () => {
      const w = await watchDir();
      await dirChecked(() => w.cb('rename', 'sub'));
      expect(parentSends()).toEqual([]);
    });
  });

  posixFixture('数量上限 MAX_FILE_WATCHERS:超出拒绝,已装的不被驱逐;已有目录仍可加引用', async () => {
    const win = makeSender(1);
    for (let i = 0; i < MAX_FILE_WATCHERS; i++) {
      await open(win.event, `/d${i}/f.log`);
      expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: `/d${i}/f.log` })).ok).toBe(true);
    }
    await open(win.event, '/over/f.log');
    expect(await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/over/f.log' })).toMatchObject({ ok: false });
    expect(watchersOf('/over')).toHaveLength(0);
    expect(m.watchers.every((w) => w.close.mock.calls.length === 0)).toBe(true);

    await open(win.event, '/d0/g.log');
    expect((await invoke(FS_CHANNELS.WATCH_FILE, win.event, { path: '/d0/g.log' })).ok).toBe(true);
  });
});
