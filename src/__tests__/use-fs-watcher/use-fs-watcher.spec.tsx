// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import {
  _resetLmApiForTest,
  captureLmApi,
} from '../../lib/co-api';
import { useFsWatcher } from '../../panels/Explorer/hooks/useFsWatcher';
import { onWatchRestored } from '../../lib/fs-watch-restored';
import { flushMicrotasks } from '../_helpers/async';

interface FakeFs {
  watchDir: ReturnType<typeof vi.fn>;
  unwatchDir: ReturnType<typeof vi.fn>;
  onDirChanged: (
    cb: (path: string, files?: readonly string[], changeOnly?: boolean) => void,
  ) => () => void;
  onWatchLost?: (cb: (path: string) => void) => () => void;
}

function installFs(fs: FakeFs): void {
  Object.defineProperty(window, 'api', {
    value: { fs: { onWatchLost: () => () => {}, ...fs } },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

beforeEach(() => {
  _resetLmApiForTest();
  vi.useFakeTimers();
});

afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useFsWatcher', () => {
  it('首次挂载 → 对所有 expandedPaths 调 watchDir', () => {
    const watchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({
      watchDir,
      unwatchDir: vi.fn(),
      onDirChanged: () => () => {},
    });

    renderHook(() =>
      useFsWatcher(new Set(['/a', '/b']), vi.fn()),
    );
    const calls = watchDir.mock.calls.map((c) => c[0]).sort();
    expect(calls).toEqual(['/a', '/b']);
  });

  it('expandedPaths 增加 → watchDir 增量 path', () => {
    const watchDir = vi.fn().mockResolvedValue({ ok: true });
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({ watchDir, unwatchDir, onDirChanged: () => () => {} });

    const { rerender } = renderHook(
      ({ paths }: { paths: Set<string> }) => useFsWatcher(paths, vi.fn()),
      { initialProps: { paths: new Set(['/a']) } },
    );
    expect(watchDir.mock.calls.map((c) => c[0])).toEqual(['/a']);

    rerender({ paths: new Set(['/a', '/b']) });
    // 仅 /b 是新增的
    expect(watchDir.mock.calls.map((c) => c[0])).toEqual(['/a', '/b']);
    expect(unwatchDir).not.toHaveBeenCalled();
  });

  it('expandedPaths 减少 → unwatchDir 移除的 path', async () => {
    const watchDir = vi.fn().mockResolvedValue({ ok: true });
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({ watchDir, unwatchDir, onDirChanged: () => () => {} });

    const { rerender } = renderHook(
      ({ paths }: { paths: Set<string> }) => useFsWatcher(paths, vi.fn()),
      { initialProps: { paths: new Set(['/a', '/b']) } },
    );
    await Promise.resolve(); // watch 已有结果(建成)→ 折叠即 unwatch
    await Promise.resolve();
    rerender({ paths: new Set(['/a']) });
    expect(unwatchDir.mock.calls.map((c) => c[0])).toEqual(['/b']);
  });

  it('fs:dir-changed → debounce 100ms 后调 onChange', () => {
    let dirCb: ((p: string) => void) | null = null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });

    const onChange = vi.fn();
    renderHook(() => useFsWatcher(new Set(), onChange));

    dirCb!('/a');
    dirCb!('/a');
    dirCb!('/a');
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('/a');
  });

  // 性能:仅内容变化(main 合并器判定本 tick 该目录所有回调都是 'change')→ 目录列表不变,不刷新。
  it('changeOnly 事件不触发 onChange;同目录随后的结构变化事件照常刷新', () => {
    let dirCb: ((p: string, files?: readonly string[], changeOnly?: boolean) => void) | null =
      null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });

    const onChange = vi.fn();
    renderHook(() => useFsWatcher(new Set(), onChange));

    dirCb!('/a', ['log.txt'], true);
    vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled();

    dirCb!('/a', ['new.txt'], false);
    vi.advanceTimersByTime(100);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('/a');
  });

  // 外部替换已展开目录(`rm -rf src/lib && mkdir src/lib`、`mv lib2 src/lib`、git checkout):事件落在父目录、带被替换目录的名字,
  // 父目录列表不变;macOS 对被替换目录自身的事件还会被合并成 changeOnly。事件点名的子项若是已加载子项的目录 → 重读该目录,
  // 不论 changeOnly;点名的是文件 / 未加载的目录 → 不额外刷新(文件的 changeOnly 仍丢弃)。
  it('事件点名已加载的子目录 → 该子目录也刷新(changeOnly 亦然);点名文件 / 未加载目录不刷新', () => {
    let dirCb: ((p: string, files?: readonly string[], changeOnly?: boolean) => void) | null =
      null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });

    const loaded = new Set(['/ws/src', '/ws/src/lib']);
    const onChange = vi.fn();
    renderHook(() =>
      useFsWatcher(new Set(), onChange, '/ws', undefined, (p) => loaded.has(p)),
    );

    // 仅内容变化:点名的是文件 / 未加载的目录 → 不刷新
    dirCb!('/ws/src/lib', ['a.ts'], true);
    dirCb!('/ws/src', ['other'], true);
    vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled();

    // 仅内容变化:点名已加载的子目录 → 只刷新该子目录(父目录列表不变,不刷)
    dirCb!('/ws/src', ['lib'], true);
    vi.advanceTimersByTime(200);
    expect(onChange.mock.calls).toEqual([['/ws/src/lib']]);

    // 结构变化:父目录照常刷新,点名的已加载子目录一并刷新
    onChange.mockClear();
    dirCb!('/ws/src', ['lib', 'b.ts'], false);
    vi.advanceTimersByTime(200);
    expect(onChange.mock.calls.map((c) => c[0]).sort()).toEqual(['/ws/src', '/ws/src/lib']);

    // 文件名未知(目录级)→ 只刷新该目录本身
    onChange.mockClear();
    dirCb!('/ws/src');
    vi.advanceTimersByTime(200);
    expect(onChange.mock.calls).toEqual([['/ws/src']]);
  });

  it('不传 isLoadedDir → 行为不变(changeOnly 丢弃,不按子项名刷新)', () => {
    let dirCb: ((p: string, files?: readonly string[], changeOnly?: boolean) => void) | null =
      null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });
    const onChange = vi.fn();
    renderHook(() => useFsWatcher(new Set(), onChange, '/ws'));
    dirCb!('/ws/src', ['lib'], true);
    vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled();
  });

  // 持续事件(每 50ms 一次结构变化)下纯 trailing debounce 永不触发;maxWait 保证至多每 1s 刷新一次。
  it('持续 dir-changed → 至多每 1000ms 刷新一次(不再永不触发)', () => {
    let dirCb: ((p: string) => void) | null = null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });

    const onChange = vi.fn();
    renderHook(() => useFsWatcher(new Set(), onChange));

    for (let i = 0; i < 50; i++) {
      dirCb!('/a');
      vi.advanceTimersByTime(50);
    }
    // 2500ms 持续事件 → 1000ms / 2000ms 各一次
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  // 性能:dir-changed 是全窗口广播,别的窗口工作区的目录变化也会送达;传入 root 后
  // root 外路径在进入 debouncer 前丢弃,不再触发本 Explorer 无效 invalidation→listDir。
  it('传入 root → 只对 root 自身及其内部路径回调 onChange,root 外事件丢弃', () => {
    let dirCb: ((p: string) => void) | null = null;
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: (cb) => {
        dirCb = cb;
        return () => {};
      },
    });

    const onChange = vi.fn();
    renderHook(() => useFsWatcher(new Set(), onChange, '/ws'));

    dirCb!('/ws');
    dirCb!('/ws/src');
    dirCb!('/other/src');
    dirCb!('/wsx'); // 前缀相同但不在 root 内(路径边界)
    vi.advanceTimersByTime(100);
    expect(onChange.mock.calls.map((c) => c[0]).sort()).toEqual(['/ws', '/ws/src']);
  });

  it('卸载 → 当前 expandedPaths 全 unwatchDir + onDirChanged unsub', async () => {
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    const unsubFn = vi.fn();
    installFs({
      watchDir: vi.fn().mockResolvedValue({ ok: true }),
      unwatchDir,
      onDirChanged: () => unsubFn,
    });

    const { unmount } = renderHook(() =>
      useFsWatcher(new Set(['/a', '/b']), vi.fn()),
    );
    await Promise.resolve();
    await Promise.resolve();
    unmount();

    const unwatched = unwatchDir.mock.calls.map((c) => c[0]).sort();
    expect(unwatched).toEqual(['/a', '/b']);
    expect(unsubFn).toHaveBeenCalledTimes(1);
  });
});

// race(R14):watchDir 异步失败(ok:false / reject)的目录不得被记为「已安装 watch」,否则
// expandedPaths 不变时永不重试;下次 expandedPaths 变化时应重新尝试该 path。
describe('useFsWatcher · R14 失败不记账可重试', () => {
  it('watchDir 失败 → 不记 installed,下次 expandedPaths 变化重试该 path', async () => {
    const watchDir = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: 'EACCES' }) // /a 首次失败
      .mockResolvedValue({ ok: true });
    installFs({
      watchDir,
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: () => () => {},
    });

    const { rerender } = renderHook(
      ({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()),
      { initialProps: { paths: new Set(['/a']) } },
    );
    // flush:/a 的 watchDir 失败 → 异步撤销记账(installed.delete)
    await Promise.resolve();
    await Promise.resolve();

    // 展开新增 /b → effect 重跑;/a 不在 installed(失败已撤销)→ 重试 watchDir('/a')
    rerender({ paths: new Set(['/a', '/b']) });
    await Promise.resolve();
    await Promise.resolve();

    const aCalls = watchDir.mock.calls.filter((c) => c[0] === '/a').length;
    expect(aCalls).toBe(2); // 首次失败 + 重试
  });

  // race(R37):collapse→re-expand 同一 path 时,第一次迟到的失败回调不得删掉第二次已成功安装的
  // 记账(否则 watcher 泄漏:后续 collapse 不 unwatch / 重复 watch 增 refCount)。代际校验拦住。
  it('R37 collapse→re-expand 后第一次迟到失败不删第二次成功记账', async () => {
    let rejectFirst: (e: unknown) => void = () => {};
    let aCall = 0;
    const watchDir = vi.fn((p: string) => {
      if (p === '/a') {
        aCall += 1;
        if (aCall === 1) {
          return new Promise((_res, rej) => {
            rejectFirst = rej;
          }); // 第一次:在途,稍后迟到 reject
        }
        return Promise.resolve({ ok: true }); // 第二次:成功
      }
      return Promise.resolve({ ok: true });
    });
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({ watchDir, unwatchDir, onDirChanged: () => () => {} });

    const { rerender } = renderHook(
      ({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()),
      { initialProps: { paths: new Set(['/a']) } },
    );
    rerender({ paths: new Set<string>() }); // collapse /a(unwatch + bump 代际)
    rerender({ paths: new Set(['/a']) }); // re-expand /a → 第二次 watchDir 成功
    await Promise.resolve();
    await Promise.resolve();

    // 第一次迟到 reject(过期代际)→ 不得删 installed['/a']。
    rejectFirst(new Error('stale ENOENT'));
    await Promise.resolve();
    await Promise.resolve();

    // 验证 installed 仍含 /a:再 collapse 应 unwatchDir('/a')(若被误删则 removed 不含 /a → 不 unwatch)。
    unwatchDir.mockClear();
    rerender({ paths: new Set<string>() });
    expect(unwatchDir.mock.calls.map((c) => c[0])).toContain('/a');
  });

  // watch 在途时卸载 / 折叠:不立即 unwatch,等那次 watch 有结果 —— 成功只发一次、失败不发(边界审计第 120 轮)。main 的引用计数
  // 按窗口记,同窗别处(根同步 / 外部同步)共享:此前立即发一次、成功后再补发一次,IPC 保序下是 watch(+1)→ unwatch(−1)→
  // 补发(再 −1),多减的那次关掉了别处订阅的 watcher;watch 失败时立即发的那次同理。
  const gated = () => {
    const settle: Array<(v: { ok: boolean }) => void> = [];
    const watchDir = vi.fn((_p: string) => new Promise<{ ok: boolean }>((r) => settle.push(r)));
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({ watchDir, unwatchDir, onDirChanged: () => () => {} });
    const flush = async (): Promise<void> => {
      await Promise.resolve();
      await Promise.resolve();
    };
    return { settle, watchDir, unwatchDir, flush, count: () => unwatchDir.mock.calls.filter((c) => c[0] === '/a').length };
  };

  it('unwatch 带回那次 watch 应答里的代际(main 据此丢弃针对已被驱逐实例的迟到 unwatch;第 123 轮)', async () => {
    let epoch = 7;
    const watchDir = vi.fn(async () => ({ ok: true, data: { epoch: epoch++ } }));
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({ watchDir, unwatchDir, onDirChanged: () => () => {} });
    const { rerender } = renderHook(({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()), {
      initialProps: { paths: new Set(['/a']) as ReadonlySet<string> },
    });
    await Promise.resolve();
    await Promise.resolve();
    rerender({ paths: new Set<string>() }); // 已建成 → 带代际 7
    rerender({ paths: new Set(['/a']) }); // 在途(代际 8)
    rerender({ paths: new Set<string>() }); // 在途时折叠 → 应答后带 8
    await Promise.resolve();
    await Promise.resolve();
    expect(unwatchDir.mock.calls).toEqual([
      ['/a', 7],
      ['/a', 8],
    ]);
  });

  it('watchDir 在途时卸载 → 等结果:成功只 unwatch 一次', async () => {
    const g = gated();
    const { unmount } = renderHook(() => useFsWatcher(new Set(['/a']), vi.fn()));
    unmount();
    expect(g.count()).toBe(0);
    g.settle[0]!({ ok: true });
    await g.flush();
    expect(g.count()).toBe(1);
  });

  it('watchDir 在途时折叠 → 成功只 unwatch 一次;失败不 unwatch(不减掉同窗别处的引用)', async () => {
    for (const ok of [true, false]) {
      const g = gated();
      const { rerender, unmount } = renderHook(({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()), {
        initialProps: { paths: new Set(['/a']) as ReadonlySet<string> },
      });
      rerender({ paths: new Set<string>() });
      expect(g.count()).toBe(0);
      g.settle[0]!({ ok });
      await g.flush();
      expect(g.count()).toBe(ok ? 1 : 0);
      unmount();
      expect(g.count()).toBe(ok ? 1 : 0);
    }
  });

  it('在途时折叠再展开(两次 watch 在途):无论哪次先有结果、成败如何,main 上的净引用与账本一致', async () => {
    // [第一次结果, 第二次结果, 先结算哪次] → 期望净引用(watch 成功数 − unwatch 数)= 第二次成功 ? 1 : 0
    for (const [first, second, order] of [
      [true, true, [0, 1]],
      [true, true, [1, 0]],
      [false, true, [1, 0]],
      [true, false, [1, 0]],
      [true, false, [0, 1]],
    ] as const) {
      const g = gated();
      const { rerender, unmount } = renderHook(({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()), {
        initialProps: { paths: new Set(['/a']) as ReadonlySet<string> },
      });
      rerender({ paths: new Set<string>() });
      rerender({ paths: new Set(['/a']) });
      expect(g.watchDir).toHaveBeenCalledTimes(2);
      const results = [first, second];
      for (const i of order) {
        g.settle[i]!({ ok: results[i]! });
        await g.flush();
      }
      const granted = results.filter(Boolean).length;
      expect(granted - g.count()).toBe(second ? 1 : 0);
      // 卸载后全部归还
      unmount();
      await g.flush();
      expect(granted - g.count()).toBe(0);
    }
  });

  it('watchDir 成功 → 记 installed,expandedPaths 不变不重复 watch', async () => {
    const watchDir = vi.fn().mockResolvedValue({ ok: true });
    installFs({
      watchDir,
      unwatchDir: vi.fn().mockResolvedValue({ ok: true }),
      onDirChanged: () => () => {},
    });

    const { rerender } = renderHook(
      ({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, vi.fn()),
      { initialProps: { paths: new Set(['/a']) } },
    );
    await Promise.resolve();
    await Promise.resolve();
    // 同 expandedPaths 引用变但内容相同 → /a 已 installed → 不重复 watch
    rerender({ paths: new Set(['/a']) });
    await Promise.resolve();

    expect(watchDir.mock.calls.filter((c) => c[0] === '/a').length).toBe(1);
  });
});

// main 因 FSWatcher error 驱逐失效 watcher 后推 fs:watch-lost:renderer 移出账本、刷新该目录,
// 退避延迟后若仍展开则重装;卷持续断开(反复失效)时延迟指数增长,不形成高频重试。
describe('useFsWatcher · watch-lost 退避重装', () => {
  function setup(initial: Set<string>) {
    let lostCb: ((p: string) => void) | null = null;
    const watchDir = vi.fn().mockResolvedValue({ ok: true });
    const unwatchDir = vi.fn().mockResolvedValue({ ok: true });
    const lostUnsub = vi.fn();
    installFs({
      watchDir,
      unwatchDir,
      onDirChanged: () => () => {},
      onWatchLost: (cb) => {
        lostCb = cb;
        return lostUnsub;
      },
    });
    const onChange = vi.fn();
    const hook = renderHook(
      ({ paths }: { paths: ReadonlySet<string> }) => useFsWatcher(paths, onChange),
      { initialProps: { paths: initial } },
    );
    const lost = (p: string): void => lostCb!(p);
    const aCalls = (): number => watchDir.mock.calls.filter((c) => c[0] === '/a').length;
    return { hook, lost, watchDir, unwatchDir, onChange, aCalls, lostUnsub };
  }

  it('watch 在途时失效、退避期间被普通 diff 抢先重装:两次都成功 → 失效前那次释放,净引用 1(边界审计第 121 轮)', async () => {
    const { hook, lost, watchDir, unwatchDir, aCalls } = setup(new Set<string>());
    const settle: Array<(v: { ok: boolean }) => void> = [];
    watchDir.mockImplementation((p: string) => (p === '/a' ? new Promise((r) => settle.push(r)) : Promise.resolve({ ok: true })));
    hook.rerender({ paths: new Set(['/a']) });
    lost('/a');
    hook.rerender({ paths: new Set(['/a', '/b']) }); // 普通 diff 重装 /a
    expect(aCalls()).toBe(2);
    settle[0]!({ ok: true });
    settle[1]!({ ok: true });
    await flushMicrotasks(4);
    const unwatched = (): number => unwatchDir.mock.calls.filter((c) => c[0] === '/a').length;
    expect(unwatched()).toBe(1);
    hook.rerender({ paths: new Set(['/b']) });
    expect(unwatched()).toBe(2);
  });

  it('失效 → 立即刷新该目录;延迟后仍展开 → 重新 watchDir', async () => {
    const { lost, onChange, aCalls } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    expect(aCalls()).toBe(1);

    lost('/a');
    expect(onChange).toHaveBeenCalledWith('/a');
    vi.advanceTimersByTime(1000);
    expect(aCalls()).toBe(1); // 不立即重试
    vi.advanceTimersByTime(5000);
    expect(aCalls()).toBe(2);
  });

  it('延迟期间已折叠 → 不重装;非已安装 path 的 lost 忽略', async () => {
    const { hook, lost, onChange, aCalls, watchDir } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    lost('/zzz');
    expect(onChange).not.toHaveBeenCalled();
    lost('/a');
    hook.rerender({ paths: new Set<string>() });
    vi.advanceTimersByTime(120_000);
    expect(aCalls()).toBe(1);
    expect(watchDir.mock.calls.some((c) => c[0] === '/zzz')).toBe(false);
  });

  it('反复失效 → 重试延迟指数退避且有上限', async () => {
    const { lost, aCalls } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    const delays: number[] = [];
    for (let i = 0; i < 8; i++) {
      lost('/a');
      const before = aCalls();
      let waited = 0;
      while (aCalls() === before && waited < 600_000) {
        vi.advanceTimersByTime(500);
        waited += 500;
      }
      await flushMicrotasks(2);
      delays.push(waited);
    }
    for (let i = 1; i < delays.length; i++) expect(delays[i]!).toBeGreaterThanOrEqual(delays[i - 1]!);
    expect(delays.at(-1)!).toBeGreaterThan(delays[0]! * 4);
    expect(delays.at(-1)!).toBeLessThanOrEqual(60_000);
  });

  it('重装时卷仍不可用(ok:false / reject)→ 继续按退避重试直到成功', async () => {
    const { lost, aCalls, watchDir } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    watchDir
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValue({ ok: true });
    lost('/a');
    vi.advanceTimersByTime(2000); // 首次重装(失败 ok:false)
    await flushMicrotasks(2);
    expect(aCalls()).toBe(2);
    vi.advanceTimersByTime(3999);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(2); // 退避翻倍到 4s
    vi.advanceTimersByTime(1);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(3); // 第二次重装(reject)
    vi.advanceTimersByTime(8000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(4); // 第三次重装成功
    vi.advanceTimersByTime(600_000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(4); // 成功后不再重试
  });

  it('重试中折叠 → 停止重试', async () => {
    const { hook, lost, aCalls, watchDir } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    watchDir.mockResolvedValue({ ok: false });
    lost('/a');
    vi.advanceTimersByTime(2000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(2);
    hook.rerender({ paths: new Set<string>() });
    vi.advanceTimersByTime(600_000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(2);
  });

  it('重装成功 → 再刷新一次该目录并本地分发「重新可观察」(补断线期间的变化)', async () => {
    const restored: string[] = [];
    const off = onWatchRestored((p) => restored.push(p));
    try {
      const { lost, onChange } = setup(new Set(['/a']));
      await flushMicrotasks(2);
      lost('/a');
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(restored).toEqual([]);
      vi.advanceTimersByTime(2000);
      await flushMicrotasks(2);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(restored).toEqual(['/a']);
    } finally {
      off();
    }
  });

  it('退避期间展开别的目录 → 普通 diff 抢先重装失效 path,成功时同样恢复刷新并分发「重新可观察」', async () => {
    const restored: string[] = [];
    const off = onWatchRestored((p) => restored.push(p));
    try {
      const { hook, lost, onChange, aCalls } = setup(new Set(['/a']));
      await flushMicrotasks(2);
      lost('/a');
      expect(onChange).toHaveBeenCalledTimes(1);
      hook.rerender({ paths: new Set(['/a', '/b']) }); // diff 把 /a 列为 added → 普通 installWatch
      await flushMicrotasks(2);
      expect(aCalls()).toBe(2);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith('/a');
      expect(restored).toEqual(['/a']);
      vi.advanceTimersByTime(600_000); // 原定时器发现已重装 → 退出,不重复分发
      await flushMicrotasks(2);
      expect(aCalls()).toBe(2);
      expect(restored).toEqual(['/a']);
    } finally {
      off();
    }
  });

  it('失效后折叠再展开同一 path → 重新安装成功时恢复刷新并分发「重新可观察」(仅一次)', async () => {
    const restored: string[] = [];
    const off = onWatchRestored((p) => restored.push(p));
    try {
      const { hook, lost, onChange } = setup(new Set(['/a']));
      await flushMicrotasks(2);
      lost('/a');
      hook.rerender({ paths: new Set<string>() });
      hook.rerender({ paths: new Set(['/a']) });
      await flushMicrotasks(2);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(restored).toEqual(['/a']);
      hook.rerender({ paths: new Set<string>() });
      hook.rerender({ paths: new Set(['/a']) });
      await flushMicrotasks(2);
      expect(restored).toEqual(['/a']); // 已恢复,再次正常安装不分发
    } finally {
      off();
    }
  });

  it('首次安装成功不分发「重新可观察」', async () => {
    const restored: string[] = [];
    const off = onWatchRestored((p) => restored.push(p));
    try {
      const { onChange } = setup(new Set(['/a']));
      await flushMicrotasks(2);
      expect(restored).toEqual([]);
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it('失效后折叠再展开 → 下一次失效的退避从 2s 重新开始', async () => {
    const { hook, lost, aCalls } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    lost('/a'); // lostCount=1,/a 已移出账本
    hook.rerender({ paths: new Set<string>() });
    hook.rerender({ paths: new Set(['/a']) });
    await flushMicrotasks(2);
    expect(aCalls()).toBe(2); // 重新展开 → 正常安装
    lost('/a');
    vi.advanceTimersByTime(2000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(3); // 未沿用旧退避(否则需 4s)
  });

  it('失效 → 退避期间折叠 → 卷仍不可用时重新展开且首次安装失败 → 按退避继续重试直到成功', async () => {
    const restored: string[] = [];
    const off = onWatchRestored((p) => restored.push(p));
    try {
      const { hook, lost, aCalls, watchDir } = setup(new Set(['/a']));
      await flushMicrotasks(2);
      lost('/a');
      hook.rerender({ paths: new Set<string>() }); // 折叠:清定时器 + 退避清零
      watchDir
        .mockResolvedValueOnce({ ok: false })
        .mockRejectedValueOnce(new Error('ENOENT'))
        .mockResolvedValue({ ok: true });
      hook.rerender({ paths: new Set(['/a']) }); // 重新展开 → 普通 diff 安装,失败
      await flushMicrotasks(2);
      expect(aCalls()).toBe(2);
      vi.advanceTimersByTime(2000); // 折叠已清零退避 → 从 2s 起
      await flushMicrotasks(2);
      expect(aCalls()).toBe(3); // 续排重试(reject)
      vi.advanceTimersByTime(3999);
      await flushMicrotasks(2);
      expect(aCalls()).toBe(3);
      vi.advanceTimersByTime(1);
      await flushMicrotasks(2);
      expect(aCalls()).toBe(4); // 退避翻倍后成功
      expect(restored).toEqual(['/a']);
      vi.advanceTimersByTime(600_000);
      await flushMicrotasks(2);
      expect(aCalls()).toBe(4);
    } finally {
      off();
    }
  });

  it('从未失效的 path 首次安装失败 → 不自动退避重试(仅等下一次 diff)', async () => {
    const { hook, aCalls, watchDir } = setup(new Set<string>());
    watchDir.mockResolvedValue({ ok: false });
    hook.rerender({ paths: new Set(['/a']) });
    await flushMicrotasks(2);
    expect(aCalls()).toBe(1);
    vi.advanceTimersByTime(600_000);
    await flushMicrotasks(2);
    expect(aCalls()).toBe(1);
  });

  it('卸载 → 退订 watch-lost 且取消待重试', async () => {
    const { hook, lost, aCalls, lostUnsub } = setup(new Set(['/a']));
    await flushMicrotasks(2);
    lost('/a');
    hook.unmount();
    expect(lostUnsub).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120_000);
    expect(aCalls()).toBe(1);
  });
});
