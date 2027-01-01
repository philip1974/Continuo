// BDD: statusbar-git-branch / 新监听建立后仍判失效时不补推(不与 status 成环)(边界审计第 151 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGitDirWatchRegistry, GIT_DIR_CHANGE_COALESCE_MS, type GitDirWatcher } from '../../../electron/main/services/git-dir-watch.service';

afterEach(() => vi.useRealTimers());

describe('git 目录监听重挂补推', () => {
  it('新监听建立后仍判失效(目录 inode 不稳定的文件系统):不持续推送', () => {
    vi.useFakeTimers();
    let created = 0;
    let notifies = 0;
    const reg = createGitDirWatchRegistry({
      create: (): GitDirWatcher => {
        created += 1;
        return { close: () => undefined, stale: () => true };
      },
      notify: () => {
        notifies += 1;
        reg.ensure(1, '/r/.git'); // 渲染端收到推送 → 重新查询 status → ensure
      },
    });
    reg.ensure(1, '/r/.git');
    reg.ensure(1, '/r/.git'); // 另一来源(窗口获焦)触发的一次 status
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS * 100);
    expect(notifies).toBeLessThanOrEqual(1);
    expect(created).toBe(4); // 两次挂载 × (git 目录 + info/),此后不再重挂
  });
});
