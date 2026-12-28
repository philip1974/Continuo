/**
 * 改名 / 移动在途(IPC 已发、回报未到)的源路径登记。磁盘上已移走但回报还没到时,watcher 触发的父目录重读看不到旧名:
 * 这期间不据此把它当「已不在」折叠,等回报到了由调用方(FolderTree onPathMoved)把展开状态带到新路径(VSCode 改名保留展开)。
 */
import type { FsApi } from '@/lib/fs/api';
import { dirname, isSameOrInsidePath, pathEquals } from '@/lib/path-cross';

export interface MoveTracker {
  /** 包一层 fs:rename / move 登记源路径,其余原样转发(每次调用时取 getFs(),跟随替换)。 */
  readonly fs: FsApi;
  /** path 在某个在途改名 / 移动的源路径之下(含自身)→ 记下这次跳过的 path 并返回 true。 */
  skipIfMovingAway(path: string): boolean;
  /** 本地改动标记:目录重读发起时记下,回报时交给 changedSince。 */
  localChangeMark(): number;
  /**
   * 自 mark 以来经这层 fs 对 dir 的直接子项发起过 / 完成过写盘类操作(移入移出 / 复制进来 / 新建 / 删除 / 写入),或仍有在途的:
   * 这期间读到的 dir 列表可能是改动前的(或改动做到一半的),不能据此判定子项已消失。只改别的目录的不算(不推迟无关目录的刷新)。
   */
  changedSince(mark: number, dir: string): boolean;
  /** 没有改动 dir 的在途写盘类操作时调用 fn(现在没有 → 立即调用)。 */
  whenQuiet(dir: string, fn: () => void): void;
}

/** 一次写盘类操作改动了哪些目录的列表:deep → 该目录及其下各级(新建带中间目录 / 文档图片可能新建子文件夹)。 */
interface Touched {
  readonly dir: string;
  readonly deep: boolean;
}

/** 经这层 fs 改动磁盘的操作 → 改动的目录(见 MoveTracker.changedSince)。参数形状见 preload fs。 */
const TOUCHES: Readonly<Record<string, (args: readonly unknown[]) => readonly Touched[]>> = {
  writeFile: (a) => [{ dir: dirname(String(a[0])), deep: false }],
  writeBinary: (a) => [{ dir: dirname(String(a[0])), deep: false }],
  saveDocumentImage: (a) => [{ dir: dirname(String(a[0])), deep: true }],
  createFile: (a) => [{ dir: String(a[0]), deep: true }],
  createDir: (a) => [{ dir: String(a[0]), deep: true }],
  trash: (a) => [{ dir: dirname(String(a[0])), deep: false }],
  deletePermanently: (a) => [{ dir: dirname(String(a[0])), deep: false }],
  copy: (a) => [{ dir: dirname(String(a[1])), deep: false }],
  move: (a) => [
    { dir: dirname(String(a[0])), deep: false },
    { dir: dirname(String(a[1])), deep: false },
  ],
  rename: (a) => [{ dir: dirname(String(a[0])), deep: false }],
};

const touches = (t: readonly Touched[], dir: string): boolean =>
  t.some((x) => pathEquals(x.dir, dir) || (x.deep && isSameOrInsidePath(x.dir, dir)));

/** 已结束的写盘类操作只记最近这么多条(更早的标记一律按「改动过」处理)。 */
const CHANGE_LOG_MAX = 1000;

/** 一次改名 / 移动结束(回报后调用方的同步处理已做完)。 */
export interface MoveSettled {
  readonly src: string;
  /** 成功 → 移到的路径;失败 → null。 */
  readonly dest: string | null;
  /** 在途期间因它被跳过核对的路径(按源路径记)。 */
  readonly skipped: readonly string[];
}

/**
 * 回报到达后调用方的同步处理做完,下一轮任务才解除登记并 onSettled:调用方按结果核对 —— 失败 → 被跳过的路径逐个核对(按路径
 * 而不是只重读父目录:跳过时父目录的缓存已更新成不含它,折叠着的文件夹重读时不会再被当作候选);成功 → 源之下待确认的路径
 * 换到新位置核对。
 */
export function createMoveTracker(getFs: () => FsApi, onSettled: (settled: MoveSettled) => void): MoveTracker {
  const moving = new Map<string, { count: number; skipped: Set<string> }>();
  // 写盘类操作:开始与结束各推进一次序号并记下改动的目录;结束在回报的第一个回调里(调用方 await 之后的处理之前)记
  let changeSeq = 0;
  const inflight = new Set<readonly Touched[]>();
  const log: { seq: number; touched: readonly Touched[] }[] = [];
  const quietWaiters: { dir: string; fn: () => void }[] = [];
  const record = (touched: readonly Touched[]): void => {
    log.push({ seq: ++changeSeq, touched });
    if (log.length > CHANGE_LOG_MAX) log.shift();
  };
  const busy = (dir: string): boolean => [...inflight].some((t) => touches(t, dir));
  const mutation = <R,>(touched: readonly Touched[], op: () => Promise<R>): Promise<R> => {
    record(touched);
    inflight.add(touched);
    const done = (): void => {
      inflight.delete(touched);
      record(touched);
      for (let i = quietWaiters.length - 1; i >= 0; i--) {
        const w = quietWaiters[i]!;
        if (busy(w.dir)) continue;
        quietWaiters.splice(i, 1);
        w.fn();
      }
    };
    let p: Promise<R>;
    try {
      p = op();
    } catch (err) {
      done();
      throw err;
    }
    p.then(done, done);
    return p;
  };
  const track = <R extends { ok: boolean }>(src: string, op: () => Promise<R>, destOf: (r: R) => string): Promise<R> => {
    const entry = moving.get(src) ?? { count: 0, skipped: new Set<string>() };
    entry.count++;
    moving.set(src, entry);
    const settle = (dest: string | null): void => {
      setTimeout(() => {
        entry.count--;
        const skipped = [...entry.skipped];
        if (entry.count === 0) moving.delete(src);
        onSettled({ src, dest, skipped: entry.count === 0 ? skipped : [] });
      }, 0);
    };
    const p = op();
    p.then(
      (r) => settle(r?.ok === true ? destOf(r) : null),
      () => settle(null),
    );
    return p;
  };
  const fs = new Proxy({} as FsApi, {
    get: (_t, key) => {
      const real = getFs();
      if (key === 'rename') {
        return (p: string, name: string) =>
          mutation(TOUCHES.rename!([p]), () => track(p, () => real.rename(p, name), (r) => (r.ok ? r.data : p)));
      }
      if (key === 'move') {
        return (src: string, dest: string) => mutation(TOUCHES.move!([src, dest]), () => track(src, () => real.move(src, dest), () => dest));
      }
      const value: unknown = Reflect.get(real, key);
      const touchedBy = typeof key === 'string' && Object.hasOwn(TOUCHES, key) ? TOUCHES[key] : undefined;
      if (touchedBy !== undefined && typeof value === 'function') {
        return (...args: unknown[]) =>
          mutation(touchedBy(args), () => (value as (...a: unknown[]) => Promise<unknown>).apply(real, args));
      }
      return value;
    },
  });
  return {
    fs,
    skipIfMovingAway(path) {
      let hit = false;
      for (const [src, entry] of moving) {
        if (!isSameOrInsidePath(src, path)) continue;
        entry.skipped.add(path);
        hit = true;
      }
      return hit;
    },
    localChangeMark: () => changeSeq,
    changedSince(mark, dir) {
      if (busy(dir)) return true;
      if (changeSeq === mark) return false;
      if (log.length === 0 || log[0]!.seq > mark + 1) return true; // 记录已截断:保守按改动过
      return log.some((e) => e.seq > mark && touches(e.touched, dir));
    },
    whenQuiet(dir, fn) {
      if (!busy(dir)) fn();
      else quietWaiters.push({ dir, fn });
    },
  };
}
