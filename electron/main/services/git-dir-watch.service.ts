// 按窗口监听 git 目录(对齐 VSCode git 扩展 extensions/git/src/repository.ts 的 DotGitWatcher:watch(dotGit.path) 只看
// git 目录第一层,忽略 index.lock 与 watchman cookie)。commit / checkout / stash / merge / rebase 只改 git 目录(HEAD、index、
// ORIG_HEAD、MERGE_HEAD、COMMIT_EDITMSG、rebase-* …),而资源管理器的 fs watch 只看工作区根内已展开的目录:工作区是仓库子目录
//(git 目录在根外)、或 Linux 上非递归 watch 且 `.git` 不展开时都收不到。git:status 成功后由 git.ipc 对查询窗口挂上;
// 同一窗口换仓库即换掉旧的,非仓库 / 受限模式 / 关窗释放。变化经 notify 合并推送(git 一次操作会连写多个文件)。
// gitDir 取自 `rev-parse --absolute-git-dir`:链接的 worktree / 子模块(`.git` 是指向别处的文件)已解析成真实 git 目录。
// 监听建立失败 / 异步失效 → 静默放弃(只是少一个刷新来源,获焦 / 工作区内文件变化照常刷新),下次 status 成功再挂。
// BDD: src/__tests__/statusbar-git-branch/、src/__tests__/explorer-git-decorations/

/** 一次 git 操作连写多个文件(index.lock → index、HEAD、logs …):合并成一次推送。 */
export const GIT_DIR_CHANGE_COALESCE_MS = 100;

export interface GitDirWatcher {
  close(): void;
}

/** 非递归监听 dir 第一层;fileName 为变化项名字(未知 → undefined)。失效 → onError。 */
export type GitDirWatcherCreator = (
  dir: string,
  onChange: (fileName: string | undefined) => void,
  onError: () => void,
) => GitDirWatcher;

/** VSCode DotGitWatcher 同款过滤:index.lock(git 自己与 status 抢锁时的临时文件)、watchman fsmonitor 的 cookie 文件。 */
export function isIgnoredGitDirChange(fileName: string | undefined): boolean {
  return fileName === 'index.lock' || (fileName !== undefined && fileName.startsWith('.watchman-cookie-'));
}

export interface GitDirWatchRegistry {
  /** 本窗口当前仓库的 git 目录;与已挂的相同 → 不动,不同 → 换掉。 */
  ensure(windowId: number, gitDir: string): void;
  release(windowId: number): void;
}

export function createGitDirWatchRegistry(deps: {
  readonly create: GitDirWatcherCreator;
  readonly notify: (windowId: number) => void;
}): GitDirWatchRegistry {
  interface Entry {
    readonly gitDir: string;
    readonly watcher: GitDirWatcher;
    timer: ReturnType<typeof setTimeout> | undefined;
  }
  const entries = new Map<number, Entry>();

  const release = (windowId: number): void => {
    const e = entries.get(windowId);
    if (e === undefined) return;
    entries.delete(windowId);
    clearTimeout(e.timer);
    try {
      e.watcher.close();
    } catch {
      // 已失效的 watcher close 抛错无需处理
    }
  };

  return {
    ensure(windowId, gitDir) {
      if (gitDir === '') return;
      if (entries.get(windowId)?.gitDir === gitDir) return;
      release(windowId);
      const self: { entry?: Entry } = {};
      const onChange = (fileName: string | undefined): void => {
        const e = self.entry;
        if (e === undefined || entries.get(windowId) !== e || isIgnoredGitDirChange(fileName)) return;
        if (e.timer !== undefined) return;
        e.timer = setTimeout(() => {
          e.timer = undefined;
          if (entries.get(windowId) === e) deps.notify(windowId);
        }, GIT_DIR_CHANGE_COALESCE_MS);
      };
      const onError = (): void => {
        if (self.entry !== undefined && entries.get(windowId) === self.entry) release(windowId);
      };
      let watcher: GitDirWatcher;
      try {
        watcher = deps.create(gitDir, onChange, onError);
      } catch {
        return;
      }
      self.entry = { gitDir, watcher, timer: undefined };
      entries.set(windowId, self.entry);
    },
    release,
  };
}
