# 资源管理器入口命令(VSCode 对齐)

键盘用户不靠鼠标也能新建文件 / 文件夹、打开文件夹、回到资源管理器。命令 id 照抄 VSCode,三语标题,命令面板可搜。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/explorer-commands.ts` | 四条命令的 spec(ExplorerTabPlugin 注册)、`showExplorer` |
| `src/panels/Explorer/explorer-requests.ts` | 命令 → FolderTree 的请求通道(带挂起:文件树未挂载时等它挂载后兑现) |
| `src/panels/Explorer/FolderTree.tsx` | 订阅请求:新建 → 复用 creating 流程;focusTree → 复用「重试」的焦点落点 |
| `src/panels/Explorer/hooks/useSelectWorkspaceFolder.ts` | `selectWorkspaceFolder`:空态按钮 / 头部「切换文件夹」/ 命令共用;选定后发 focusTree |
| `src/panels/Explorer/tree-keyboard.ts` | `focusedTargetDir`:树焦点项的目标目录(键盘粘贴与新建共用) |
| `electron/shared/window-channels.ts` | `MENU_COMMAND_IDS`:应用菜单项即 renderer 命令的登记表;`RUN_MENU_COMMAND` 通道 |
| `electron/main/lib/menu-command.ts` | 菜单点击 → 目标主窗(popout 子窗 → 打开它的主窗)→ 发 `RUN_MENU_COMMAND` |
| `src/shell/menu-commands.ts` | renderer 收到请求 → 经命令注册表执行(`useMenuCommands` 挂在 MainApp) |

## 行为

### 1. 命令与默认键(`explorer-commands.spec.ts`)

| 命令 id | 标题(en) | 分类 | 默认键 | 取舍 |
|---|---|---|---|---|
| `explorer.newFile` | New File… | 资源管理器 | 无 | 同 VSCode(无默认键);⌘N 在 VSCode 是 `newUntitledFile`,Continuo 无 untitled 编辑器,不占用 |
| `explorer.newFolder` | New Folder… | 资源管理器 | 无 | 同 VSCode |
| `workbench.action.files.openFile` | Open File… | 文件 | — | VSCode Win/Linux Ctrl+O;Continuo ⌘O 留给打开文件夹,不设默认键(BDD: `open-file-dialog/`) |
| `workbench.action.files.openFolder` | Open Folder… | 文件 | mod+O | VSCode mac ⌘O = 打开…(文件 / 文件夹)、Win/Linux 打开文件夹是 Ctrl+K Ctrl+O 和弦;Continuo 以文件夹为中心,⌘O 只开文件夹 |
| `workbench.view.explorer` | Show Explorer | 查看 | mod+⇧E | 同 VSCode |

- 默认键(mac / 其它平台)不与任何其它命令的默认键、Quick Open / 命令面板保留键(⌘P / ⌘⇧P)、应用菜单 accelerator 重合

### 2. 新建文件 / 新建文件夹(`explorer-commands-tree.spec.tsx`)

- 在树焦点项所在目录打开 FolderTree 现有的新建输入框(同右键「新建」):目录 → 自身;文件 → 所在目录;用户还没在树里
  移动过焦点 → 工作区根。提交 / 失败 / 放弃的后续行为与右键新建完全相同(`explorer-tree/folder-tree-create.spec.tsx`)
- 资源管理器标题栏「新建文件 / 新建文件夹」按钮与命令同一落点(`header-new-target.spec.tsx`;VSCode 标题栏按钮即同一命令):
  选中 / 焦点在文件夹 → 建在里面;在文件 → 建在所在目录;用户还没在树里移动过焦点 → 根
- 侧栏隐藏 → 先显示;启动即关闭(文件树尚未挂载)时请求挂起,文件树挂载后打开输入框并获焦
- 没有工作区 → 不出输入框,等同「显示资源管理器」(焦点到「打开文件夹」)

### 3. 显示资源管理器(⌘⇧E)

- 焦点已在侧栏里(树 / 大纲)再按 → 焦点回活动编辑器组,侧栏不收起(VSCode `registerOpenViewContainerAction`,连按在视图与
  编辑器间切换;见 `open-panel-focus/README.md` 第 3 条)
- 侧栏隐藏时打开;有工作区 → 焦点进树的焦点行(树还在加载则加载完再给;空文件夹 → 空态提示;读取失败 → 重试按钮);
  无工作区 → 焦点到空态的「打开文件夹」

### 4. 打开文件夹(命令 / 空态按钮 / 头部「切换文件夹」)

- 复用同一流程(单飞锁 + 过期守卫 + 失败 toast);命令另先确保侧栏可见
- 选定后焦点交给新 root 的文件树(VSCode:打开文件夹后焦点在资源管理器),不随卸载的空态按钮掉到 body
- 取消选择 → 工作区与焦点不变
- 从「最近打开」(标题栏「更多操作」菜单 / 空态最近项)或拖文件夹进窗口切换 root 后同样把焦点交给新 root 的文件树
  (`switchToCheckedRoot` → `handOffFocusAfterRootChange`;此前触发按钮随 root 变化卸载,焦点落到 body 并一直停在那里)。
  切换 / 关闭共用同一判断,在下一帧(React 提交、旧入口卸载、弹窗焦点还原完成后)做:只在焦点仍在侧栏里或已丢失时交
  (focusWithinOrLost:等待探测期间用户把焦点移到编辑器 / 终端 → 不抢;「打开最近」picker 关闭把焦点还给欢迎页里随后被滤掉的
  同一项 → 已丢失,交);该文件夹已在别的
  窗口打开(聚焦那个窗口)/ 探测失败 → 本窗口焦点不动;树加载完之前用户又把焦点移走(如立刻再开菜单)→ 落点时不抢(`explorer-tree/README.md`)(`explorer-mutate/open-recent-root.spec.ts`,真机
  `tests/e2e/open-recent-focus-tree.spec.ts`)。欢迎页「最近」(编辑区,不在侧栏)同样交:焦点仍在欢迎页里即算(focusOrigin,
  见 `welcome-page/README.md`)
- 关闭文件夹(标题栏「更多操作」菜单 / 命令 `workbench.action.closeFolder`):文件树(含菜单的焦点还原目标)卸载 → 下一帧焦点已
  丢失或在侧栏里才交给侧栏空态的「打开文件夹」(同第 3 条无工作区的落点),不落 body;从命令面板执行(焦点在文件树行上)时面板要还原
  的行已卸载、祖先回退落到侧栏调宽拖拽条 → 在侧栏里,同样交给「打开文件夹」(←/→ 不会改侧栏宽度);焦点在编辑器等别处(命令面板
  关闭后还原到的侧栏外元素)→ 不抢。刻意差异:VSCode 关闭文件夹是重载窗口(`explorer-commands.spec.ts`,真机 `tests/e2e/open-recent-focus-tree.spec.ts`)

### 5. 应用菜单「文件 → 打开文件夹… ⌘O」(`menu-open-folder.spec.ts`、`dirty-close-confirm/close-confirm-flow.spec.ts`)

- VSCode 文件菜单有「打开文件夹… ⌘O」:位于「新建窗口」与分隔线之后、「在新窗口中打开文件夹…」之前;三语标题
- 菜单项即命令 `workbench.action.files.openFolder`:点击 → main 向聚焦主窗发执行请求,renderer 经命令注册表执行(流程同第 4 条);
  聚焦的是 popout 子窗 → 发给打开它的主窗;没有可用主窗(mac 关光窗口)→ 选定后在新窗口打开
- renderer 只执行 `MENU_COMMAND_IDS` 登记的 id;任一文档有 Modal 打开时不执行(同工作台快捷键)
- 菜单 accelerator 显示命令当前生效的主键(renderer 推送,跟随改键;只显示 `registerAccelerator: false`,见 `app-menu-bar`)。
  一次按键只执行一次:Electron 先把 keydown 交给页面,页面全局热键执行命令并 `preventDefault` 后菜单 accelerator 不再触发;
  页面没处理时 macOS 仍会触发菜单(打开文件夹本身单飞,重复触发也只弹一次框)。
  e2e 模式无应用菜单

### 6. 复制路径 / 复制相对路径的默认键(`copy-path-keys.spec.ts`)

命令 `copyFilePath` / `copyRelativeFilePath`(VSCode 同 id;`src/panels/Editor/editor-commands.ts` `copyPathCommandKeys`),默认键照
VSCode `fileCommands.ts`:

| 平台 | 复制路径 | 复制相对路径 | 条件 |
|---|---|---|---|
| mac | ⌥⌘C | ⇧⌥⌘C | 编辑器之外(`!editorFocus`) |
| Linux | Ctrl+Alt+C | Ctrl+Shift+Alt+C | 编辑器之外 |
| Windows | Shift+Alt+C | 无(VSCode 是和弦 Ctrl+K Ctrl+Shift+C,不支持和弦) | 复制路径不限(VSCode 编辑器里同键) |

- 编辑器里 mac / Linux 是和弦 ⌘K ⌥⌘C(不支持)→ 编辑器里按 ⌥⌘C 不复制路径,留给查找的区分大小写(VSCode 同)。Markdown 编辑 / 预览
  内任何位置都算编辑器里,含代码块的 CodeMirror(它不算 editorFocus、保留自带查找键,但 ⌥⌘C / ⇧⌥⌘C 同样不复制路径、不改剪贴板)
- 新上下文条件 `!editorFocus`(`src/lib/editor-text-focus.ts`):editorFocus 不成立即成立;与编辑器类条件互斥,终端类被它覆盖
- 作用对象(VSCode getMultiSelectedResources):资源管理器文件树获焦 → 经 `requestExplorer({ kind: 'copyPath' })` 复制树焦点项
  (焦点项在多选里 → 全部选中项,`\n` 拼接;同右键菜单);否则复制活动文件
- 终端获焦:不带 ⌘ 的键(Windows Shift+Alt+C、Linux Ctrl+Alt+C)照常交给 shell(VSCode commandsToSkipShell 默认列表不含这两条);
  mac ⌥⌘C 带 ⌘ → 让出给命令(`terminal-hotkeys` `TERMINAL_KEPT_COMMAND_IDS`)
- 在文件中查找 / 终端查找条里 ⌥⌘C 是切换区分大小写:选项键截住冒泡,不再同时复制路径(`find-options-parity`)
- 资源管理器右键与 tab 右键的「复制路径 / 复制相对路径」右侧显示命令当前生效键位(改键跟随、无键不显示)

### 7. 在资源管理器视图中显示(`reveal-in-explorer.spec.tsx`)

命令 `workbench.files.action.showActiveFileInExplorer`(VSCode `ShowActiveFileInExplorer`,「文件」类,无默认键;`editor-commands.ts`
注册)对活动 tab 的文件、编辑器 tab 右键「在资源管理器视图中显示」对该 tab 的文件,都走 `revealInExplorerView`(VSCode
`revealInExplorer`:`explorerService.select(uri, 'force')` + `explorerView.focus()`):

- 显示侧栏(隐藏时;从弹出窗口触发先激活主窗),文件树逐级展开折叠的父目录,行出现后选中、设为焦点项并聚焦 —— DOM 焦点原在
  编辑器等树外也移进树(与 `explorer.autoReveal` 跟随不同:后者不抢焦点)。文件树未挂载时请求挂起到挂载后
- 工作区外 / 工作区根本身 → 无操作;未显示隐藏文件时隐藏项无处可显示 → 无操作

## 端到端

- `tests/e2e/copy-path.spec.ts`:资源管理器获焦按 ⌥⌘C / ⇧⌥⌘C 复制焦点项的路径 / 相对路径;编辑器获焦按 ⌥⌘C 不复制
- `tests/e2e/explorer-commands.spec.ts`:⌘⇧E 聚焦资源管理器树;命令面板「新建文件」在根目录创建并打开;命令面板「在资源管理器视图中显示活动文件」
  展开折叠的父目录并聚焦活动文件的行
