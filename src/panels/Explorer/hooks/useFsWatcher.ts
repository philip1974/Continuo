import { useCallback, useEffect, useRef } from 'react';
import { coApi } from '@/lib/co-api';
import { emitWatchRestored, watchEpochOf } from '@/lib/fs-watch-restored';
import { isSameOrInsidePath, joinPath } from '@/lib/path-cross';
import { diffSets, makeDebouncePerPath } from '../fs-watch-helpers';

const DEBOUNCE_MS = 100;
// 持续事件(如目录内持续创建/删除临时文件)下纯 trailing debounce 永不触发;至多每 1s 刷新一次。
const DEBOUNCE_MAX_WAIT_MS = 1000;
// fs:watch-lost 重装退避:首次 2s,同一 path 每次失效逐次翻倍,上限 60s(卷持续断开时不紧密重试)。重装成功**不**复位:
// 卷反复抖动(装上即失效)时复位会退化成每 2s 一次的紧密重装;只在目录折叠(不再需要 watch)时复位。
const LOST_RETRY_BASE_MS = 2000;
const LOST_RETRY_MAX_MS = 60_000;

/** 装 / 拆 watcher 的 IPC(默认 = 目录 watcher fs:watch;工作区外文件用 fs:watch-file,见 useExternalSyncRootWatch)。 */
export interface FsWatchApi {
  /** data.epoch:该 path 当前 watcher 实例的代际;unwatch 时带回,main 丢弃针对已被驱逐实例的迟到 unwatch。 */
  readonly watch: (path: string) => Promise<{ ok: boolean; data?: unknown; code?: string }>;
  readonly unwatch: (path: string, epoch?: number) => Promise<unknown>;
}

// 调用时才取 coApi.fs(模块级 Proxy;单测按用例替换 watchDir / unwatchDir)。
const DIR_WATCH_API: FsWatchApi = {
  watch: (p) => coApi.fs.watchDir(p),
  unwatch: (p, epoch) => (epoch === undefined ? coApi.fs.unwatchDir(p) : coApi.fs.unwatchDir(p, epoch)),
};

function bumpGen(watchGen: Map<string, number>, p: string): number {
  const g = (watchGen.get(p) ?? 0) + 1;
  watchGen.set(p, g);
  return g;
}

/**
 * 同步 expandedPaths 到 main 进程的 fs.watch:
 *   新展开的 path → fs.watchDir(path)
 *   折叠的 path  → fs.unwatchDir(path)
 * 订阅 fs:dir-changed 事件,debounce 100ms(持续事件下至多每 1s 一次)后调 onChange(path);
 * changeOnly(仅内容变化,目录列表不变)事件不刷新该目录本身(点名已加载子目录的除外,见 isLoadedDir)。
 *
 * 参数 onChange 通常 = (path) => tree.getItemInstance(path)?.invalidateChildrenIds()
 *
 * Hook 卸载时全 unwatch + 取消 debouncer 避免泄漏。
 *
 * root(可选):本 Explorer 的工作区根。fs:dir-changed 是全窗口广播(其它窗口工作区的目录变化
 * 同样送达),传入后 root 外路径在进入 debouncer 前丢弃 —— 它们不可能对应本树节点,却会让
 * onChange 走 invalidation→listDir 白做 IPC + 读盘(性能审计 #2)。不影响其它 onDirChanged 订阅者。
 *
 * api(可选):装 / 拆 watcher 的 IPC,缺省 fs:watch / fs:unwatch。fs:watch-lost 只认已装的 path,与之无关的不受影响。
 *
 * isLoadedDir(可选):路径是不是树里已加载子项的目录。传入后,事件点名的子项(path/name)是已加载目录时也对它调 onChange,
 * 不论 changeOnly —— 外部替换整个目录时事件只落在父目录(见订阅处)。
 *
 * 返回 retryUninstalled(引用稳定):对仍期望、但没装上(安装失败 / 被拒)且不在 watch-lost 退避中的 path 再申请一次 ——
 * 失败后 expandedPaths 不变时 diff 不会重试,调用方在合适时机(如窗口获焦)调用。传 path 则只对它(目录树在某个目录读到了时调用:
 * 它此前可能被记为「已知不存在」)。「已知不存在」的记账只对目录树(传了 isLoadedDir)生效;文件监视照旧每次 diff 重试。
 */
export function useFsWatcher(
  expandedPaths: ReadonlySet<string>,
  onChange: (path: string) => void,
  root?: string,
  api: FsWatchApi = DIR_WATCH_API,
  isLoadedDir?: (path: string) => boolean,
  /** 为真时仅内容变化(changeOnly)也刷新该目录:按修改时间排序时文件内容变了顺序就变(VSCode explorerService Modified 时 UPDATED 也刷新)。 */
  refreshOnContentChange?: () => boolean,
): (only?: string) => void {
  const isLoadedDirRef = useRef(isLoadedDir);
  isLoadedDirRef.current = isLoadedDir;
  const refreshOnContentChangeRef = useRef(refreshOnContentChange);
  refreshOnContentChangeRef.current = refreshOnContentChange;
  const prevPathsRef = useRef<Set<string>>(new Set());
  // 首次安装时就不存在(FS_NOT_FOUND / FS_NOT_DIRECTORY)的展开路径,见下方 diff
  const missingRef = useRef<Set<string>>(new Set());
  // race(R37):每个 path 的 watch 尝试代际。watchDir 失败撤销记账(R14)若无代际校验:旧 expand /a
  // 在途时 collapse 再 re-expand /a,第二次 watch 成功后,第一次迟到的 ok:false/reject 会无条件
  // installed.delete('/a') → 账本丢掉已成功安装的 watcher(后续 collapse 不 unwatch / 重复 watch 增
  // refCount = 泄漏/重复引用)。每次 add/remove 对该 path bump 代际,失败撤销仅在仍是最新代际时执行。
  const watchGenRef = useRef<Map<string, number>>(new Map());
  // race(R109):组件卸载标记。watchDir 在途时卸载,迟到的 watch 成功后须补发 unwatch 抵消(见下)。
  const cancelledRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // api 挂载时取定(installWatch / 卸载清理引用稳定)
  const apiRef = useRef(api);
  // 读最新 root 而不重订阅(重订阅会 cancel debouncer 丢掉在途刷新)。
  const rootRef = useRef(root);
  rootRef.current = root;
  // watch-lost 延迟重装时判断「仍展开」用最新 expandedPaths。
  const expandedRef = useRef(expandedPaths);
  expandedRef.current = expandedPaths;
  // watch-lost:每 path 连续失效次数(决定退避延迟),折叠时复位。
  const lostCountRef = useRef<Map<string, number>>(new Map());
  // watch-lost:每 path 待重装定时器;折叠 / 卸载时取消。
  const lostTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // watch-lost:经历过失效、尚未恢复的 path。任何 installWatch 对其的首次成功(退避定时器,或退避期间
  // 展开别的目录 / 折叠重开令普通 diff 抢先重装)都补刷新 + emitWatchRestored 并清标记;否则抢先重装
  // 成功后定时器见已安装即退出,断线期间的变化永不可见。
  const pendingRestoreRef = useRef<Set<string>>(new Set());
  // watch-lost:按退避续排该 path 的重装(由 watch-lost effect 赋值;installWatch 失败续排用)。
  const scheduleLostRetryRef = useRef<(p: string) => void>(() => {});

  // 每个 path 在途(未有结果)的 watch;owed = 在途期间已被释放,等结果出来再 unwatch。
  const inFlightRef = useRef<Map<string, { owed: boolean }[]>>(new Map());
  // 已建成的 watch 的代际(unwatch 时带回)。watcher 失效 / 被驱逐后 main 已清账:不带代际的话,针对旧实例的迟到 unwatch 会减到
  // 之后重建的实例上 —— 同窗另一处订阅的引用被减掉、watcher 被关。
  const epochRef = useRef<Map<string, number | undefined>>(new Map());
  // 释放账本里的一个 path(折叠 / 卸载)。它的 watch 已有结果 → 立即 unwatch;还在途 → 记欠账,等那次 watch 成功后只发一次
  // unwatch、失败则不发。main 的引用计数按窗口记(同窗的根同步 / 外部同步 / 另一棵树共享):此前立即发 unwatch、watch 成功后
  // 再补发一次 —— IPC 保序,实际是 watch(+1)→ unwatch(−1)→ 补发(再 −1),多减的那次关掉了同窗另一处订阅的 watcher
  // (它的账本仍记「已安装」,不重装也收不到 watch-lost:目录不再刷新 / 已开文件不再同步外部修改);watch 失败时立即发的那次同理。
  const releaseWatch = useCallback((p: string): void => {
    // 账本里的这个 path 由最近一次还没被释放的在途 watch 持有;没有这样的在途 watch → 它已建成
    const holder = inFlightRef.current.get(p)?.findLast((attempt) => !attempt.owed);
    if (holder) holder.owed = true;
    else {
      void apiRef.current.unwatch(p, epochRef.current.get(p));
      epochRef.current.delete(p);
    }
  }, []);

  // 安装一个 path 的 watch(diff effect 与 watch-lost 重装共用);只读 ref,引用稳定。
  // 成功(仍需要该 watch)且 path 待恢复 → 补刷新 + 本地分发「重新可观察」。
  // 失败(仍是最新代际,已撤销记账)且 path 失效未恢复、仍展开、未卸载 → 续排退避重试。不区分调用方:
  // 退避期间折叠(定时器已清)再重新展开时,普通 diff 的安装失败同样须续排,否则卷恢复后永不重试。
  const installWatch = useCallback((p: string): void => {
    const installed = prevPathsRef.current;
    const watchGen = watchGenRef.current;
    // race(R14):watchDir 是异步 IPC。此前 effect 立即把 prevPathsRef 设为 next,等于在 main
    // 确认 watcher 创建前就标记「已 watch」;若 fs.watch 因 ENOENT/EACCES/资源上限返回 ok:false
    // 或 reject,该目录被永久记为已 watch、expandedPaths 不变时永不重试 → 长期无增量刷新。
    // 改:乐观加入 installed(防同一 path 并发重复 watch),失败则撤销记账,使后续 effect 重试。
    installed.add(p);
    // race(R37):捕获本次尝试代际;失败撤销仅当仍是该 path 最新代际时执行(否则会删掉
    // collapse→re-expand 后第二次成功安装的记账,造成 watcher 泄漏/重复引用)。
    const myGen = bumpGen(watchGen, p);
    const attempt = { owed: false };
    const attempts = inFlightRef.current.get(p) ?? [];
    attempts.push(attempt);
    inFlightRef.current.set(p, attempts);
    /** 本次 watch 已有结果:移出在途;在途期间它已被释放(折叠 / 卸载,见 releaseWatch)→ 成功则发那一次 unwatch,返回 true。 */
    const settle = (ok: boolean, epoch: number | undefined): boolean => {
      attempts.splice(attempts.indexOf(attempt), 1);
      if (attempts.length === 0 && inFlightRef.current.get(p) === attempts) inFlightRef.current.delete(p);
      if (!attempt.owed) return false;
      if (ok) void apiRef.current.unwatch(p, epoch);
      return true;
    };
    void (async () => {
      let r: Awaited<ReturnType<FsWatchApi['watch']>> | null = null;
      try {
        r = await apiRef.current.watch(p);
      } catch {
        // 落到下方失败撤销(reject 与 ok:false 同处理)
      }
      const ok = r !== null && r.ok;
      const epoch = ok ? watchEpochOf(r) : undefined;
      if (settle(ok, epoch)) return;
      if (ok) {
        missingRef.current.delete(p); // 经别的入口(retryUninstalled / 退避重试)装上了:不再算不存在
        // watch 在途期间 watch-lost 已把该 path 移出账本(不经 releaseWatch)、之后也没重装:这次建成的 watcher 无主 → 释放。
        if (!installed.has(p)) {
          void apiRef.current.unwatch(p, epoch);
          return;
        }
        epochRef.current.set(p, epoch);
        if (watchGen.get(p) === myGen && pendingRestoreRef.current.delete(p)) {
          onChangeRef.current(p);
          emitWatchRestored(p);
        }
        return;
      }
      if (watchGen.get(p) !== myGen) return;
      installed.delete(p);
      // 路径已不存在(持久化的展开路径,其父目录折叠着、没加载过所以没被剪除):记下,之后的 diff 不再每次重发
      // 根自身不记(它没有祖先可触发重试);别的错误码把它移出(照旧等下一次 diff 重试)
      const gone = r !== null && (r.code === 'FS_NOT_FOUND' || r.code === 'FS_NOT_DIRECTORY');
      if (gone && !pendingRestoreRef.current.has(p) && p !== rootRef.current && isLoadedDirRef.current !== undefined) {
        missingRef.current.add(p);
      }
      else missingRef.current.delete(p);
      if (!cancelledRef.current && pendingRestoreRef.current.has(p) && expandedRef.current.has(p)) {
        scheduleLostRetryRef.current(p);
      }
    })();
  }, []);

  // diff & 同步 watch / unwatch。prevPathsRef 是「已安装 watch」集合(就地 mutate),区别于
  // 「期望 expanded」(expandedPaths 参数)。
  useEffect(() => {
    const installed = prevPathsRef.current;
    const { added, removed } = diffSets(installed, expandedPaths);
    for (const p of removed) {
      installed.delete(p);
      // race(R37):bump 代际作废任何对该 path 在途的 add —— 其迟到的失败撤销不再误删后续记账。
      bumpGen(watchGenRef.current, p);
      releaseWatch(p);
    }
    // 折叠即复位 watch-lost 退避并取消待重装:lost 已把 path 移出账本,diffSets 不会将其列入 removed,
    // 故按「不再展开」判定,不论是否在账本中(否则折叠—重开后的下一次失效沿用旧退避)。
    for (const p of lostCountRef.current.keys()) {
      if (!expandedPaths.has(p)) lostCountRef.current.delete(p);
    }
    for (const [p, t] of lostTimersRef.current) {
      if (expandedPaths.has(p)) continue;
      clearTimeout(t);
      lostTimersRef.current.delete(p);
    }
    // 已知不存在的路径:折叠了就忘掉;仍展开着的只在它的某个祖先这次新展开时再试一次(父目录加载后它要么被剪除、要么确实回来了)。
    // 否则上千个陈旧的展开路径会在每次展开 / 折叠任何目录时各重发一次 watchDir
    const missing = missingRef.current;
    for (const p of missing) if (!expandedPaths.has(p)) missing.delete(p);
    const fresh: string[] = [];
    if (missing.size > 0) for (const p of added) if (!missing.has(p)) fresh.push(p);
    // 新展开的很多(全部展开)时按父目录链查集合,不逐对比较(上千 × 上千是秒级)
    const freshSet = fresh.length > 8 ? new Set(fresh) : null;
    const ancestorFresh = (p: string): boolean => {
      if (freshSet === null) return fresh.some((a) => isSameOrInsidePath(a, p));
      for (let i = p.length - 1; i > 0; i--) {
        const c = p.charCodeAt(i);
        if ((c === 47 || c === 92) && (freshSet.has(p.slice(0, i)) || freshSet.has(p.slice(0, i + 1)))) return true;
      }
      return freshSet.has(p.slice(0, 1)); // 根 `/` 自身
    };
    for (const p of added) {
      if (missing.has(p)) {
        if (!ancestorFresh(p)) continue;
        missing.delete(p);
      }
      installWatch(p);
    }
  }, [expandedPaths, installWatch, releaseWatch]);

  // 订阅 fs:dir-changed,debounce per path
  useEffect(() => {
    const debounced = makeDebouncePerPath(
      (path) => onChangeRef.current(path),
      DEBOUNCE_MS,
      DEBOUNCE_MAX_WAIT_MS,
    );
    const unsub = coApi.fs.onDirChanged((path, files, changeOnly) => {
      const r = rootRef.current;
      if (r !== undefined && !isSameOrInsidePath(r, path)) return;
      // 事件点名的子项本身是已加载子项的目录 → 它可能整个被换掉了(外部 `rm -rf d && mkdir d`、`mv d2 d`、git checkout):
      // 父目录列表不变,refreshParent 看不出;macOS 对被替换目录自身的事件还会被合并成 changeOnly。不论 changeOnly 都重读它
      //(同 VSCode explorerService:已解析目录被删除即刷新;只对已加载目录,点名文件不算)。
      const isLoaded = isLoadedDirRef.current;
      if (isLoaded !== undefined && files !== undefined) {
        for (const name of files) {
          const child = joinPath(path, name);
          if (isLoaded(child)) debounced(child);
        }
      }
      // 性能:仅内容变化(无新建/删除/改名)→ 目录列表不变,不必整目录 listDir。按修改时间排序时例外(mtime 变了顺序就变)
      if (changeOnly === true && refreshOnContentChangeRef.current?.() !== true) return;
      debounced(path);
    });
    return () => {
      unsub();
      debounced.cancel();
    };
  }, []);

  // 订阅 fs:watch-lost:main 因 FSWatcher error 驱逐了本窗持有的 watcher,账本仍记为已安装则 diff 永不重装、
  // 该展开目录永久不刷新。移出账本 + 作废在途尝试 + 立即刷新一次;退避延迟后仍展开且未被重装才重新 watchDir。
  // 重装失败(卷仍不可用)→ 继续按退避重试,直到成功或折叠/卸载;成功 → 再刷新一次并本地分发
  // 「重新可观察」(断线期间的变化 main 不会补推 dir-changed)。
  useEffect(() => {
    const timers = lostTimersRef.current;
    const schedule = (p: string): void => {
      const n = lostCountRef.current.get(p) ?? 0;
      lostCountRef.current.set(p, n + 1);
      clearTimeout(timers.get(p));
      timers.set(
        p,
        setTimeout(
          () => {
            timers.delete(p);
            if (!expandedRef.current.has(p) || prevPathsRef.current.has(p)) return;
            installWatch(p);
          },
          Math.min(LOST_RETRY_BASE_MS * 2 ** n, LOST_RETRY_MAX_MS),
        ),
      );
    };
    scheduleLostRetryRef.current = schedule;
    const unsub = coApi.fs.onWatchLost((p) => {
      const installed = prevPathsRef.current;
      if (!installed.has(p)) return;
      installed.delete(p);
      bumpGen(watchGenRef.current, p);
      // 还在途的 watch 属于失效前的账:成功后释放(此前只看「成功时账本里有没有它」—— 退避期间普通 diff 抢先重装后账本里又有了,
      // 两次 watch 都成功、只记一个,折叠后 main 上多留一个引用,watcher 关不掉直到关窗)
      for (const attempt of inFlightRef.current.get(p) ?? []) attempt.owed = true;
      epochRef.current.delete(p);
      pendingRestoreRef.current.add(p);
      onChangeRef.current(p);
      schedule(p);
    });
    return () => {
      unsub();
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, [installWatch]);

  const retryUninstalled = useCallback((only?: string): void => {
    if (cancelledRef.current) return;
    for (const p of only === undefined ? expandedRef.current : expandedRef.current.has(only) ? [only] : []) {
      if (prevPathsRef.current.has(p) || lostTimersRef.current.has(p)) continue;
      installWatch(p);
    }
  }, [installWatch]);

  // 卸载时全 unwatch(防 watcher 泄漏)
  useEffect(() => {
    cancelledRef.current = false; // race(R109):(重)挂载复位,StrictMode 双挂 / HMR 不误判已卸载
    return () => {
      cancelledRef.current = true; // race(R109):令在途 watchDir 成功后补发 unwatch 抵消孤儿
      for (const p of prevPathsRef.current) releaseWatch(p);
      prevPathsRef.current = new Set();
    };
  }, [releaseWatch]);

  return retryUninstalled;
}
