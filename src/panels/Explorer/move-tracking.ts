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
}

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
          track(p, () => real.rename(p, name), (r) => (r.ok ? r.data : p));
      }
      if (key === 'move') return (src: string, dest: string) => track(src, () => real.move(src, dest), () => dest);
      return Reflect.get(real, key);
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
  };
}
