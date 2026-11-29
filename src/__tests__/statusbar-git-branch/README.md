# statusbar-git-branch(状态栏当前分支项)

对齐 VSCode git 扩展的 `CheckoutStatusBar`(`extensions/git/src/statusbar.ts`)与 `Repository.headLabel` / `headShortName`
(`extensions/git/src/repository.ts`):状态栏左侧显示「图标 + 当前 HEAD 名称」。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/services/git-status.service.ts` | `git status --porcelain=v1 --branch -z`:首条 `## …` 分支头 → `head`;detached 时先看是否在变基(`rev-parse --absolute-git-dir` 下的 `rebase-merge` / `rebase-apply`),再跑 `rev-parse --verify --quiet HEAD` 取前 8 位 |
| `electron/shared/git-status.ts` | 快照 `head: { name, detached, rebasing? } \| null` |
| `src/panels/Explorer/hooks/useGitStatus.ts` | `useGitHead(root, visible)`:与资源管理器 / tab / 搜索装饰共用同一数据源与刷新链路 |
| `src/shell/StatusBar.tsx` | `GitBranchItem`(工作区名之后) |

## 行为

- 在分支上(含尚无提交的分支:`## No commits yet on X` / 旧版 git `## Initial commit on X`)→ 分支名,git-branch 图标。
  分支头按 git `wt_shortstatus_print_tracking` 的形态解析:先去掉 ` [ahead N]` / ` [behind N]` / ` [ahead N, behind M]` / ` [gone]`
  与 `...<上游>`,再认「尚无提交」前缀 —— 克隆空仓库的 `## No commits yet on main...origin/main [gone]` 显示 `main`(此前误取「No」)
- 变基进行中(VSCode `Repository.getRebaseCommit`:git 目录下有 `rebase-merge` / `rebase-apply`;链接的 worktree / 子模块看它们自己的
  git 目录)→ 名称后追加「(Rebasing)」/「（变基中）」/「(리베이스 중)」(VSCode `CheckoutStatusBar`:`${headLabel} (Rebasing)`),
  名称取变基前所在的分支(`head-name` 的 `refs/heads/<分支>`,读取至多 1 KB),图标 git-branch;从 detached HEAD 开始的变基 → 短 SHA +
  标注;变基结束 / 中止 → 恢复
- detached HEAD → 提交 SHA 前 8 位(VSCode `HEAD.commit.substr(0, 8)`),git-commit 图标;读不到 SHA → 不显示(装饰照常)
- 非 git 目录 / 未装 git / 失败 / 受限模式(不受信任的工作区,main 不跑 git 回 null)/ 未打开文件夹 → 不显示
- 工作区是仓库子目录 → 显示该仓库的分支(同装饰的快照逻辑)
- 更新:与装饰同一刷新链路 —— 切分支改写 `.git/HEAD` → 根内 fs 变化广播 → 防抖 300ms 刷新;窗口获焦 / 保存 / 信任变化同样刷新
- 可访问性:aria-label / title 三语「Git branch: main」/「Git 分支：main」/「Git 분기: main」,detached「Git commit (detached HEAD): …」;
  照 VSCode 状态栏项 `role=button`(VSCode 无命令的项也是),接入状态栏 roving 工具栏(方向键 / Home / End 可达);图标 `aria-hidden`
- 窄窗口:最长 240px 截断,状态栏容器 < sm 时隐藏

## 刻意差异

- 只读:不提供点击切换分支(VSCode 点击 = `git.checkout` 选择器)
- 不显示 VSCode headLabel 的 `*` / `+` / `!` 后缀(未暂存 / 已暂存 / 合并中 / 变基中)、同步(ahead / behind)项;合并进行中 VSCode
  只换图标(`git-branch-conflicts`)与加 `!`,不加文字,这里不做标注
- 变基中显示变基前的分支名(VSCode 此时 HEAD 已 detached,显示提交前 8 位 + 「(Rebasing)」):分支名更能说明在给哪个分支变基
- 标签检出(VSCode `$(tag)` + 标签名)按 detached 显示短 SHA

## 规范

- `git-head-service.spec.ts`:分支头解析(全部形态)、`--branch` 参数、detached 补 SHA、真实仓库(无提交 / 克隆空仓库 / 切分支 / detached /
  变基中:merge 与 apply 后端、链接的 worktree、从 detached 开始 / 非仓库)
- `statusbar-git-branch.spec.tsx`:显示 / detached / 变基中(三语)/ 不显示 / 刷新后更新(含进入 / 结束变基)/ 三语 / roving
- e2e:`tests/e2e/statusbar-git-branch.spec.ts`
