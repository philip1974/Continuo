# explorer-git-decorations(资源管理器 git 状态装饰 + 默认显示点文件)

对齐 VSCode 资源管理器:

- **点文件默认可见**:`explorer.showHiddenFiles` 默认 `true`(VSCode 不隐藏点文件,只按 `files.exclude` 排除)。固定排除集即
  `fs:list-dir` 默认 exclude(`LIST_DIR_DEFAULT_EXCLUDE`):VSCode `files.exclude` 默认的 `.git / .svn / .hg / CVS / .DS_Store /
  Thumbs.db`,另含 Continuo 既有的 `node_modules`(VSCode 只在 `search.exclude` 排除它)。设置只存 override:之前显式设为 `false`
  的用户保留该选择。Quick Open / 在文件中查找本来就列点文件、排除同一份基础集(`WORKSPACE_SCAN_EXCLUDE` 在其上追加构建产物)。
- **git 状态装饰**(VSCode git 扩展 FileDecorationProvider + GitIgnoreDecorationProvider):文件名按状态着色,右侧显示状态字母;
  文件夹继承子项颜色、不显示字母;`.gitignore` 命中项置灰。设置 `explorer.decorations.colors` / `explorer.decorations.badges`
  (默认都开,三语),两项都关时不再查询 git。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/shared/git-status.ts` | 通道 `git:status`、装饰种类、快照形状(跨进程) |
| `electron/main/services/git-status.service.ts` | 跑 `git rev-parse` + `git status --porcelain=v1 -z --ignored=matching --untracked-files=all`;解析;超时 / 输出上限 / 并发上限 / 同根合并 |
| `electron/main/ipc/git.ipc.ts` | safeHandle 接线;根取自发送窗口的工作区登记 |
| `src/panels/Explorer/git-decorations.ts` | 快照 → 每行装饰(文件夹继承、整目录未跟踪 / 忽略);颜色 class、文案 key |
| `src/panels/Explorer/hooks/useGitStatus.ts` | 窗口级共享数据源(资源管理器 / 编辑器 tab / 搜索共用,见 `editor-search-git-decorations/`):取快照与刷新(fs watch 广播 / 保存 / 窗口获焦,防抖 + 单飞;没有可见使用方期间只记脏) |
| `src/panels/Explorer/FileRow.tsx` / `FolderTree.tsx` | 名称颜色、徽标字母、悬浮提示与读屏文案 |
| `src/styles/theme.css` | `--md-git-*` 槽位(light / dark 各一套,取 VSCode `gitDecoration.*` 默认色,低对比的几个按 WCAG 调整)→ `text-git-*` |

## 行为

### 状态 → 装饰(`git-status-service.spec.ts` / `git-decorations.spec.ts`)

| porcelain XY | 种类 | 字母 |
|---|---|---|
| `?? ` | untracked | U |
| `!! ` | ignored(置灰) | 无 |
| `DD AU UD UA DU AA UU` | conflict | ! |
| 工作区侧 `M` / `T` / `D` / `A` / `R` | modified / modified / deleted / added / renamed | M / T / D / A / R |
| 仅暂存区侧 `M` / `T` / `A` / `D` / `R` / `C` | modified / modified / added / deleted / renamed / renamed | M / T / A / D / R / C |
| `.gitmodules` 登记的子模块(覆盖其记录) | submodule | S |

- 工作区侧优先于暂存区侧(`MM` → 工作区的 M);同一路径多条记录(如 `D ` + `??`)按 VSCode 收集顺序 index < untracked <
  working tree < merge 取后者
- 重命名 / 复制只装饰新路径;复制(`C`)单独成类 `copied`:字母 C、提示「Copied / 已复制 / 복사됨」(VSCode「Index Copied」;第 171 轮
  B 组,此前归 renamed 提示「已重命名」与字母不符),颜色与文件夹继承优先级同重命名
- 路径相对工作区根(工作区可以是仓库的子目录:按 `rev-parse --show-prefix` 去前缀,根外条目丢弃)
- 路径统一成 NFC 比较:main 解析时把 git 输出与前缀归一成 NFC(macOS `core.precomposeunicode` 默认开即输出 NFC;关掉的仓库输出磁盘原样,
  可能是 NFD),renderer 查询侧 `gitRelPath` 也归一成 NFC —— 磁盘上 NFD 的名字(如韩文文件名)的行 / tab / 搜索结果照常着色、显示字母
- 路径大小写按运行平台(同 `isCaseSensitiveFsRuntime`):macOS / Windows 索引键与查询键都折叠
  大小写 —— 磁盘名与 git 记录只差大小写(不敏感卷上改过名大小写,`core.ignorecase`)时文件、文件夹继承、整目录照常命中;Linux 精确匹配
  (第 227 轮 B 组,此前只做 NFC,磁盘 `readme.md` 对 git 的 `README.md` 无装饰;e2e `explorer-git-decorations.spec.ts`)。
  **刻意差异**:VSCode 精确匹配不显示(git 扩展 `extensions/git/src/decorationProvider.ts` 按 `uri.toString()` 查表,只差大小写时
  无装饰);Continuo 按 git `core.ignorecase` 语义折叠显示。
  快照带上仓库的 `core.ignorecase`(未设 = false)时按它决定是否折叠,不按平台:macOS 上的大小写敏感卷里(`core.ignorecase` 未设)
  只差大小写的另一个干净文件不再跟着标 U。
- 文件夹:颜色取子项中优先级最高者(冲突 > 修改 > 新增 > 重命名 / 复制 > 未跟踪);已删除、已忽略不向上传播;不显示字母
- 文件夹行自身就是 git 条目(git 当文件列出的指向目录的符号链接 `?? linkdir`、子模块)且没有子项冒泡
  → 同文件显示字母,悬浮提示与读屏带状态文案(VSCode `decorationsService.getDecoration`:非 containsChildren 用文字徽标与装饰
  tooltip;第 299 轮 B 组,此前只着色)。自身有条目但子项也冒泡 → 仍只着色无字母、无文案(VSCode 换成气泡)。
  整目录条目(带尾斜杠的 `?? dir/` 嵌套仓库、`!! dir/`)命中目录自身只着色、无字母无文案(VSCode 资源 URI 保留尾斜杠,与文件夹
  URI 不匹配;第 300 轮 A1 回到第 116 轮登记,b04d7b72 曾给嵌套仓库加了 U 与「未跟踪」)
- 子模块(第 300 轮 A1,此前有新提交的子模块显示 M /「已修改」):main 在 status 之后读仓库顶层 `.gitmodules`
  (`git config --file <顶层>/.gitmodules -z --get-regexp '^submodule\..*\.(path|url)$'`,只认同时有 path 与 url 的节;读不到 → 无子模块,
  不影响本轮)→ 工作区根内每个子模块一条 `submodule` / `S`,覆盖其 status 记录(` M sub`),未修改的子模块同样显示 —— 子模块色
  `text-git-submodule`(VSCode `gitDecoration.submoduleResourceForeground`)+ 字母 S +「子模块 / Submodule / 서브모듈」;不向祖先传播
  (VSCode `collectSubmoduleDecorationData` 最后执行,覆盖为 `{ badge: 'S', tooltip: 'Submodule' }`,无 propagate)
- 路径分隔符:反斜杠只在 Windows 当分隔符换成 `/`;macOS / Linux 上是文件名里的普通字符(git 输出原样,main 解析不转换),
  查询键保留原样 —— 根下的 `a\b.ts` 不会挂上 `a/b.ts` 的装饰,未跟踪的 `n\m.ts` 照常 U(资源管理器、tab、搜索共用;第 299 轮 B 组)
- 未跟踪文件用 `--untracked-files=all`(VSCode 默认 `-uall`)逐个列出:未跟踪目录的颜色只由其下文件向上传播 —— 含文件的子目录着色,
  空目录(其下没有文件)不着色
- 嵌套仓库(未跟踪目录里有自己的 `.git`):git 不进入,只出一条 `?? dir/` → 只给该目录本身着色(未跟踪色,无字母无文案)、
  颜色向祖先传播,不向下展开 ——
  其内已在嵌套仓库提交的文件不标 U(此前 `-unormal` + 向下展开把它们全标成 U)
- 整个目录被忽略(`!! dir/`)→ 目录及其下各项置灰

### 安全与资源(`git-status-service.spec.ts`)

- 只读:`GIT_OPTIONAL_LOCKS=0`(不写 index、不抢 `index.lock`);剥离宿主机密与改读别处仓库的 `GIT_*`;强制 `core.fsmonitor=false`;
  禁止一切传输;execFile + 参数数组(不经 shell)
- 打开不可信文件夹不执行其自带配置里的外部程序(`git-status-untrusted-repo.spec.ts`,真实 git + 写标记文件的探针):
  先 `git config --list --show-scope -z --name-only` 枚举仓库作用域(local / worktree,含其 include)定义的 filter 驱动名,
  每个都以命令行作用域(`GIT_CONFIG_KEY_n`,名字可含 `=` `.`)置空 `clean / smudge / process` 并 `required=false`;
  `--ignore-submodules=dirty` 不进子模块跑 status(子模块 config 里的驱动名枚举不到);hook 不执行(不写 index)。
  git < 2.26 不认 `--show-scope`(Ubuntu 20.04 自带 2.25)→ 改为分别列 `--local --includes` 与 `--worktree --includes` 的键(此前
  整个查询失败,装饰与状态栏分支全不显示)。只在 git 不认选项(退出码 129)时改列;超时 / 输出超限(仓库内容可造成)照样失败;
  `--worktree` 只在仓库 config 本身(不经 include,同 git)里 `extensions.worktreeConfig` 为真时才列(没开时 git 不读 config.worktree;有链接的 worktree 时它报错 128,
  曾把这类仓库判失败),且只容忍 129(git < 2.20 不读 config.worktree)。读配置失败 → 本轮失败(fail-closed,不跑 status)。用户 / 系统级 filter(如 git-lfs)照常运行
- cwd 只能是发送窗口已登记的工作区根:IPC 入参 `{ root }` 是 renderer 期望的根,只用来比对 —— 与登记根不符(换根后
  `window:notify-root` 尚未到达、或从「未打开文件夹」首次打开登记还没到)→ `GIT_STATUS_STALE`,不跑 git;renderer 不能指定目录
- macOS 上 PATH 中的 git 是 `/usr/bin/git` 时先跑 `xcode-select -p`(`electron/main/lib/git-command.ts`,VSCode `findGitDarwin`;
  进程内只探测一次):未装命令行开发者工具 → git 不可用,不执行会弹系统安装框的占位 git,按「未装 git」处理;插件 SDK 读 git 对象、
  插件 git URL 安装共用同一解析,走各自既有失败路径(`git-unavailable-darwin.spec.ts`;解析见 `electron/main/__tests__/git-command.test.ts`;
  第 227 轮 B 组。同 VSCode 只把退出码 2 判为未装,探测其它失败照常用 git)
- 非仓库 / 未装 git(`rev-parse` 失败或不在工作树内)/ 受限模式 → `null`(静默,清空装饰与分支项);单条命令超时 10s、输出上限 32MiB、
  条目上限 100k
- 是仓库但本轮失败(读配置 / status 出错、超时,如 `.git/index` 暂时读不了)→ `GIT_STATUS_FAILED`:renderer 保留上一份装饰与 HEAD,
  main 照常监听 git 目录,恢复后下次触发即刷新(VSCode git 扩展 status 失败不动已有资源与 HEAD;第 171 轮 B 组,此前与非仓库同为
  `null`,一次失败即清空全部装饰与分支项)。status 输出超限(每次都会超)→ 本轮无装饰(第 116 轮登记),HEAD 另用
  `symbolic-ref --short -q HEAD`(detached → `rev-parse` 短 SHA / 变基标注)单独读,分支项照常显示。status 失败(超时等)同样单独读 HEAD,
  读到即随 failed 带上(`{ failed, head }`):renderer 只更新分支项、装饰保留上一份(第 320 轮 B 组)
- 工作区是仓库子目录:rev-parse 另带 `--show-toplevel`,快照(仅 main 内部)带上仓库顶层到工作区根之间的各级目录,供 git 目录监听
  看其中的 `.gitignore`(改仓库根的 `.gitignore` 刷新装饰;第 320 轮 B 组,见 `statusbar-git-branch/`)
- 全局并发上限 2;同一根至多一次在跑 + 一次排队,排队期间的请求合并到排队那次

### 刷新(`use-git-status.spec.tsx`)

- 挂载 / 换根时取一次;根变了旧快照立即不再使用,迟到的旧根结果丢弃
- 换根后 main 回 STALE(资源管理器的 effect 先于 App 推 notify-root)→ 每 100ms 重试,至多 30 次;登记到达后装饰随即出现,
  不必等窗口获焦或文件变化;卸载 / 换根后不再重试
- 仓库 git 目录变化(main 监听推 `git:repo-changed`,VSCode `DotGitWatcher`;commit / checkout / stash 只改 `.git`,工作区是仓库子目录
  或 Linux 非递归 watch 时根内 fs 广播收不到;见 `statusbar-git-branch/` 的 `git-dir-watch.spec.ts`)、
  工作区根内的 `fs:dir-changed`(含仅内容变化)、编辑器保存、窗口获焦(主窗或任一 popout 子窗;VSCode git 扩展的
  `window.onDidChangeWindowState` 来自 `hostService.onDidChangeFocus`,含辅助窗口)→ 防抖 300ms(持续变化下至多每 2s)刷新;根外变化忽略
- 在途时再触发只补跑一次
- 侧栏隐藏期间(且没有别的可见使用方,如编辑器 tab 栏)不查询,只记脏;再次显示时补一次
- 装饰两项设置都关 → 不查询

### 渲染(`file-row-git.spec.tsx`)

- 文件:名称 `text-git-<kind>`;右侧字母(与名称同色,`aria-hidden`);读屏与悬浮提示带状态文案(「已修改」等,VSCode 装饰 tooltip)
- 文件夹:只着色,无字母、无文案;自身是条目的文件夹(见上)同文件:字母 + 文案(`badges` 关时文案仍在);忽略项:只置灰,无文案
- `explorer.decorations.colors=false` → 名称不着色(字母仍在);`explorer.decorations.badges=false` → 无字母(颜色仍在)
- 插件装饰的 textColor 仍覆盖名称颜色(内联 style)
- 切换界面语言后,已显示的行(memo、props 不变)的 git 状态 / 符号链接悬浮提示与读屏文字随之换成新语言(行订阅语言;
  e2e `tests/e2e/explorer-row-locale-switch.spec.ts`:ko → en 后行 title 为英文)

### 点文件默认可见(`hidden-files-default.spec.ts`)

- `explorer.showHiddenFiles` 默认 `true`;排除集与 VSCode `files.exclude` 默认一致(外加 `node_modules`)
- 已存的显式 `false` 仍生效

## 与 VSCode 的差异

- 文件夹继承颜色时不画 VSCode 的圆点徽标(codicon `circle-filled`),只着色
- 不区分暂存区修改与工作区修改的颜色(VSCode 两个槽位默认同色);重命名 / 复制与未跟踪同色(VSCode 默认同值)
- 子模块内部未提交的改动不反映到子模块目录(`--ignore-submodules=dirty`,只看记录的提交是否变化;子模块本身照 VSCode 显示 S)
- 仓库自带的 filter 被置空:stat 变化(如 touch)的受其影响的文件按原始内容与 index 比较,可能显示为已修改。VSCode 对未信任的
  工作区(受限模式)干脆不跑 git;这里仍显示装饰,但不执行任何仓库提供的程序
- 嵌套仓库只装饰目录本身,不像 VSCode 那样把它作为另一仓库单独扫描、装饰其内文件(其内无装饰)

## e2e

`tests/e2e/explorer-git-decorations.spec.ts`:点文件默认可见、`.git` 不可见;临时 git 仓库里改文件出现 M、新文件出现 U、
忽略项置灰、文件夹继承颜色;关掉设置后装饰消失;不触发窗口获焦地换根(打开最近 → 子目录 / 另一仓库)后装饰出现;
POSIX 文件名含反斜杠时装饰不挂错(资源管理器 + tab);指向目录的未跟踪符号链接行显示 U 与「未跟踪」提示、有新提交的子模块行
显示 S 与「子模块」提示、嵌套仓库行只着色无字母无提示。
- 工作区是仓库子目录时，跨工作区边界的暂存区重命名(`git mv` 进 / 出工作区)新路径显示 R、旧路径不装饰(同 VSCode 在仓库顶层跑 status)。
  status 带 pathspec 会把它拆成 A / D:此时另跑一次不带 pathspec 的 `diff --cached --name-status -M` 拼回(只在有暂存区新增 / 删除时)。

- `rev-parse` 的**瞬时失败**(超时被杀 / 起不了进程 EAGAIN·EMFILE·ENFILE·ENOMEM / 输出超限)不是「非仓库」:回 failed(保留上一份装饰与分支项,git 目录监听不动)。只有 git 正常退出报不是仓库、或未装 git 才是 null(边界审计第 129 轮;此前一次超时就清空全部装饰与分支项并释放监听)。
- `linux-unicode-normalization-distinct.spec.ts`(边界审计第 260 轮):Linux / Windows 上只差 Unicode 规范化的两个名字是不同文件 → git 装饰
  各查各的(NFC 归一只在 macOS,main 解析与 renderer 查询同口径;VSCode 按 URI 精确查表)。
