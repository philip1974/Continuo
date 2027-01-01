# quick-open(⌘P 文件模糊搜索)

行为契约:**VSCode 同款 Quick Open** — 全局 ⌘P 触发,工作区文件
模糊搜索,Enter 打开 Editor。

> ⌘P 占用变更:之前 ⌘P=CommandPalette,现 ⌘P=QuickOpen / ⌘⇧P=
> CommandPalette(对齐 VSCode)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/quick-open/store.ts` | useQuickOpenStore — isOpen / query / selectedIndex / results / loading |
| `src/plugins/quick-open/walk-files.ts` | walkWorkspaceFiles 纯函数:listDir + 过滤 + slice maxFiles |
| `src/plugins/quick-open/QuickOpenModal.tsx` | UI 仿 CommandPalette |
| `src/plugins/quick-open/useQuickOpenHotkey.ts` | ⌘P 全局打开 |

## 关键行为

### Store(同 CommandPalette 风格 + results / loading)

- `open()` reset query + selectedIndex,设 isOpen=true
- `close()` 仅 isOpen=false(query / results 保留 — 短期内重开秒响应)
- `setQuery(q)` 更新查询,reset selectedIndex 为 0
- `moveSelection(delta, max)` 循环
- `setResults(files, root)` walk 完成后 store(root 必填,绑定结果归属的 workspace)
- `setLoading(b)` walk 期间 spinner

### walkWorkspaceFiles(纯函数)

接受:
```ts
{
  rootPath: string;          // workspace 根
  listDir: (path, opts) => Promise<{ ok: true, data: FileEntry[] } | IpcFail>;
  maxFiles?: number;         // 默认 QUICK_OPEN_MAX_FILES(50000)
  extraExclude?: string[];   // 额外 ignore basename
}
```

行为:
- 调 `listDir(rootPath, { maxDepth: LIST_DIR_UNLIMITED_DEPTH(不限深度;此前 32 层硬上限,嵌套更深的文件不进候选且无提示), exclude: [默认 + extraExclude] })`
  —— 对齐 VSCode「搜全工作区」(无业务深度限制,只受排除规则与结果数上限约束)。此前写死 8 层:8 层目录下的
  文件(截图审计里 `packages/core/src/internal/utils/very/deep/nested/<长文件名>.ts`)根本不进候选,搜「ts」只出浅层
  a.ts / b.ts。模糊匹配与结果数上限都不是原因(见 walk-files.spec.ts「深层目录(真实 listDir)」)
- 候选上限 `QUICK_OPEN_MAX_FILES` = 50000(与「在文件中查找」的 `SEARCH_MAX_FILES` 同值;VSCode Quick Open 候选不截断、
  只截断结果数)。此前 5000 + list-dir 深度优先边读边下钻:2 万文件工作区(huge/ 下 2 万)⌘P 输 `file-0`,根下 file-0.ts、
  src/a.ts 都进不了候选(第二十四轮)。list-dir 现在**本层条目读完再下钻子目录**:仍超上限而截断时,目录自身的文件先于
  其子目录入选(根下文件不被大子目录挤掉)。实测 2.1 万文件:main 侧 list-dir 约 75ms、结果约 4MB(见 walk-files.spec.ts
  「大工作区(真实 listDir)」)
- 新建文件:每次打开 ⌘P 重新扫描(扫描期间先显示上次列表),新文件在下一次打开时出现
- 默认 extraExclude:`dist / out / build / .next / .nuxt / .cache / .vite`
  (listDir 内置已排:`.git / .svn / .hg / node_modules / .DS_Store / Thumbs.db`)
- 过滤 isDirectory=false(只要文件,不要目录)
- 跟随符号链接(`followSymlinks: true`,VSCode Quick Open 走 ripgrep、search.followSymlinks 默认开 = `--follow`;与「在文件中查找」
  同一 list-dir 实现):链接目录下钻、其下文件按链接路径列出(链接目录本身按目录不列);链接到文件的照常列为文件;悬空 / 读不了目标的
  链接不列;环检测(链接目标已在遍历栈上或是当前目录的真实祖先 → 不下钻)、maxFiles 与总条目上限沿用(walk-files.spec.ts
  「跟随符号链接」,入参经 fs:scan-files schema;e2e `quick-open-symlinks.spec.ts`)
  - 候选名额先给工作区自身(不经链接到达)的文件:整棵真实树扫完,再按发现顺序下钻其中的链接目录,只用剩余名额(链接子树内的链接
    就地下钻)—— 经链接可达的文件再多也不会挤掉工作区自己的文件(含更深层的)。只在同层把真实目录排在链接前不够:先下钻的真实目录里的
    链接仍会挤掉其后真实目录的深层文件。VSCode 的 ripgrep 不预扫候选、无此问题。到上限的提示沿用「只搜索了前 N 个文件」
    (walk-files.spec.ts「达到上限时工作区自身文件全部在候选内」「深层真实目录的文件不被…挤掉」;e2e 链接扇出约 10 万个路径)
- `relPathLower` 用 `toLowerSameLength`(与 relPath 逐码元对齐,'İ' → 'i'),打分 / 高亮按原串下标读取(见 quick-open-fuzzy-score)
- slice(0, maxFiles)防卡死;截断时 Modal 显示「只搜索了前 N 个文件」(有结果与无匹配都显示,见 quick-open-modal)
- listDir 失败 → 返 `{ ok: false, code, message }`
- root 不存在 → fail
- 空 workspace → 返空数组(ok)

### QuickOpenModal UI

- Modal 仿 CommandPalette 形态(560px 宽,Input + 列表)
- 列表项显示:文件名 加粗 + 相对路径(rootPath 截掉)灰色
- 空 query → 显示全部(按相对路径排序);有 query → fuzzyFilter
- 选中 Enter → 调 openFileByPath(absolutePath, deps),关闭 Modal
- 空 results(query 无匹配 / workspace 空) → "未找到文件" 空态
- loading=true → "扫描中…" spinner
- workspaceRoot 为 null(未打开 workspace)→ "请先打开工作区" 空态

### Hotkey ⌘P / Ctrl+P

- mac 只认 ⌘P(Ctrl+P 留给终端的 Control 序列);其它平台只认 Ctrl+P

- 已 open 再按 → 不关闭(VSCode 同):文件模式下 ⌘P / ⇧⌘P = 快速导航选中下一 / 上一项,松开 ⌘ 打开选中项(⌘P ⌘P 松手 = 上一个
  编辑器);`:` / `@` / `#` 模式下 ⌘P 切回文件搜索(保留前缀后的文字)。见 picker-shared 规则 10 / 16
- 不 open → open + 触发 walk(异步,先显空列表 + loading=true,完了
  setResults + loading=false)

## 不在本主题验证

- Modal 渲染细节(由 design Modal 自身保证)
- fuzzyFilter 算法(由 command-palette/fuzzy.spec 持有)
- openFileByPath(由 editor-file-actions 自身 spec 持有)
- listDir 后端行为(由 fs-* topic 持有)
- 全局快捷键 keydown 监听(由 command-hotkeys topic 模式参考,本 topic
  只测 store.open / close 行为契约)

- 忽略文件(`.gitignore` / `.ignore`)规则的回溯防护(第 149–152 轮定稿):忽略文件是工作区内容,带忽略规则的扫描在主进程同步匹配(卡住 = 所有窗口卡住),而规则被编成回溯正则,不命中时的耗时 ≈ 路径长度的「`*` 组数」次幂。按**结构**把单次匹配压到与一次 lstat 同量级,不计时:
  - 连续的、独占一段的 `**` 折叠成一个(语义不变;`a**/**/b`、`\**/**/x` 不动);
  - `*` 组数(`**` 算一组;字面量 `\*`、`[*]` 不计)一段内超过 2 或整条超过 3 的规则丢弃,当它不存在;
  - 简单规则(一段内至多 1 组、整条至多 2 组:`*.log`、`**/dist/**`、`node_modules/` …)对任何路径都判;其余规则只对短路径(相对该忽略文件:每段 ≤ 100 字符且全长 ≤ 256)判;
  - 条数上限(第 153 轮):每个路径要过每条规则,一个忽略文件至多 5000 条生效、其中非简单的至多 64 条,超出的丢弃;计数时转义与字符类当普通字符(此前删掉它们,`[a]*[a]*[a]*b` 被数成 1 组星号而绕过上限);字符类不跨 `/`、只有行首就是 `#` 才算注释(都照 ignore 包 / git;第 154 轮:此前 `[x/*a*…*b]` 与「前导空白 + `#`」的行绕过全部上限);
  - 以上只把单个路径的判定压到毫秒级。恶意仓库(几千条规则 × 几千个长文件名)的扫描总时长仍可到数秒甚至更久,扫描里忽略判定连续占用超过 16ms 就让出一次事件循环,主进程保持可响应(第 153 轮)。
  - 取舍:超限规则、以及非简单规则在长路径上不生效(本应忽略的文件会出现在 Quick Open / 搜索里;否定规则不生效则多忽略);ripgrep 线性匹配、无此限制。
  - 第 150、151 轮用过「每层匹配时间预算」:先按累计墙钟(误伤正常大仓库,node_modules 冒进结果),后加平均值条件(被大量快匹配稀释而失效、规则很多的仓库仍误伤),已撤掉。

  - 星号组数怎么数(第 155 轮定稿):不自己解析 gitignore 语法,而是让 `ignore` 包把这一行编成正则,数编译结果里的无界量词(总数、同一段里的最大个数)—— 数的就是实际要跑的东西。此前自己数,三轮里先后被字符类、转义、注释判定与 `ignore` 包的出入绕过(最后一例:`[a*a*…*b]`,包先把星号换成通配、后认字符类,方括号里的星号仍是通配符)。编不出正则的规则也丢弃(否则整层判定抛错、其余规则一起失效)。依赖 `ignore` 包的内部结构(`_rules._rules[].regex`);取不到时该规则按丢弃处理。
  - 分档自身的耗时(第 156 轮):名额(5000 条)满后的行、超过 1024 字符的行不编译,直接丢弃 —— 52 万行各编一次 ≈ 1.8 秒;`ignore` 包的预处理对长行按行长平方回溯(1.6 万字符的一行 ≈ 1 秒,5 万字符 6–13 秒)。空行 / 注释不编译。
  - 编译预算(第 157 轮):`ignore` 包编译一行的耗时 ≈ 行长的平方、每行要编三遍 —— 1MB 全是 1024 字符以内的长行仍要 5–11 秒。一个忽略文件按 Σ行长² 设预算(5×10⁷ ≈ 50 条 1024 字符的行,或 5000 条 100 字符的行),超出后的行丢弃。
