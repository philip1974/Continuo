/**
 * 改名 / 移动在途(IPC 已发、回报未到)的源路径登记。磁盘上已移走但回报还没到时,watcher 触发的父目录重读看不到旧名:
 * 这期间不据此把它当「已不在」折叠,等回报到了由调用方(FolderTree onPathMoved)把展开状态带到新路径(VSCode 改名保留展开)。
 */
import type { FsApi } from '@/lib/fs/api';
import { isSameOrInsidePath } from '@/lib/path-cross';

export interface MoveTracker {
  /** 包一层 fs:rename / move 登记源路径,其余原样转发(每次调用时取 getFs(),跟随替换)。 */
  readonly fs: FsApi;
  /** path 在某个在途改名 / 移动的源路径之下(含自身)→ 记下这次跳过的 path 并返回 true。 */
  skipIfMovingAway(path: string): boolean;
  /** 本地改动标记:目录重读发起时记下,回报时交给 changedSince。 */
  localChangeMark(): number;
  /**
   * 自 mark 以来经这层 fs 发起过 / 完成过写盘类操作(移动 / 复制 / 新建 / 删除 / 写入),或仍有在途的:这期间读到的目录列表可能
   * 是改动前的(或改动做到一半的),不能据此判定子项已消失。
   */
  changedSince(mark: number): boolean;
  /** 没有在途写盘类操作时调用 fn(现在没有 → 立即调用)。 */
  whenQuiet(fn: () => void): void;
}

/** 经这层 fs 改动磁盘的操作(见 MoveTracker.changedSince)。 */
const MUTATING = new Set<PropertyKey>([
  'writeFile',
  'writeBinary',
  'saveDocumentImage',
  'rename',
  'createFile',
  'createDir',
  'trash',
  'deletePermanently',
  'move',
  'copy',
]);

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
  // 写盘类操作:开始与结束各推进一次序号;结束在回报的第一个回调里(调用方 await 之后的处理之前)记
  let changeSeq = 0;
  let inflight = 0;
  const quietWaiters: (() => void)[] = [];
  const mutation = <R,>(op: () => Promise<R>): Promise<R> => {
    changeSeq++;
    inflight++;
    const done = (): void => {
      changeSeq++;
      if (--inflight > 0) return;
      for (const fn of quietWaiters.splice(0)) fn();
    };
    const p = op();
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
          mutation(() => track(p, () => real.rename(p, name), (r) => (r.ok ? r.data : p)));
      }
      if (key === 'move') return (src: string, dest: string) => mutation(() => track(src, () => real.move(src, dest), () => dest));
      const value: unknown = Reflect.get(real, key);
      if (MUTATING.has(key) && typeof value === 'function') {
        return (...args: unknown[]) => mutation(() => (value as (...a: unknown[]) => Promise<unknown>).apply(real, args));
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
    changedSince: (mark) => inflight > 0 || changeSeq !== mark,
    whenQuiet(fn) {
      if (inflight === 0) fn();
      else quietWaiters.push(fn);
    },
  };
}
