// 按窗口监听 git 目录(对齐 VSCode git 扩展 extensions/git/src/repository.ts 的 DotGitWatcher:watch(dotGit.path) 只看
// git 目录第一层,忽略 index.lock 与 watchman cookie)。commit / checkout / stash / merge / rebase 只改 git 目录(HEAD、index、
// ORIG_HEAD、MERGE_HEAD、COMMIT_EDITMSG、rebase-* …),而资源管理器的 fs watch 只看工作区根内已展开的目录:工作区是仓库子目录
//(git 目录在根外)、或 Linux 上非递归 watch 且 `.git` 不展开时都收不到。git:status 成功后由 git.ipc 对查询窗口挂上;
// 同一窗口换仓库即换掉旧的,非仓库 / 受限模式 / 关窗释放。变化经 notify 合并推送(git 一次操作会连写多个文件)。
// gitDir 取自 `rev-parse --absolute-git-dir`:链接的 worktree / 子模块(`.git` 是指向别处的文件)已解析成真实 git 目录。
// 监听建立失败 / 异步失效 → 静默放弃(只是少一个刷新来源,获焦 / 工作区内文件变化照常刷新),下次 status 成功再挂。
// 忽略规则:git 目录下 `info/exclude`,以及工作区是仓库子目录时仓库顶层到工作区根之间各级目录的 `.gitignore`(VSCode 监听整个
// 仓库工作树;这里只非递归看这几个目录、只认这两个文件名)。附加目录建立失败只少一处来源。
// BDD: src/__tests__/statusbar-git-branch/、src/__tests__/explorer-git-decorations/

import path from 'node:path';

/** 一次 git 操作连写多个文件(index.lock → index、HEAD、logs …):合并成一次推送。 */
export const GIT_DIR_CHANGE_COALESCE_MS = 100;

export interface GitDirWatcher {
  close(): void;
  /** 监听的目录已不是建立时那个(被删 / 删后重建:旧监听收不到新目录的变化,macOS 上也不报错)。缺省 = 不判。 */
  stale?(): boolean;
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
  /**
   * 本窗口当前仓库的 git 目录(另看其下 `info/exclude`)+ 仓库顶层到工作区根之间的各级目录(只看其中的 `.gitignore`;
   * 工作区是仓库子目录时,这些忽略规则在工作区 fs watch 之外);与已挂的相同 → 不动,不同 → 换掉。
   */
  ensure(windowId: number, gitDir: string, ignoreFileDirs?: readonly string[], commonDir?: string): void;
  release(windowId: number): void;
}

/** 名字未知(undefined)按有变化处理。 */
const named = (name: string) => (fileName: string | undefined): boolean => fileName === undefined || fileName === name;

export function createGitDirWatchRegistry(deps: {
  readonly create: GitDirWatcherCreator;
  readonly notify: (windowId: number) => void;
}): GitDirWatchRegistry {
  interface Entry {
    readonly key: string;
    readonly watchers: GitDirWatcher[];
    timer: ReturnType<typeof setTimeout> | undefined;
  }
  const entries = new Map<number, Entry>();

  const release = (windowId: number): void => {
    const e = entries.get(windowId);
    if (e === undefined) return;
    entries.delete(windowId);
    clearTimeout(e.timer);
    for (const w of e.watchers) {
      try {
        w.close();
      } catch {
        // 已失效的 watcher close 抛错无需处理
      }
    }
  };

  return {
    ensure(windowId, gitDir, ignoreFileDirs = [], commonDir = gitDir) {
      if (gitDir === '') return;
      const key = JSON.stringify([gitDir, commonDir, ...ignoreFileDirs]);
      const cur = entries.get(windowId);
      const remount = cur?.key === key;
      if (remount && !cur.watchers.some((w) => w.stale?.() === true)) return;
      release(windowId);
      const self: { entry?: Entry } = {};
      const onChange = (): void => {
        const e = self.entry;
        if (e === undefined || entries.get(windowId) !== e) return;
        if (e.timer !== undefined) return;
        e.timer = setTimeout(() => {
          e.timer = undefined;
          if (entries.get(windowId) === e) deps.notify(windowId);
        }, GIT_DIR_CHANGE_COALESCE_MS);
      };
      const onError = (): void => {
        if (self.entry !== undefined && entries.get(windowId) === self.entry) release(windowId);
      };
      const watch = (dir: string, relevant: (fileName: string | undefined) => boolean): GitDirWatcher =>
        deps.create(
          dir,
          (f) => {
            if (relevant(f)) onChange();
          },
          onError,
        );
      const watchers: GitDirWatcher[] = [];
      try {
        watchers.push(watch(gitDir, (f) => !isIgnoredGitDirChange(f)));
      } catch {
        return;
      }
      // `info/exclude` 在公共 git 目录(链接的 worktree 自己的 git 目录下没有 info/,git 读 `--git-path info/exclude` 即公共目录的)。
      // 附加目录建立失败 → 只少这一处来源
      const extra: [string, (f: string | undefined) => boolean][] = [
        [path.join(commonDir, 'info'), named('exclude')],
        ...ignoreFileDirs.map((d): [string, (f: string | undefined) => boolean] => [d, named('.gitignore')]),
      ];
      for (const [dir, relevant] of extra) {
        try {
          watchers.push(watch(dir, relevant));
        } catch {
          // 见上
        }
      }
      self.entry = { key, watchers, timer: undefined };
      entries.set(windowId, self.entry);
      // 同一仓库因目录被换而重挂:旧监听在失效期间漏掉的、以及 release 清掉的已排队推送,补推一次
      // 新监听建立后仍判失效(目录 inode 不稳定的文件系统)→ 不补推,否则 推送 → status → 重挂 → 推送 成环
      if (remount && !watchers.some((w) => w.stale?.() === true)) onChange();
    },
    release,
  };
}
