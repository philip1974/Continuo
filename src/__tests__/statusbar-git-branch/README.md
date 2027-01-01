# statusbar-git-branch(状态栏当前分支项)

对齐 VSCode git 扩展的 `CheckoutStatusBar`(`extensions/git/src/statusbar.ts`)与 `Repository.headLabel` / `headShortName`
(`extensions/git/src/repository.ts`):状态栏左侧显示「图标 + 当前 HEAD 名称」。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/services/git-status.service.ts` | `git status --porcelain=v1 --branch -z`:首条 `## …` 分支头 → `head`;detached 时先看是否在变基(`rev-parse --absolute-git-dir` 下的 `rebase-merge` / `rebase-apply`),再跑 `rev-parse --verify --quiet HEAD` 取前 8 位 |
| `electron/shared/git-status.ts` | 快照 `head: { name, detached, rebasing? } \| null` |
| `electron/main/services/git-dir-watch.service.ts` / `electron/main/ipc/git.ipc.ts` | 按窗口监听仓库 git 目录,变化推 `git:repo-changed` |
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
- 非 git 目录 / 未装 git / 受限模式(不受信任的工作区,main 不跑 git 回 null)/ 未打开文件夹 → 不显示
- 是仓库但某轮 status 失败(超时、`.git/index` 暂时读不了)→ 保留上一次的分支项(与装饰一起,`GIT_STATUS_FAILED`);status 输出超限
  → HEAD 用 `symbolic-ref --short -q HEAD` 单独读,照常显示(第 171 轮 B 组;e2e:chmod 000 `.git/index` 后分支与装饰仍在,恢复后刷新)。
  status 失败(如超过 10s 被杀)时同样单独读 HEAD,读到即随 failed 带上、更新分支项(装饰仍保留上一份;VSCode 单独 `getHEADRef`)——
  第 320 轮 B 组:此前每次都超时的慢仓库分支项永远不出现(e2e:应用进程 PATH 前置 status 前 sleep 12s 的假 git,超时后分支项出现)
- 工作区是仓库子目录 → 显示该仓库的分支(同装饰的快照逻辑)
- 更新:与装饰同一刷新链路 —— 切分支改写 `.git/HEAD` → main 的 git 目录监听推 `git:repo-changed` → 防抖 300ms 刷新;
  窗口获焦 / 保存 / 信任变化 / 根内 fs 变化同样刷新
- git 目录监听(`electron/main/services/git-dir-watch.service.ts`,VSCode `extensions/git/src/repository.ts` 的 `DotGitWatcher`):
  `git:status` 成功后 main 对发起查询的窗口非递归监听仓库 git 目录第一层(`rev-parse --absolute-git-dir`:HEAD / index / ORIG_HEAD /
  MERGE_HEAD / COMMIT_EDITMSG / rebase-* …;链接的 worktree / 子模块是它们自己的 git 目录),忽略 `index.lock` 与 watchman cookie;
  一次操作连写多个文件合并成一次推送(100ms)。工作区是仓库子目录(`.git` 在根外)、Linux 上非递归 fs watch 且 `.git` 不展开时,
  commit / checkout / stash 只改 git 目录也能刷新(此前只有获焦或工作区内文件变化才刷新,Continuo 自带终端里执行不触发获焦)。
  同一窗口换仓库换监听;本轮失败(仍是仓库)照常挂 / 保留;非仓库 / 受限模式(status 回 null)/ 关窗释放;只认本窗口最近一次、且返回时根未变的查询 —— 换根后旧根
  慢查询迟到的成功 / 失败(以及同根更早发出的查询)不把监听换回旧仓库或释放掉;建立失败 / 失效静默降级为其余刷新来源,下次 status 成功再挂;
  「最近一次查询」的记录在查询结束时清掉(含抛错 / 返回时根已变 / 窗口已关),不随窗口累积
  (`git-dir-watch.spec.ts`,含真实仓库:子目录工作区 commit -am / checkout -b 各触发推送)
- 忽略规则文件(第 320 轮 B 组):同一监听另非递归看 git 目录下 `info/`(只认 `exclude`),以及工作区是仓库子目录时仓库顶层
  (`rev-parse --show-toplevel`)到工作区根之间(不含工作区根)各级目录(只认 `.gitignore`;名字未知按有变化)。VSCode 监听整个仓库工作树,
  这里只看这几个目录、这两个文件名;附加目录建立失败(如链接的 worktree 的 git 目录下无 `info/`)只少这一处来源
  (`git-dir-watch.spec.ts`,含真实仓库:子目录工作区改仓库根 `.gitignore` 触发推送;e2e:`sub/junk.log` 由 U 变为忽略置灰)
- 可访问性:aria-label / title 三语「Git branch: main」/「Git 分支：main」/「Git 분기: main」,detached「Git commit (detached HEAD): …」;
  照 VSCode 状态栏项 `role=button`(VSCode 无命令的项也是),接入状态栏 roving 工具栏(方向键 / Home / End 可达);图标 `aria-hidden`
- 无动作不给可点击反馈:标 `data-disabled`(VSCode `statusbarItem.ts` 无命令项挂 `.disabled`,`statusbarpart.css` `a.disabled` →
  `cursor: default`,悬停底色与 HC 虚线框只给 `a:hover:not(.disabled)`)→ 箭头光标、HC 悬停不画虚线框;仍是 `role=button`、仍在
  roving 里(不用 `aria-disabled`:VSCode 不标,且会被 roving 排除)
- 窄窗口:最长 240px 截断,状态栏容器 < sm 时隐藏;左组放不下时整项换到看不见的第二行(不裁成半截,见 `status-bar`「窄宽不折行」)

## 刻意差异

- 只读:不提供点击切换分支(VSCode 点击 = `git.checkout` 选择器)
- 不显示 VSCode headLabel 的 `*` / `+` / `!` 后缀(未暂存 / 已暂存 / 合并中 / 变基中)、同步(ahead / behind)项;合并进行中 VSCode
  只换图标(`git-branch-conflicts`)与加 `!`,不加文字,这里不做标注
- 变基中显示变基前的分支名(VSCode 此时 HEAD 已 detached,显示提交前 8 位 + 「(Rebasing)」):分支名更能说明在给哪个分支变基
- 标签检出(VSCode `$(tag)` + 标签名)按 detached 显示短 SHA

## 规范

- `git-head-service.spec.ts`:分支头解析(全部形态)、`--branch` 参数、detached 补 SHA、真实仓库(无提交 / 克隆空仓库 / 切分支 / detached /
  变基中:merge 与 apply 后端、链接的 worktree、从 detached 开始 / 非仓库)
- `statusbar-git-branch.spec.tsx`:显示 / detached / 变基中(三语)/ 不显示 / 刷新后更新(含进入 / 结束变基)/ 三语 / 无动作不命中手形与 HC 悬停框 / roving
- `git-dir-watch.spec.ts`:git 目录监听(合并推送、过滤、换仓库 / 释放 / 失败降级、status 结果 → 挂 / 放、真实仓库子目录工作区)
- e2e:`tests/e2e/statusbar-git-branch.spec.ts`
- 分支名同文件名显示(git 接受双向控制字符,分支可来自远端):控制 / 双向字符以 `\uFFFD` 示出,ZWJ / ZWNJ 保留,不截断;此前 RLO 把「(Rebasing)」后缀一起反转。
- 链接的 worktree:`info/exclude` 在公共 git 目录(`rev-parse --git-common-dir`,即 git 读的 `--git-path info/exclude`),
  监听看公共目录下的 `info/`。此前看 worktree 自己 git 目录下的 `info/`(不存在，建立失败被吞),改 exclude 后装饰不刷新。

- 变基分支名的读取(第 148 轮):`<gitDir>/rebase-*/head-name` 受工作区内容控制,以非阻塞方式打开并确认是普通文件(是 FIFO 时阻塞式 open 永不返回,占住线程池线程与 git 状态的并发名额);不是普通文件 → 当取不到。

- git 目录被删后重建(同一路径,第 149 轮):旧监听停在已删除的目录上(macOS 上既不报错也收不到新目录的变化),下次 status 成功再 ensure 时按目录身份(inode)发现并换掉。删除本身不保证推送(少一个刷新来源,获焦 / 工作区内文件变化照常刷新)。

- 因目录被换而重挂监听时补推一次(第 150 轮):旧监听失效期间漏掉的变化、以及重挂时被清掉的已排队推送,不丢。

- 补推的前提(第 151 轮):重挂后的新监听不再判失效才补推;否则(目录 inode 不稳定的文件系统)推送 → status → 重挂 → 推送 会成环。
