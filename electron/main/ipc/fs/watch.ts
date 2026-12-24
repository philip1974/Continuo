// Watcher 池(M-Explorer Step 6)。
// 纯函数工厂 — creator 注入便于单测;生产端注入 fs.watch 实现。
//
// 设计:
// - 只 watch 已展开的目录(VSCode 风,大 monorepo 不爆 watcher)
// - MAX_WATCHERS=64 上限,LRU 踢最早(借鉴 Mind 风,防资源泄漏)
// - 同 path 重复 watch 共享 watcher,按引用计数释放(creator 只调一次)
// - cb 是 renderer 端注入的"通知函数",pool 内部不知道 IPC

import { DIR_CHANGED_FILES_MAX } from '../../../shared/fs-channels';

export const MAX_WATCHERS = 64;

export interface Watcher {
  close: () => void;
}

/**
 * onChange(changedPath):creator 实际监听到变更时调用,传"真实变更的目录"。
 * - non-recursive watcher:changedPath = watcher 根 path(变更必发生在该目录直接子)
 * - recursive watcher(macOS/Win):changedPath = 根 path 拼上 callback 给的相对子路径
 *   的目录部分,便于上层精确广播,renderer 才能 invalidate 正确节点(见 issue #20)
 */
/**
 * onError(err):creator 底层 watcher 异步失效(网络盘 / 可移动卷断开、目录失效 → FSWatcher
 * 'error')时调用,池据此关闭并移出该 watcher(见 evictDead)。
 */
/**
 * fileName:变更项名字(watch 回调 filename 末段);undefined = 未知是哪个文件(目录级).
 * eventType:fs.watch 回调的 eventType('change' | 'rename');undefined = 未知(按可能有结构变化处理).
 */
export type WatchChangeListener = (
  changedPath: string,
  fileName?: string,
  eventType?: string,
) => void;

export type WatcherCreator = (
  path: string,
  onChange: WatchChangeListener,
  onError: (err: unknown) => void,
) => Watcher;

export interface WatcherPool {
  /**
   * ownerId:发起 watch 的窗口 id。传入后,可用 unwatchByOwner 在该窗口硬关闭/崩溃
   * (React unmount cleanup 不保证执行)时批量释放它持有的全部 watcher 引用。
   */
  watch: (
    path: string,
    onChange: WatchChangeListener,
    ownerId?: number,
  ) => number;
  /**
   * epoch:那次 watch 的返回值(该 path 当前 watcher 实例的代际)。传入且与当前实例不符 → no-op:watcher 失效 / LRU 被驱逐后记账
   * 已清,针对旧实例的迟到 unwatch 不能减到之后重建的实例上(同窗另一处订阅的引用被减掉、watcher 被关)。缺省 = 不校验(旧语义)。
   */
  unwatch: (path: string, ownerId?: number, epoch?: number) => void;
  /** 该 path 当前 watcher 实例的代际(没有 → undefined)。 */
  epochOf: (path: string) => number | undefined;
  /** 释放某窗口持有的所有 watch 引用(关窗清理,审计 P2)。 */
  unwatchByOwner: (ownerId: number) => void;
  has: (path: string) => boolean;
  size: () => number;
  /**
   * 关闭并按原路径重建 match 命中的 watcher(引用计数 / 持有者不变;卷卸载挂回后旧 watcher 可能已失效)。
   * 重建失败(目录此刻不在 / 无权)→ 按失效驱逐(onLost 通知持有者重装)。
   */
  recreate: (match: (path: string) => boolean) => void;
}

/**
 * onLost(path, ownerIds):watcher 异步失效被驱逐(evictDead)时调用,ownerIds = 驱逐前持有该 path 的窗口。
 * 持有者 renderer 仍以为已安装,须被告知才会重装(LRU 驱逐 / 正常 unwatch 不调用)。
 *
 * isPinned(path):为真的路径不参与 LRU 驱逐(生产 = 任一窗口当前 workspace root)。LRU 驱逐不调 onLost,
 * 而 root watcher 最早装、之后不再刷新 LRU 位置,不钉住会第一个被踢 → 外部修改同步(useExternalSyncRootWatch)
 * 静默失效直到切 root。不改成「驱逐也走 onLost」:被踢者重装又踢下一个,会循环抖动。
 */
export function createWatcherPool(
  creator: WatcherCreator,
  onLost?: (path: string, ownerIds: number[]) => void,
  isPinned?: (path: string) => boolean,
): WatcherPool {
  const watchers = new Map<string, { watcher: Watcher; refCount: number; onChange: WatchChangeListener; epoch: number }>();
  let nextEpoch = 1;
  const order: string[] = []; // LRU,head 是最早
  // windowId → (path → 该窗口对此 path 的引用次数)。关窗时按此批量 decrement。
  const ownerPaths = new Map<number, Map<string, number>>();

  function touchOrder(path: string): void {
    const idx = order.indexOf(path);
    if (idx >= 0) order.splice(idx, 1);
    order.push(path);
  }

  function trackOwner(path: string, ownerId: number, delta: number): void {
    let m = ownerPaths.get(ownerId);
    if (!m) {
      if (delta <= 0) return;
      m = new Map();
      ownerPaths.set(ownerId, m);
    }
    const next = (m.get(path) ?? 0) + delta;
    if (next > 0) m.set(path, next);
    else m.delete(path);
    if (m.size === 0) ownerPaths.delete(ownerId);
  }

  // LRU 强制驱逐某 path 时,把它从**所有** owner 的记账里清掉。watcher 被强关后
  // 该 path 在 watchers 里已不存在;若某 owner 的 ownerPaths 仍残留对它的记账,等到
  // 另一窗口重建同 path 的 watcher 后,前者关窗 unwatchByOwner 会按陈旧记账误减新
  // watcher 的 refCount 把它 close → 跨窗口误杀活跃 watcher(同工作区双窗 + >64 目录)。
  function purgeOwnerAccounting(path: string): void {
    for (const [ownerId, m] of ownerPaths) {
      if (m.delete(path) && m.size === 0) ownerPaths.delete(ownerId);
    }
  }

  // 内部:对 path 减一引用,归零则 close。不碰 ownerPaths(由调用方负责)。
  function decrementRef(path: string): void {
    const entry = watchers.get(path);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount > 0) return;
    entry.watcher.close();
    watchers.delete(path);
    const idx = order.indexOf(path);
    if (idx >= 0) order.splice(idx, 1);
  }

  // 健壮性(独立审计):watcher 异步失效 → 关闭并移出池 + 清 owner 记账(同 LRU 驱逐清理)。
  // 之后 renderer 的 unwatch 对该 path 自然 no-op;清账前记下持有者经 onLost 通知其 renderer 重装。
  function evictDead(path: string, w: Watcher): void {
    const entry = watchers.get(path);
    if (!entry || entry.watcher !== w) return;
    watchers.delete(path);
    const idx = order.indexOf(path);
    if (idx >= 0) order.splice(idx, 1);
    const ownerIds: number[] = [];
    for (const [ownerId, m] of ownerPaths) if (m.has(path)) ownerIds.push(ownerId);
    purgeOwnerAccounting(path);
    try {
      w.close();
    } catch {
      // 已失效的 watcher close 抛错无需处理
    }
    onLost?.(path, ownerIds);
  }

  return {
    watch(path, onChange, ownerId) {
      const entry = watchers.get(path);
      if (entry) {
        entry.refCount += 1;
        touchOrder(path); // 重复 watch 视为"最近使用",刷新 LRU 位置(审计 P3)
        if (ownerId !== undefined) trackOwner(path, ownerId, 1);
        return entry.epoch;
      }

      // 先建新 watcher,**成功之后**才驱逐 LRU(R3「先回收后分配」顺序错误修复)。
      // 生产 creator 是 fs.watch(path),Node 对不存在/无权目录**同步抛 ENOENT**:
      // 旧实现先驱逐 LRU(close + 删池 + purge 记账)再调 creator,creator 抛错时
      // 已经 close 掉一个与抛错路径毫不相干的健康活跃 watcher 却没建成新的 →
      // 该目录静默永久失去 fs 事件。改为分配成功才回收,保证 creator 抛错时池
      // 状态零变更(错误原样抛给 WATCH handler)。
      // 失效回调只认**本次**创建的 watcher:迟到的 error 不能误杀同 path 之后重建的新 watcher。
      const w: Watcher = creator(path, onChange, () => evictDead(path, w));

      // 满了 → LRU 踢最旧的**非钉住**项;全部钉住(极端)才踢最旧者,保证不超上限。
      if (watchers.size >= MAX_WATCHERS) {
        let idx = isPinned ? order.findIndex((p) => !isPinned(p)) : 0;
        if (idx < 0) idx = 0;
        const oldest = order.splice(idx, 1)[0];
        if (oldest !== undefined) {
          watchers.get(oldest)?.watcher.close();
          watchers.delete(oldest);
          // 同步清掉所有 owner 对被驱逐 path 的记账,否则后续 unwatchByOwner 会按
          // 陈旧记账误减他窗重建的同 path watcher(见 purgeOwnerAccounting 注释)。
          purgeOwnerAccounting(oldest);
        }
      }

      const epoch = nextEpoch++;
      watchers.set(path, { watcher: w, refCount: 1, onChange, epoch });
      order.push(path);
      if (ownerId !== undefined) trackOwner(path, ownerId, 1);
      return epoch;
    },

    unwatch(path, ownerId, epoch) {
      const entry = watchers.get(path);
      if (!entry) return;
      if (epoch !== undefined && entry.epoch !== epoch) return;
      if (ownerId !== undefined) {
        // 只有该 owner 确实持有此 path 才减引用。否则 no-op:窗口 A 展开 P 时
        // creator(fs.watch) 因目录刚被删同步抛错 → A 从未把 P 记进 ownerPaths,
        // 但 renderer 的 prevPathsRef 已含 P;之后窗口 B 成功 watch 同路径 P,A 折叠/
        // 关窗发来 unwatch(P, A) —— 若无条件 decrementRef 就会误减并 close 掉 B 的
        // 活跃 watcher,B 静默失去该目录 fs 事件(复审 F3)。
        const held = ownerPaths.get(ownerId)?.get(path) ?? 0;
        if (held <= 0) return;
        decrementRef(path);
        trackOwner(path, ownerId, -1);
        return;
      }
      // ownerId 缺省:保留旧无 owner 语义(单测/无窗口上下文)。
      decrementRef(path);
    },

    unwatchByOwner(ownerId) {
      const m = ownerPaths.get(ownerId);
      if (!m) return;
      for (const [path, count] of m) {
        for (let i = 0; i < count; i++) decrementRef(path);
      }
      ownerPaths.delete(ownerId);
    },

    has(path) {
      return watchers.has(path);
    },

    epochOf(path) {
      return watchers.get(path)?.epoch;
    },

    size() {
      return watchers.size;
    },

    recreate(match) {
      for (const [path, entry] of [...watchers]) {
        if (!match(path)) continue;
        const old = entry.watcher;
        let next: Watcher;
        try {
          // 失效回调只认这次新建的 watcher(同 watch)。
          const w: Watcher = creator(path, entry.onChange, () => evictDead(path, w));
          next = w;
        } catch {
          evictDead(path, old);
          continue;
        }
        entry.watcher = next;
        try {
          old.close();
        } catch {
          // 已失效的 watcher close 抛错无需处理
        }
      }
    },
  };
}

/**
 * 同 tick 同路径合并(性能审计 #1)。macOS/Win 上每个展开目录各有一个 recursive watcher,一次变更会被
 * 根及每个已展开祖先的 watcher 各回调一次,且算出**同一个** changedPath(resolveWatchChangedPath 按
 * watcher 根拼相对子目录,结果与哪个祖先报告无关)→ 原先逐个广播 = O(展开祖先数 × 窗口数) 次 IPC。
 * 这些回调在同一轮事件循环内派发,合并到 schedule(默认 setImmediate)后每个路径只 emit 一次;不同
 * 路径按首次出现顺序各 emit 一次。renderer 侧本就按路径 100ms debounce / in-flight 合并,语义不变。
 *
 * 性能:同时按目录收集变更文件名(去重),emit(path, files) 让 renderer 外部同步只重读命中的 clean tab。
 * 同目录同 tick 内任一回调缺 fileName(平台不给 filename / Windows 缓冲溢出)或文件名数超 maxFiles →
 * 该目录此次 files=undefined(未知文件,订阅者退化为目录级);一旦未知不会被之后的文件名恢复成集合。
 *
 * 性能:同时按目录聚合 changeOnly(本 tick 该目录所有回调 eventType 均为 'change' → true;任一 'rename' /
 * 缺 eventType → false),Explorer 据此跳过「仅内容变化」时的整目录 listDir(目录列表不变)。
 */
export function createSameTickPathCoalescer(
  emit: (path: string, files: readonly string[] | undefined, changeOnly: boolean) => void,
  schedule: (flush: () => void) => void = (flush) => {
    setImmediate(flush);
  },
  maxFiles: number = DIR_CHANGED_FILES_MAX,
): WatchChangeListener {
  // files:该目录本 tick 的文件名集合,null = 未知文件(目录级)。
  // changeOnly:本 tick 该目录所有回调 eventType 均为 'change'(任一 rename / 缺失 → false,不可恢复)。
  let pending: Map<string, { files: Set<string> | null; changeOnly: boolean }> | null = null;
  const flush = (): void => {
    const paths = pending;
    pending = null;
    if (paths) {
      for (const [p, e] of paths) emit(p, e.files ? [...e.files] : undefined, e.changeOnly);
    }
  };
  return (path, fileName, eventType) => {
    if (pending === null) {
      pending = new Map();
      schedule(flush);
    }
    const isChange = eventType === 'change';
    const entry = pending.get(path);
    if (!entry) {
      pending.set(path, {
        files: fileName === undefined ? null : new Set([fileName]),
        changeOnly: isChange,
      });
      return;
    }
    if (!isChange) entry.changeOnly = false;
    if (!entry.files) return; // 已是未知文件
    if (fileName === undefined) {
      entry.files = null;
      return;
    }
    entry.files.add(fileName);
    if (entry.files.size > maxFiles) entry.files = null;
  };
}

export interface RootPresenceDeps {
  /** 是否是某窗口当前的工作区根(只跟踪根;子目录的消失由根 watcher 的子项事件覆盖)。 */
  readonly isRoot: (path: string) => boolean;
  /**
   * 存在 → 根目录的身份串(`dev:ino`;只知存在、不知身份时可给 true)/ false 不存在 / null 无法确定(不改状态、不通知)。
   */
  readonly exists: (path: string) => Promise<string | boolean | null>;
  readonly onChange: (path: string) => void;
  /**
   * 根仍在、但已不是上次看到的那个目录(dev / ino 变了:卷卸载后露出挂载点目录、挂回、目录被换掉),或从消失恢复时调用
   *(先于 onChange)。生产 = 重建该根下的 watcher:卷换了,旧 watcher 可能已失效。
   */
  readonly onReplaced?: (path: string) => void;
  /** 根事件后再复查一次的延迟(默认 ROOT_PRESENCE_SETTLE_MS)。 */
  readonly settleMs?: number;
  /** 定时器(测试注入;默认 setTimeout,不阻止进程退出)。 */
  readonly schedule?: (fn: () => void, ms: number) => void;
}

/**
 * 根事件后的延迟复查。卷卸载 / 挂回时 FSEvents 的根事件与卷实际状态不同步(macOS 实测,`hdiutil detach` / `attach`):
 * 卸载事件可能先于挂载点目录被删除到达(此刻 stat 仍存在);挂回时先到的根事件对应**空挂载点目录刚建好**(卷内容尚未出现),
 * 之后卷真正挂上不一定再有事件。只在事件当下 stat 一次会漏判消失,或在卷内容就位前就通知「恢复」→ 渲染端复查读不到文件,
 * 「(已删除)」与资源管理器空列表一直停着。
 */
export const ROOT_PRESENCE_SETTLE_MS = 1500;

/**
 * 工作区根自身被改名 / 删除 / 恢复 / 卷卸载挂回的检测(VSCode:根消失后打开的编辑器全部显示已删除)。fs.watch 对被 watch 目录
 * **自身**的改名 / 删除只回调一次、filename = 根的 basename(macOS 递归 FSEvents;Linux inotify IN_MOVE_SELF /
 * IN_DELETE_SELF),按子项解析匹配不到任何 tab;Windows 删除被 watch 的目录则 FSWatcher emit('error')(EPERM),
 * 改名不回调;平台不给 filename 的根级事件同样当作根事件。调用方在这些情形调本函数返回的 check(root):
 * root 不存在 → 通知(每次);此前通知过消失、现在又存在(改回原名 / 重建 / 卷挂回,macOS 的 FSEvents 按路径继续回调同一
 * basename)→ 通知一次。根仍在且未消失过(如根下恰有同名子项变化)→ 不通知。
 * 每次根事件另在 settleMs 后复查一次(同一根合并为一个待复查):此时才发现消失 → 通知;事件当下刚判为恢复 → 再通知一次
 *(卷内容此时才就位,渲染端据此再复查一遍)。
 *
 * 身份比对:卷挂在**固定目录**上(`hdiutil attach -mountpoint <dir>`、NFS / SMB / sshfs 挂在用户目录下)时,卸载后挂载点
 * 目录仍在(空目录),「存在」不变 → 只判存在会一直不通知,资源管理器停在旧列表 / 挂回后停在空列表。故每次检查还比对根的
 * dev / ino(exists 返回的身份串):与上次看到的不同 → onReplaced + 通知,并像「恢复」一样在延迟复查时再通知一次。
 * 首次看到的身份只记录不通知(调用方在窗口设定工作区根时检查一次作基线;窗口获焦时也检查,见 fs.ipc)。
 */
/** 根检查函数;`prime(root)` 只记下根当前的身份作基线(不通知、不改消失 / 恢复状态)。 */
export type RootPresenceCheck = ((rootPath: string) => void) & { readonly prime: (rootPath: string) => void };

export function createRootPresenceTracker(deps: RootPresenceDeps): RootPresenceCheck {
  const gone = new Set<string>();
  // 刚从消失转为存在、尚未经延迟复查再通知的根。
  const returned = new Set<string>();
  const settling = new Set<string>();
  const settleMs = deps.settleMs ?? ROOT_PRESENCE_SETTLE_MS;
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      setTimeout(fn, ms).unref?.();
    });
  // 上次看到的根身份(dev:ino)。消失期间保留,恢复时与之比对无意义(恢复本身就通知)。
  const lastId = new Map<string, string>();
  const check = (rootPath: string, settle: boolean): void => {
    if (!deps.isRoot(rootPath)) return;
    void deps.exists(rootPath).then(
      (exists) => {
        if (exists === false) {
          gone.add(rootPath);
          returned.delete(rootPath);
          deps.onChange(rootPath);
        } else if (exists !== null) {
          const id = typeof exists === 'string' ? exists : undefined;
          const prevId = lastId.get(rootPath);
          if (id !== undefined) lastId.set(rootPath, id);
          if (gone.delete(rootPath)) {
            if (!settle) returned.add(rootPath);
            deps.onReplaced?.(rootPath);
            deps.onChange(rootPath);
          } else if (id !== undefined && prevId !== undefined && id !== prevId) {
            if (!settle) returned.add(rootPath);
            deps.onReplaced?.(rootPath);
            deps.onChange(rootPath);
          } else if (settle && returned.delete(rootPath)) {
            deps.onChange(rootPath);
          }
        }
      },
      () => {},
    );
  };
  const run = (rootPath: string): void => {
    if (!deps.isRoot(rootPath)) return;
    check(rootPath, false);
    if (settling.has(rootPath)) return;
    settling.add(rootPath);
    schedule(() => {
      settling.delete(rootPath);
      check(rootPath, true);
    }, settleMs);
  };
  const prime = (rootPath: string): void => {
    void deps.exists(rootPath).then(
      (exists) => {
        if (typeof exists === 'string' && !gone.has(rootPath)) lastId.set(rootPath, exists);
      },
      () => {},
    );
  };
  return Object.assign(run, { prime });
}
