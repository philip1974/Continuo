# os-file-drop(从 Finder / 桌面拖入磁盘文件:打开,⇧ 才插入)

## 背景

修前:从 Finder 拖工作区外的 `notes.txt` 到代码编辑器 → CodeMirror 内建 drop 读出文件**内容**插到文档开头,当前文件变脏,
被拖文件也没打开;Markdown 源码视图同样;Markdown 编辑视图什么都不发生;拖 png 进代码编辑器什么都不发生;
拖到编辑区以外的地方只处理文件夹,普通文件静默忽略。

## 行为(对齐 VSCode)

VSCode:外部拖入的文件一律在编辑器里打开(`ResourcesDropHandler` → `openEditors`,pinned;图片打开图片预览);
拖入文件夹打开为工作区;`editor.dropIntoEditor.enabled`(缺省开):**按住 ⇧** 放到文本编辑器里才插入
(Markdown:`markdown.editor.drop.enabled` 插入链接 / 图片引用;其它文件:路径)。

| 落点 | 不按 ⇧ | 按住 ⇧ |
|---|---|---|
| 代码编辑器(CodeMirror) | 打开全部文件(当前文档不变;图片 → 图片预览) | 插入路径:工作区内 → 相对工作区根,其余 → 绝对路径,空格分隔;不打开 |
| Markdown 源码视图 | 图片:存到文档旁并插入 `![alt text](…)`(见 `markdown-image-paste`,fb5a41fd 已定:Finder 拖图片无需 ⇧);其它文件打开 | 图片同左;其它文件插入相对文档的链接 `[text](…)`;不打开 |
| Markdown 编辑视图(Milkdown) | 图片:同上(Crepe 上传器存图插入);其它文件打开 | 图片同左;其它文件插入链接节点(文件名带链接);不打开 |
| 只读编辑器 / Markdown 预览 / 图片预览 / 空编辑器组 | 打开全部文件 | 同左 |
| 编辑区以外(标题栏、侧栏、状态栏、终端面板以外的 dock 区域等) | 打开全部文件(在活动编辑器组) | 同左 |
| 任意位置拖入文件夹 | 打开为工作区(`window-drop`,不变) | 同左 |

- 多个文件全部打开,第一个成为该组活动编辑器并获焦(与资源管理器拖入同一个 `openDroppedFiles`)。
- 落在编辑器组里 → 在**该组**打开;编辑区以外 → 活动编辑器组。落在单独成组的保存冲突比较 tab 上 → 同资源管理器拖入,在该 dock 组里
  新建编辑器组打开(第 267 轮 A1,修前 dockview 不接收、不在该组打开;`explorer-drag-out` 行为 2)。
- **按落点拆分 / 插入**(第 163 轮;VSCode `editorDropTarget` 对桌面文件同样按落点显示拆分高亮、拆分后打开):拖动经过编辑器组 → dockview
  放置高亮(同资源管理器拖入,`explorer-drag-out` 行为 2),落在内容区左 / 右 / 上 / 下边缘 → 在那一侧拆出新组并在其中打开;落在组内
  tab 栏 → 按落点插入(tab 左半 = 它前面,右半 = 它后面,空白处 = 末尾,同资源管理器拖到 tab 栏)。不接收(由编辑器 / 编辑器面板
  照上表处理,不显示高亮):按住 ⇧(dockview 6 `content.js` `canDisplayOverlay`:无面板数据且按 ⇧ 一律不接收 —— 可编辑文本上
  由编辑器插入,非文本区(图片预览 / 只读 / Markdown 预览 / 行号栏)由编辑器面板在**该组**打开,不拆分;第 164 轮修:编辑器面板曾把
  非文本区 ⇧ 的落点留给 dockview,放下冒泡到窗口级开到**活动组**,popout 子窗里什么都不打开);图片拖到 Markdown 可编辑文本上
  (存图插入;拖动中按 item 类型判断,没有类型的按非图片)。
  dockview 接收的放下会 `stopPropagation`(编辑器面板 / 窗口级监听收不到),所以放到编辑器组上的处理与窗口级共用
  `openOsFilesDrop`:有文件夹 → 打开为工作区(同窗口级;读不到 → 不切换,提示带文件夹名「无法读取「名称」：原因」,`resolveDroppedWorkspace`
  的 error 结果带最后一个读失败的目录 `path`);文件 → 在落点的组 / 拆出的新组打开(编辑器内容已认领的除外)。
  组内 tab 栏收到文件夹不处理,照常冒泡到窗口级。编辑器组浮动盖在终端上时,落在浮动组上 = 落在该组(终端只接收
  最上层元素属于自己的拖放,见 `terminal-drag-drop` S20;e2e `os-file-drop.spec.ts`)。
- **右键菜单开着时拖入**(第 139 轮 A2):资源管理器 / 终端 / tab 与列表行的 Radix 右键菜单是模态的,开着时 body 内联
  `pointer-events:none`,拖放命中只剩 `<html>` —— 树、编辑器、终端的拖放处理都收不到,落到窗口级 drop(文件在活动组打开,
  **文件夹直接换掉工作区**)。外部拖入一进入菜单所在文档(`dragenter`)即关闭菜单(焦点还原同按 Esc),
  body 指针事件恢复,之后的 dragover / drop 按正常落点处理:拖到树的文件夹行 → 复制进该文件夹;拖到终端 → 插入路径;
  编辑器 / 编辑区以外 → 照上表。VSCode macOS 右键菜单是原生模态菜单,开始外部拖入之前菜单已关闭。菜单开着时应用内无法开始
  拖动(body 不接收指针),所以 `dragenter` 只会来自外部,不按类型过滤(Finder 文件、其它应用拖来的文本同样关闭)。
  - 关闭**不派发任何键盘事件**(第 140 轮):修前在菜单上派发合成 Esc,经 portal 冒泡到 React 祖先 —— 资源管理器查找条开着时
    树容器的 Esc 处理把查找条一起关掉、树把它记成一次用户按键,录屏模式的按键浮层(window 捕获阶段)显示一次 Escape。
    现在直接卸载菜单内容:各菜单组件自己的 `open` 置 false、不再渲染 `Portal` / `Content`(Radix `ContextMenu.Root` 不支持
    受控 `open`,其内部 open 留作 true,下次右键照常回调 `onOpenChange(true)` 打开;资源管理器侧栏隐藏时本就如此)。
    卸载走与按 Esc 相同的路径:DismissableLayer 卸载还原 body 样式,FocusScope 卸载调 `onCloseAutoFocus` 还原焦点。
    触发区的 `data-state` 按组件自己的 `open` 覆盖,拖入关闭后回到 `closed`(设置项行的「更多操作」按钮靠它显示)。
  实现:`src/lib/menu-surface.ts` `useDismissContextMenu(close)`(返回各 `ContextMenu.Content` 的 ref,菜单卸载即移除监听;
  同一 ref 也在菜单所在窗口失焦时关闭,见 `hotkey-menu-suppression`)。
  规范 `menu-open-drag.spec.tsx`;e2e `os-file-drop.spec.ts`(终端右键菜单开着拖到终端、资源管理器右键菜单开着拖到树的文件夹行、
  查找条开着时同样拖入 → 查找条与查找词保留)。
- **对话框打开时**(第 255 轮 B1;`modal-open-drop.spec.tsx`,e2e `modal-drop-block.spec.ts`):拖到遮罩上的由 design Modal 拦下
  (见 `design-system-modal`「拖放」);`openOsFilesDrop`(窗口级与编辑器组放置区共用)在落点所在文档(主窗 / popout 子窗)有
  Modal 打开时只 `preventDefault`,不打开文件、不切换工作区(兜住落在遮罩之上的层冒泡到窗口级的情况)。VSCode:对话框遮挡层
  盖住工作台,拖入什么都不发生。
- 工作区外的文件按现有模型打开(编辑器读文件不限工作区,同资源管理器 / 最近打开)。
- 资源管理器内部拖动(`explorer-drag-out`)、终端拖入(`terminal-drag-drop`)、资源管理器文件树接收拖入(复制进目录)不变。
- 一次拖放谁处理:编辑器内容先收到事件,插入了哪些文件就「认领」哪些(`claimDroppedFiles`);落点由 dockview 放置区接收时
  (`dockTakesContentDrop`:不在组内 tab 栏、没按 ⇧、不是图片到 Markdown 文本)由它打开剩下的(编辑器面板的 React `onDrop`
  先于 dockview 的放下监听执行,遇这种落点不处理);否则组内 tab 栏 / 编辑器面板(`data-editor-group-id` 根元素上的 `onDrop`,popout
  子窗同样生效)打开剩下的并认领;窗口级监听只打开仍未认领的。不靠 `defaultPrevented`
  判断(dockview 根 Droptarget 的 drop 无条件 `preventDefault`,见 `window-drop/README.md`)。

## Modules

| File | Role |
|---|---|
| `src/lib/window-drop.ts` | `claimDroppedFiles` / `unclaimedDroppedFiles`(按事件记录已处理的文件)、`captureDroppedRegularFiles`(同步取出非目录文件) |
| `src/panels/Editor/editor-media-drop.ts` | `isOsFileDrop`(有 Files、不是资源管理器拖动)、`diskPathsOf`(`webUtils.getPathForFile`,preload `coApi.window.getPathForFile`)、`takeUnclaimedDroppedPaths`(同步取未认领文件的路径并认领) |
| `src/panels/Editor/os-file-drop.ts` | `openOsDroppedFiles(event, groupId)`(编辑器面板 onDrop) |
| `src/shell/os-files-drop-open.ts` | `openOsFilesDrop(event, target?)`:文件夹 → 打开为工作区,文件 → 在 target 组(可带拆分方向)/ 活动组打开;窗口级与编辑器组放置区共用 |
| `src/shell/dock/explorer-editor-drop.ts` | dockview 放置区接收 Finder 文件(拆分高亮,`trackExplorerEditorDrop` 的 `openOs`)、组内 tab 栏按落点插入(`useEditorTabBarDrop`) |
| `src/panels/Editor/codemirror-media-drop.ts` | CodeMirror:磁盘文件一律拦下内建「读内容插入」;⇧ 插入路径 / 链接,Markdown 图片存图插入 |
| `src/panels/Editor/milkdown-media-drop.ts` | Milkdown:非图片文件拦下;⇧ 插入链接;图片交给 Crepe 上传器 |
| `src/panels/Editor/EditorPanel.tsx` | 根元素 `data-editor-group-id` + `onDragOver` / `onDrop` → `openOsDroppedFiles(…, groupId)` |
| `src/shell/App.tsx` | 窗口级 drop:有文件夹 → 打开为工作区(不变);否则在活动编辑器组打开未认领的文件(文件 / 文件夹无法同步判定时先按目录探测) |
| `src/lib/menu-surface.ts` | `useDismissContextMenu`:右键菜单开着时外部拖入进入文档(或窗口失焦)即关闭菜单(卸载内容,不派发键盘事件) |
| `editor-os-drop.spec.tsx` | CodeMirror(代码 / Markdown 源码)、Milkdown 编辑视图、只读、文件夹 |
| `menu-open-drag.spec.tsx` | 右键菜单开着时 dragenter → 菜单关闭、body 指针事件恢复、不产生键盘事件、data-state 回 closed 且可再打开;关闭即移除监听;各 `ContextMenu.Content` 都挂上(源码守护) |
| `window-os-drop.spec.ts` | 打开未认领文件、认领跳过、文件夹不当文件打开 |
| `editor-group-os-drop.spec.ts` | `openOsFilesDrop`:落在组 / 边缘(拆分方向)/ 窗口级的打开目标、认领跳过、文件夹打开为工作区 |
| `tests/e2e/os-file-drop.spec.ts` | 真实 Electron:txt / png / 多文件拖进代码编辑器、md 源码 / 编辑视图、编辑区外 → 打开且当前文档不变;⇧ 插入;右边缘拆分、tab 左半插入;⇧ 拖到非活动组的图片预览 → 在该组打开 |
- 拖入多个文件、读盘期间关掉其中已打开的(`drop-closed-during-read.spec.ts`):结束时活动 tab 是第一个仍开着的(此前切到已关闭的 id,单组没有活动 tab、编辑区空白;`switchTab` 到已不在的 tab 不切，同多组)。
- `drop-raced-existing-tab-target-group.spec.ts`(边界审计第 226 轮):拖到组 g2 的文件读盘期间被更晚的打开(资源管理器 → 活动组)抢先建了标签 →
  拖放读完后后台加入 g2(不抢激活 / 焦点;同没开着时被超越的后台加入),此前什么都不做;只差大小写的已开标签同理。
- `drop-superseded-keeps-active-group.spec.ts`(边界审计第 230 轮):拖放读盘期间用户在别的组又打开了文件(更晚的用户选择)→
  拖放的文件只后台加入目标组,最后不把活动组 / 活动 tab / 焦点抢回目标组(openFileByPath 的 onSuperseded 通知被超越)。
- `drop-batch-superseded-later-files-keep-active-group.spec.ts`(边界审计第 231 轮):多文件拖放中某个文件被超越后,这一批余下的文件以后台方式
  (requestFocus:false)打开进目标组 —— 不再计入用户激活代际、不激活目标组,也不把用户之后发起的打开挤成后台。
- `drop-batch-superseded-no-target-same-group.spec.ts`、`drop-batch-superseded-background-keeps-user-tab.spec.ts`(边界审计第 232 轮):
  被超越的打开后台加入「发起打开那一刻的活动组」(没指定组时不被读盘期间的切组拆进两个组);拖放余下文件只加入目标组、不换该组的
  活动 tab(OpenFileOptions.activate:false)。

- 一次拖入很多文件逐个打开成 tab 时,每打开一个只渲染新增 / 激活状态变化的 tab(EditorHeader 的单个 tab 抽成 memo 组件 EditorTabItem,props 为原始值与稳定回调,右键菜单构建函数经 ref 读 tab 列表)。此前每开一个整栏重渲全部 tab 与右键菜单:300 个文件 tab 渲染约 4.5 万次(现约 600 次),React 生产构建下 1000 个约 23 秒 CPU。(边界审计第 353 轮,`drop-many-files-linear.spec.tsx`)
