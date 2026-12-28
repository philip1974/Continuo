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

/**
 * 回报到达后调用方的同步处理做完,下一轮任务才解除登记;失败且期间跳过过核对 → onFailedAfterSkip(被跳过的路径),由调用方逐个核对
 *(按路径而不是只重读父目录:跳过时父目录的缓存已更新成不含它,折叠着的文件夹重读时不会再被当作候选)。
 */
export function createMoveTracker(getFs: () => FsApi, onFailedAfterSkip: (paths: readonly string[]) => void): MoveTracker {
  const moving = new Map<string, { count: number; skipped: Set<string> }>();
  const track = <R extends { ok: boolean }>(src: string, op: () => Promise<R>): Promise<R> => {
    const entry = moving.get(src) ?? { count: 0, skipped: new Set<string>() };
    entry.count++;
    moving.set(src, entry);
    const settle = (failed: boolean): void => {
      setTimeout(() => {
        entry.count--;
        if (entry.count > 0) return;
        moving.delete(src);
        if (failed && entry.skipped.size > 0) onFailedAfterSkip([...entry.skipped]);
      }, 0);
    };
    const p = op();
    p.then(
      (r) => settle(r?.ok !== true),
      () => settle(true),
    );
    return p;
  };
  const fs = new Proxy({} as FsApi, {
    get: (_t, key) => {
      const real = getFs();
      if (key === 'rename') return (p: string, name: string) => track(p, () => real.rename(p, name));
      if (key === 'move') return (src: string, dest: string) => track(src, () => real.move(src, dest));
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
