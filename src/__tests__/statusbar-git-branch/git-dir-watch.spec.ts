// BDD: statusbar-git-branch / explorer-git-decorations —— 只改 git 目录的操作(commit / checkout / stash …)也刷新:
// git:status 成功后 main 按窗口监听仓库 git 目录第一层(VSCode DotGitWatcher),变化合并后推给该窗口;index.lock / watchman
// cookie 忽略;换仓库换监听、非仓库 / 受限模式 / 关窗释放;监听失败静默。工作区是仓库子目录(`.git` 在根外)同样生效。
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({
  app: { getPath: () => '/nonexistent', on: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn(), fromId: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
}));

import { createGitDirWatcher, watchGitDirOnStatus } from '../../../electron/main/ipc/git.ipc';
import {
  GIT_DIR_CHANGE_COALESCE_MS,
  createGitDirWatchRegistry,
  isIgnoredGitDirChange,
  type GitDirWatcherCreator,
} from '../../../electron/main/services/git-dir-watch.service';
import { queryGitStatus, type GitRepoSnapshot } from '../../../electron/main/services/git-status.service';
import { GIT_STATUS_FAILED, GIT_STATUS_STALE } from '../../../electron/shared/git-status';

function fakeCreator() {
  const watchers: { dir: string; onChange: (f: string | undefined) => void; onError: () => void; closed: boolean }[] = [];
  const create: GitDirWatcherCreator = (dir, onChange, onError) => {
    const w = { dir, onChange, onError, closed: false };
    watchers.push(w);
    return { close: () => void (w.closed = true) };
  };
  return { watchers, create };
}

describe('git 目录监听登记(按窗口)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('变化合并成一次推送;index.lock / watchman cookie 不推', () => {
    const f = fakeCreator();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({ create: f.create, notify });
    reg.ensure(1, '/r/.git');
    expect(f.watchers.map((w) => w.dir)).toEqual(['/r/.git', path.join('/r/.git', 'info')]);
    const w = f.watchers[0]!;
    w.onChange('index.lock');
    w.onChange('.watchman-cookie-host-1-2');
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS * 2);
    expect(notify).not.toHaveBeenCalled();
    w.onChange('index');
    w.onChange('HEAD');
    w.onChange(undefined);
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(1);
    w.onChange('ORIG_HEAD');
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('过滤规则', () => {
    expect(isIgnoredGitDirChange('index.lock')).toBe(true);
    expect(isIgnoredGitDirChange('.watchman-cookie-x')).toBe(true);
    expect(isIgnoredGitDirChange('index')).toBe(false);
    expect(isIgnoredGitDirChange('HEAD.lock')).toBe(false);
    expect(isIgnoredGitDirChange(undefined)).toBe(false);
  });

  it('同一 git 目录不重复监听;换仓库换掉旧的(旧的迟到变化不推);release 关闭并取消待推', () => {
    const f = fakeCreator();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({ create: f.create, notify });
    reg.ensure(1, '/a/.git');
    reg.ensure(1, '/a/.git');
    expect(f.watchers).toHaveLength(2); // git 目录 + info/
    reg.ensure(1, '/b/.git');
    expect(f.watchers).toHaveLength(4);
    expect(f.watchers[0]!.closed && f.watchers[1]!.closed).toBe(true);
    f.watchers[0]!.onChange('HEAD');
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify).not.toHaveBeenCalled();
    f.watchers[2]!.onChange('HEAD');
    reg.release(1);
    expect(f.watchers[2]!.closed && f.watchers[3]!.closed).toBe(true);
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify).not.toHaveBeenCalled();
  });

  it('各窗口独立;建立失败静默;失效后释放,下次 ensure 重建', () => {
    const f = fakeCreator();
    const notify = vi.fn();
    let fail = true;
    const reg = createGitDirWatchRegistry({
      create: (dir, onChange, onError) => {
        if (fail) throw new Error('ENOENT');
        return f.create(dir, onChange, onError);
      },
      notify,
    });
    expect(() => reg.ensure(1, '/a/.git')).not.toThrow();
    fail = false;
    reg.ensure(1, '/a/.git');
    reg.ensure(2, '/a/.git');
    expect(f.watchers).toHaveLength(4);
    f.watchers[0]!.onError();
    expect(f.watchers[0]!.closed && f.watchers[1]!.closed).toBe(true);
    f.watchers[2]!.onChange('HEAD');
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify.mock.calls).toEqual([[2]]);
    reg.ensure(1, '/a/.git');
    expect(f.watchers).toHaveLength(6);
  });

  // 第 320 轮 B 组:工作区是仓库子目录时,改仓库根(工作区外)的 .gitignore 此前不刷新装饰
  it('另看 info/exclude 与仓库顶层到工作区根之间各级目录的 .gitignore(只认这两个文件名);附加目录建立失败只少这一处', () => {
    const f = fakeCreator();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({
      create: (dir, onChange, onError) => {
        if (dir === '/r/missing') throw new Error('ENOENT');
        return f.create(dir, onChange, onError);
      },
      notify,
    });
    reg.ensure(1, '/r/.git', ['/r', '/r/missing', '/r/a']);
    expect(f.watchers.map((w) => w.dir)).toEqual(['/r/.git', path.join('/r/.git', 'info'), '/r', '/r/a']);
    const [, info, top, mid] = f.watchers;
    const fires = (w: (typeof f.watchers)[number], name: string | undefined): boolean => {
      notify.mockClear();
      w.onChange(name);
      vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
      return notify.mock.calls.length > 0;
    };
    expect(fires(top!, 'build.log')).toBe(false);
    expect(fires(info!, 'attributes')).toBe(false);
    expect(fires(top!, '.gitignore')).toBe(true);
    expect(fires(mid!, '.gitignore')).toBe(true);
    expect(fires(mid!, undefined)).toBe(true);
    expect(fires(info!, 'exclude')).toBe(true);
    // 同 git 目录同一组目录 → 不动;目录组变了 → 换掉
    reg.ensure(1, '/r/.git', ['/r', '/r/missing', '/r/a']);
    expect(f.watchers).toHaveLength(4);
    reg.ensure(1, '/r/.git', ['/r']);
    expect(f.watchers.slice(0, 4).every((w) => w.closed)).toBe(true);
    expect(f.watchers.slice(4).map((w) => w.dir)).toEqual(['/r/.git', path.join('/r/.git', 'info'), '/r']);
  });
});

describe('链接的 worktree:info/exclude 在公共 git 目录', () => {
  // 此前看的是 worktree 自己 git 目录下的 info/(不存在,建立失败被吞),改公共目录的 info/exclude 后装饰不刷新
  it('看公共 git 目录下的 info/;快照带的公共目录随 git:status 传给监听', async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const f = fakeCreator();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({ create: f.create, notify });
    reg.ensure(1, '/m/.git/worktrees/wt', [], '/m/.git');
    expect(f.watchers.map((w) => w.dir)).toEqual(['/m/.git/worktrees/wt', path.join('/m/.git', 'info')]);
    f.watchers[1]!.onChange('exclude');
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS);
    expect(notify.mock.calls).toEqual([[1]]);
    const ensure = vi.fn();
    const snap: GitRepoSnapshot = { root: '/wt', entries: [], head: null, gitDir: '/m/.git/worktrees/wt', commonDir: '/m/.git' };
    const out = await watchGitDirOnStatus(async () => snap, { ensure, release: vi.fn() }, () => true, () => '/wt')({ id: 7 }, '/wt');
    expect(out).toEqual({ root: '/wt', entries: [], head: null });
    expect(ensure).toHaveBeenCalledWith(7, '/m/.git/worktrees/wt', undefined, '/m/.git');
  });
});

describe('git:status 结果 → 监听', () => {
  const snap: GitRepoSnapshot = { root: '/w/sub', entries: [], head: null, gitDir: '/w/.git', ignoreFileDirs: ['/w'] };

  it('快照 → 挂监听,发给 renderer 的快照不带 gitDir;null → 释放;STALE 不动;窗口已关不挂', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    let result: GitRepoSnapshot | null | typeof GIT_STATUS_STALE = snap;
    let alive = true;
    const handle = watchGitDirOnStatus(async () => result, reg, () => alive, () => '/w/sub');
    const out = await handle({ id: 7 }, '/w/sub');
    expect(out).toEqual({ root: '/w/sub', entries: [], head: null });
    expect(out !== null && ('gitDir' in out || 'ignoreFileDirs' in out)).toBe(false);
    expect(reg.ensure).toHaveBeenCalledWith(7, '/w/.git', ['/w'], undefined);
    result = GIT_STATUS_STALE;
    expect(await handle({ id: 7 }, '/w/sub')).toEqual(GIT_STATUS_STALE);
    expect(reg.release).not.toHaveBeenCalled();
    result = null;
    expect(await handle({ id: 7 }, '/w/sub')).toBeNull();
    expect(reg.release).toHaveBeenCalledWith(7);
    result = snap;
    alive = false;
    reg.ensure.mockClear();
    await handle({ id: 7 }, '/w/sub');
    expect(reg.ensure).not.toHaveBeenCalled();
  });

  // 第 171 轮 B 组:本轮失败(仍是仓库)不再与 null 同值 —— 不释放监听(恢复后 .git 变化照常推送刷新),renderer 只收到 failed
  it('本轮失败(仍是仓库)→ 挂 / 保留监听,发给 renderer 的是 GIT_STATUS_FAILED(不带 gitDir)', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    const handle = watchGitDirOnStatus(async () => ({ failed: true as const, gitDir: '/w/.git', ignoreFileDirs: ['/w'] }), reg, () => true, () => '/w/sub');
    expect(await handle({ id: 7 }, '/w/sub')).toEqual(GIT_STATUS_FAILED);
    expect(reg.ensure).toHaveBeenCalledWith(7, '/w/.git', ['/w'], undefined);
    expect(reg.release).not.toHaveBeenCalled();
  });

  // 第 320 轮 B 组:status 超时但 HEAD 单独读到 → 随 failed 带给 renderer(分支项照常),仍不带 gitDir
  it('本轮失败但单独读到 HEAD → 发给 renderer 的是 { failed, head }', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    const head = { name: 'slow', detached: false };
    const handle = watchGitDirOnStatus(async () => ({ failed: true as const, gitDir: '/w/.git', head }), reg, () => true, () => '/w/sub');
    expect(await handle({ id: 7 }, '/w/sub')).toStrictEqual({ failed: true, head });
  });

  /** 可手动放行的查询:按调用顺序排队。 */
  function deferredHandle() {
    const pending: { root: string; resolve: (r: GitRepoSnapshot | null) => void }[] = [];
    const handle = (_win: { readonly id: number }, root: string) =>
      new Promise<GitRepoSnapshot | null>((resolve) => pending.push({ root, resolve }));
    return { pending, handle };
  }

  it('旧根查询在途期间换根(A → B/sub):旧根迟到的成功 / 失败都不动监听,结果照常返回', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    let root = '/a';
    const d = deferredHandle();
    const handle = watchGitDirOnStatus(d.handle, reg, () => true, () => root);
    const slowOk = handle({ id: 7 }, '/a');
    const slowFail = handle({ id: 8 }, '/a');
    root = '/w/sub';
    const fresh = handle({ id: 7 }, '/w/sub');
    d.pending[2]!.resolve(snap);
    await fresh;
    expect(reg.ensure.mock.calls).toEqual([[7, '/w/.git', ['/w'], undefined]]);
    d.pending[0]!.resolve({ root: '/a', entries: [], head: null, gitDir: '/a/.git' });
    d.pending[1]!.resolve(null);
    expect(await slowOk).toEqual({ root: '/a', entries: [], head: null });
    expect(await slowFail).toBeNull();
    expect(reg.ensure.mock.calls).toEqual([[7, '/w/.git', ['/w'], undefined]]);
    expect(reg.release).not.toHaveBeenCalled();
  });

  it('同根先后两次查询(A → B → A 重建数据源):先发的迟到结果不动监听,只认最近一次', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    const d = deferredHandle();
    const handle = watchGitDirOnStatus(d.handle, reg, () => true, () => '/w/sub');
    const older = handle({ id: 7 }, '/w/sub');
    const newer = handle({ id: 7 }, '/w/sub');
    d.pending[1]!.resolve(snap);
    await newer;
    d.pending[0]!.resolve(null);
    expect(await older).toBeNull();
    expect(reg.ensure.mock.calls).toEqual([[7, '/w/.git', ['/w'], undefined]]);
    expect(reg.release).not.toHaveBeenCalled();
    // 之后的查询照常生效
    const next = handle({ id: 7 }, '/w/sub');
    d.pending[2]!.resolve(null);
    await next;
    expect(reg.release).toHaveBeenCalledWith(7);
  });

  it('查询抛错 / 结束时根已变 / 窗口已关:「最近一次查询」记录照样清掉,不随窗口累积', async () => {
    const reg = { ensure: vi.fn(), release: vi.fn() };
    const latest = new Map<number, object>();
    let root = '/w/sub';
    let alive = true;
    const failing = watchGitDirOnStatus(
      async () => {
        throw new Error('boom');
      },
      reg,
      () => alive,
      () => root,
      latest,
    );
    await expect(failing({ id: 7 }, '/w/sub')).rejects.toThrow('boom');
    expect(latest.size).toBe(0);

    const d = deferredHandle();
    const handle = watchGitDirOnStatus(d.handle, reg, () => alive, () => root, latest);
    const moved = handle({ id: 8 }, '/w/sub');
    expect([...latest.keys()]).toEqual([8]); // 在途期间记着
    root = '/other';
    d.pending[0]!.resolve(snap);
    await moved;
    expect(latest.size).toBe(0);
    root = '/w/sub';
    const closed = handle({ id: 9 }, '/w/sub');
    alive = false;
    d.pending[1]!.resolve(snap);
    await closed;
    expect(latest.size).toBe(0);
    expect(reg.ensure).not.toHaveBeenCalled();
  });
});

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasGit())('真实仓库:工作区是子目录,commit / checkout 只改 .git 也推送', () => {
  let base: string;
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@e', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repo,
      stdio: 'ignore',
    });
  beforeEach(() => {
    base = mkdtempSync(path.join(tmpdir(), 'git-dir-watch-'));
    repo = path.join(base, 'a-repo');
    mkdirSync(path.join(repo, 'sub'), { recursive: true });
    git('init', '-q');
    writeFileSync(path.join(repo, 'sub/s.txt'), '1\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const waitNotify = (notify: ReturnType<typeof vi.fn>, n: number) =>
    vi.waitFor(() => expect(notify.mock.calls.length).toBeGreaterThanOrEqual(n), { timeout: 5000, interval: 20 });

  it('status 给出根外的 git 目录;commit -am 与 checkout -b 各触发推送', async () => {
    const snap = await queryGitStatus(path.join(repo, 'sub'));
    expect(snap).not.toBeNull();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({ create: createGitDirWatcher, notify });
    try {
      reg.ensure(1, snap!.gitDir!);
      writeFileSync(path.join(repo, 'sub/s.txt'), '2\n');
      // 等 watcher 建立后的抖动平息,再以计数增量判定
      await new Promise((r) => setTimeout(r, GIT_DIR_CHANGE_COALESCE_MS * 3));
      const before = notify.mock.calls.length;
      git('commit', '-q', '-am', 'x');
      await waitNotify(notify, before + 1);
      await new Promise((r) => setTimeout(r, GIT_DIR_CHANGE_COALESCE_MS * 3));
      const afterCommit = notify.mock.calls.length;
      git('checkout', '-q', '-b', 'feature');
      await waitNotify(notify, afterCommit + 1);
      expect(notify.mock.calls.every((c) => c[0] === 1)).toBe(true);
    } finally {
      reg.release(1);
    }
  });

  it('改仓库根(工作区外)的 .gitignore 触发推送', async () => {
    const snap = await queryGitStatus(path.join(repo, 'sub'));
    expect(snap).not.toBeNull();
    const notify = vi.fn();
    const reg = createGitDirWatchRegistry({ create: createGitDirWatcher, notify });
    try {
      reg.ensure(1, snap!.gitDir!, snap!.ignoreFileDirs);
      await new Promise((r) => setTimeout(r, GIT_DIR_CHANGE_COALESCE_MS * 3));
      const before = notify.mock.calls.length;
      writeFileSync(path.join(repo, '.gitignore'), '*.log\n');
      await waitNotify(notify, before + 1);
    } finally {
      reg.release(1);
    }
  });
});
