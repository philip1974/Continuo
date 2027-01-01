// 资源管理器 git 状态装饰(对齐 VSCode git 扩展的 FileDecorationProvider + GitIgnoreDecorationProvider)的跨进程契约。
// 纯类型 / 常量,无 node 依赖:main(git-status.service / git.ipc)、preload、renderer 共用。
// BDD: src/__tests__/explorer-git-decorations/

export const GIT_CHANNELS = {
  /**
   * renderer → main(invoke,入参 `{ root }` = renderer 当前的工作区根):取本窗口工作区根的 git 状态;非仓库 / 未装 git → null;
   * 是仓库但本轮查询失败 → GIT_STATUS_FAILED(renderer 保留上一份);
   * root 与本窗口登记的根不符(换根后 window:notify-root 尚未到达)→ GIT_STATUS_STALE(renderer 稍后重试)。
   * git 的 cwd 只用 main 登记的根,入参只用于比对,renderer 不能借此指定任意目录。
   */
  STATUS: 'git:status',
  /**
   * main → renderer event(无 payload,只推给查询过 git:status 的那个窗口):本窗口仓库的 git 目录第一层变了(commit / checkout /
   * stash … 只改 `.git`,工作区 fs watch 看不到;VSCode DotGitWatcher)→ renderer 刷新 git 状态。
   */
  REPO_CHANGED: 'git:repo-changed',
} as const;

/**
 * 装饰种类(VSCode Status → 颜色槽):
 * modified = M / T(工作区或暂存区修改、类型变化);added = A(暂存新增 / intent-to-add);
 * renamed = R(重命名);copied = C(复制,VSCode「Index Copied」,颜色同重命名);untracked = U;deleted = D;
 * conflict = !(七种合并冲突);ignored = .gitignore 命中;submodule = S(.gitmodules 登记的子模块,覆盖其 status 记录、不向上传播;
 * VSCode collectSubmoduleDecorationData)。
 */
export type GitStatusKind =
  | 'modified'
  | 'added'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'deleted'
  | 'conflict'
  | 'ignored'
  | 'submodule';

/**
 * 一条状态:[相对工作区根的路径(`/` 分隔;目录以 `/` 结尾,表示整个目录未跟踪 / 被忽略), 种类, 徽标字母]。
 * 字母随种类之外还区分 M / T、R / C(VSCode 同款),故单独带上;ignored 无字母(空串)。
 */
export type GitStatusEntry = readonly [path: string, kind: GitStatusKind, letter: string];

/**
 * 当前 HEAD(状态栏分支项;VSCode git 扩展 Repository.headLabel 的名称部分):在分支上(含尚无提交的分支)→ 分支名;
 * detached HEAD → 提交 SHA 前 8 位(VSCode `HEAD.commit.substr(0, 8)`)。BDD: src/__tests__/statusbar-git-branch/
 */
export interface GitHead {
  readonly name: string;
  readonly detached: boolean;
  /** 变基进行中(VSCode 状态栏「(Rebasing)」);name 为变基前所在分支(取不到时为短 SHA,detached)。 */
  readonly rebasing?: boolean;
}

export interface GitStatusSnapshot {
  /** 本次查询所用的工作区根(renderer 据此丢弃根已切换后迟到的结果)。 */
  readonly root: string;
  readonly entries: readonly GitStatusEntry[];
  /** 取不到(status 无分支头、detached 时读不到 SHA)→ null。 */
  readonly head: GitHead | null;
  /**
   * 仓库的 core.ignorecase(git 按它判定只差大小写的路径是否同一个;init / clone 时按卷探测写入)。装饰查表随它决定是否折叠
   * 大小写;缺省 → 按平台。
   */
  readonly ignoreCase?: boolean;
}

/** 期望的根与本窗口登记的根不符:不跑 git,renderer 稍后重试。 */
export const GIT_STATUS_STALE = { stale: true } as const;
export type GitStatusStale = typeof GIT_STATUS_STALE;

/**
 * 是仓库,但本轮查询失败(status / 读配置出错、超时;如 index 暂时读不了):renderer 保留上一份装饰与 HEAD,下次触发再查
 *(VSCode git 扩展 status 失败时不动已有资源与 HEAD)。与 null(非仓库 / 受限 / 未装 git → 清空)区分。
 */
export const GIT_STATUS_FAILED = { failed: true } as const;
/** status 失败(如超时)但 HEAD 单独读到 → 带 head:renderer 只更新分支项(VSCode 单独 getHEADRef),装饰仍保留上一份。 */
export interface GitStatusFailed {
  readonly failed: true;
  readonly head?: GitHead;
}

export type GitStatusResult = GitStatusSnapshot | null | GitStatusStale | GitStatusFailed;
