# 应用菜单栏补全 + 「首选项:打开键盘快捷方式」

此前菜单只有 应用 / 文件 / 编辑 / 显示 / 窗口 五个,近期加进命令注册表的命令(全部保存、打开最近、后退 / 前进、转到行、
切换注释、移动行…)在菜单里找不到;菜单项上的快捷键是写死的,改键后与实际不符。对齐 VSCode mac 菜单栏
(`src/vs/platform/menubar/electron-main/menubar.ts` + 各 `MenuId.MenubarXxxMenu` 贡献),只取关键入口。

## 行为

### 1. 菜单结构(`menu-template.spec.ts`)

顶层顺序同 VSCode:应用(仅 macOS)/ 文件 / 编辑 / 选择 / 显示 / 转到 / 终端 / 窗口 / 帮助。

| 菜单 | 命令项(命令 id) |
|---|---|
| 应用(macOS) | 首选项 ▸ 设置…(`workbench.action.openSettings`)、键盘快捷方式(`workbench.action.openGlobalKeybindings`);其余 role 项不变 |
| 文件 | 新建窗口、打开文件夹…(`workbench.action.files.openFolder`)、在新窗口中打开文件夹…、打开最近的文件夹…(`workbench.action.openRecent`)、重新打开已关闭的编辑器、清除最近打开…(`workbench.action.clearRecentFiles`,见 `clear-recent-history`)、全部保存(`workbench.action.files.saveAll`)、自动保存(勾选项 `workbench.action.toggleAutoSave`,见 `files-auto-save`)、[Windows / Linux:首选项 ▸]、还原文件 / 关闭编辑器 / 关闭文件夹 / 关闭窗口(`workbench.action.closeWindow`,见 `entry-discoverability`) |
| 编辑 | 撤销 / 重做(按焦点分派,见第 6 条)、剪切 / 复制 / 粘贴…(role 不变)、全选(按焦点分派,见第 7 条)、查找(`actions.find`)、替换(`editor.action.startFindReplaceAction`)、在文件中查找(`workbench.action.findInFiles`)、切换行注释 / 块注释(`editor.action.commentLine` / `blockComment`) |
| 选择 | 全选(同编辑菜单,第 7 条)、展开行选择(`expandLineSelection`)、向上 / 向下复制一行、向上 / 向下移动一行、在上面 / 下面添加光标、添加下一个匹配项(`addSelectionToNextFindMatch`)、选择所有匹配项(`selectHighlights`) |
| 显示 | 命令面板…(`workbench.action.showCommands`)、编辑器布局 ▸ 向右 / 向下拆分、资源管理器(`workbench.view.explorer`)、搜索(`workbench.action.findInFiles`)、运行(`workbench.view.debug`)、终端(`workbench.action.terminal.toggleTerminal`)、输出(`workbench.view.output`)、切换侧栏(`explorer.toggleSidebar`)、自动换行(勾选项 `editor.action.toggleWordWrap`,第 8 条)、重置缩放 / 放大 / 缩小(`workbench.action.zoomReset` / `zoomIn` / `zoomOut`,所有窗口统一,见 `src/__tests__/window-zoom/`);重新加载 / 开发者工具 / 全屏不变 |
| 转到 | 返回 / 前进(`navigateBack` / `navigateForward`)、转到文件…(`quickOpen`)、转到编辑器中的符号…(`gotoSymbol`)、转到定义、转到行/列…(`gotoLine`)、转到括号、下一个问题、下一个 / 上一个编辑器、切换组 ▸ |
| 终端 | 新建终端(`terminal.new`)、切换终端(`workbench.action.terminal.toggleTerminal`) |
| 帮助(role help) | 欢迎(`workbench.action.openWalkthrough`,见 `welcome-page`)、显示所有命令、文档、显示发行说明、键盘快捷方式参考(= 打开键盘快捷方式;VSCode 打开 PDF 速查表)、报告问题、[Windows / Linux:关于](外链与关于见 `entry-discoverability`) |

- 每个标签三语齐全(`menu.*`),界面语言切换时菜单整体重建(既有 `setMenuRebuilder`)
- 原生编辑项(cut / copy / paste…)保留 role;撤销 / 重做 / 全选是自定义项(第 6、7 条)
- 命令项点击 → `sendMenuCommand(获焦窗口, id)`;打开文件夹在没有可用主窗时(macOS 关光窗口)在新窗口打开
- 显示 → 重新加载窗口 / 强制重新加载作用于获焦窗口的主窗:popout 子窗获焦 → 重载打开它的主窗(同命令面板「重新加载窗口」与 VSCode
  辅助窗口;子窗本身不刷新,见 `src/__tests__/popout-contracts/`);找不到主窗 → 不操作(第 286 轮 A1)
- 没有获焦窗口(全部窗口最小化)时,最近活动的主窗口若已最小化 → 命令在它里面执行(VSCode `menubar.ts` `runActionInRenderer`,
  #63000;不还原窗口,同 VSCode);最近活动的主窗口未最小化(应用在后台)→ 照旧不执行 / 走兜底(VSCode #25907 / #11928)
- 「关闭窗口」是命令项 `workbench.action.closeWindow`(VSCode 同):默认键 ⇧⌘W / Ctrl+Shift+W 在键位表里(可改键 / 解绑,菜单标注跟随),
  不再写死;popout 子窗里按键只关该子窗(`POPOUT_HOTKEY_COMMAND_IDS`)。「新建窗口」⇧⌘N 仍写死:Continuo 没有对应的 renderer 命令
  (VSCode `workbench.action.newWindow`),新增命令属于新功能,不做

### 7. 「编辑 / 选择 → 全选」按焦点分派(`menu-undo-routing.spec.ts`、`menu-template.spec.ts`)

VSCode 菜单的全选是渲染进程命令 `editor.action.selectAll`(`SelectAllCommand`,`coreCommands.ts` `EditorOrNativeTextInputCommand`:
编辑器文字获焦 → 编辑器全选;输入框获焦 → `document.execCommand('selectAll')`);只有 DevTools 获焦 / 无窗口时走原生(`menubar.ts`
`makeContextAwareClickHandler`)。role `selectAll` 只做原生全选,而 CodeMirror 只渲染视口附近的行 —— 原选区为空时 CodeMirror 会把原生
全选纠正为整篇,**原选区非空时只选中已渲染部分**,随后输入只替换那一段。这里:

- 菜单项 id `selectAll`(编辑、选择两处),不是 role,键位 CmdOrCtrl+A(同 role 默认)
- 按键触发(renderer 没处理的 ⌘A)/ DevTools 获焦 / 无可用主窗 → 原生 `webContents.selectAll()`(同原 role 项)
- macOS 无获焦窗口 / 焦点在原生面板(保存 / 打开对话框)→ `Menu.sendActionToFirstResponder('selectAll:')`(同第 6 条)
- 鼠标点击 → `window:edit-undo-redo { op: 'selectAll' }` 给目标主窗;renderer:焦点在 CodeMirror 正文(代码编辑器 / Markdown 源码 /
  Milkdown 里的代码块…)→ `@codemirror/commands` 的 `selectAll`(整篇);Markdown 只读预览(不可编辑的 `.ProseMirror`)→ 只选中预览根的
  内容(原生全选在不可编辑处是整页,混入界面文字;VSCode 预览 ⌘A 只选预览,同预览里的 ⌘A,见 `src/__tests__/editor-clipboard/`);
  其它(输入框 / 编辑器内查找框 / 文件树 / Milkdown 编辑正文 / 终端)→ `window:view-action` `selectAll` 原生全选(Milkdown 编辑正文
  整篇都在 DOM 里,原生即整篇)
- 与 VSCode 的差异:焦点不在编辑器也不在输入框时,VSCode 把全选转给活动编辑器(先聚焦它);这里照旧原生全选,焦点不动

### 8. 勾选项与实际一致(`menu-template.spec.ts`)

- Electron 点击 checkbox 时自行翻转 `checked`,而 renderer 只在状态真的变化时推送(命令被 Modal 拦下 / 没执行时菜单留下相反的勾)→
  点击时先把该菜单项的 `checked` 校正为主进程记录的状态,再发命令;命令改了状态由推送重建菜单
- 显示 → 自动换行是勾选项(VSCode `toggled: editorWordWrap`):勾选 = 设置 `editor.wordWrap`(Continuo 的换行是全局设置,切换自动换行
  即翻转它),随设置变化推送(`wordWrapMenuCheckedState`,与自动保存 / 外观勾选项同一机制)
- 未做:VSCode mac 上窗口焦点变化时整体重建菜单(这里勾选状态全应用统一,不随窗口变化)

### 2. 快捷键显示跟随生效键位(`menu-keybindings.spec.ts`)

- renderer 计算菜单命令当前生效的主键(与命令面板 / tooltip 同一规则:改键跟随、解绑不显示、冲突落败不显示,⌘P / ⇧⌘P
  显示保留键),归一后经 `window:set-menu-keybindings` 推给 main;有变化才重建菜单
- main 换算成 Electron accelerator(`meta` → mac `Command` / 其它 `Super`,`arrowup` → `Up`,`enter` → `Return`,`+` → `Plus`…;
  无法表示的键不显示);推送只认菜单命令 id(其余忽略)
- 小键盘键不作 accelerator(VSCode `keyCodes.ts` `toElectronAccelerator` 同):Electron 能解析 `num0`,但 macOS 上 Chromium
  (`platform_accelerator_cocoa.mm`)把它换成 keyEquivalent `"0"`、不带小键盘标志 —— 菜单显示成 ⌘0,主键盘 ⌘0 在 renderer 没处理时
  也会触发该项。键位改写进标签(VSCode `menubar.ts` `withKeybinding` 的非原生键位):「重置缩放 [⌘NumPad0]」/「… [Ctrl+NumPad0]」;
  应用菜单与编辑器右键菜单同。标签里的 Meta 键名同 renderer(VSCode `keybindingLabels.ts` `UILabelProvider`):Windows `Windows`、
  Linux `Super`(只是标签文字;accelerator 串里的 `Super` 不变)
- accelerator 没有对应键名的键(⌘ü / ⌘§ / CapsLock / IntlBackslash / 媒体键 …)同样写进标签(VSCode
  `menubarControl.getMenubarKeybinding` 取不到 electron accelerator 时退回非原生键位),键名同 renderer `formatHotkey`
  (共用 `electron/shared/hotkey-key-labels.ts`);此前菜单项旁什么都不显示
- 命令项都带 `registerAccelerator: false`:只显示,按键由 renderer 的全局热键分发处理(Windows / Linux 上该选项生效)。
  **macOS 上 Electron 不支持该选项**(仅 linux / win32):按键先到 renderer,renderer 处理并 preventDefault 后菜单不再触发;
  renderer 没处理的按键才会触发菜单 → 点击事件带 `triggeredByAccelerator`,main 转成 `viaKey` 交给 renderer 按命令上下文条件
  重新判定(VSCode 同:accelerator 触发的菜单项交给渲染进程按键位重新解析)

### 3. 菜单命令作用于正确的窗口(`menu-command-routing.spec.ts`)

- main:获焦的是 popout 子窗 → 发给打开它的主窗,payload 带 `fromPopout: true`(子窗界面由主窗 renderer 驱动)
- renderer:`fromPopout` → 命令文档是获焦的子窗(`runInCommandDocument`,与热键分发同一机制);否则主窗。窗口级命令
  (切换终端、后退…)与编辑器命令都作用于该窗口
- 编辑器命令(切换注释 / 移动行 / 查找…,`when: editorTextFocus` / `editorFocus`)从菜单**点击**:作用于该窗口编辑器组的活动
  文本编辑器(与命令面板一致),没有文本编辑器 → 静默(VSCode 菜单项同样不置灰,选简单方案;「查找」例外:Markdown 编辑 / 预览
  打开其查找条,见 `editor-find-keybindings`);`viaKey` 时焦点不在代码编辑器正文(查找类:代码编辑器内)→ 不执行(终端里按 ⌘/
  不去注释编辑器)
- `viaKey` 时焦点在终端、命令是终端自己处理的键(`TERMINAL_KEPT_COMMAND_IDS`:后退 / 前进 ⌃- / ⌃⇧-、打开最近、自动换行…)→ 不执行:
  xterm 没 preventDefault 的按键在 macOS 上仍会触发菜单 accelerator,而这些键约定留给 shell(VSCode 不在 `commandsToSkipShell` 的键
  交给 xterm,见 `workbench-missing-commands` §5);鼠标点击照常执行
- 任一窗口有 Modal 打开 / 焦点在菜单里 → 不执行(既有规则)

### 4. 「首选项:打开键盘快捷方式」(`open-keybindings.spec.ts`)

- 命令 `workbench.action.openGlobalKeybindings`,分类「Preferences / 首选项 / 기본 설정」,标题「Open Keyboard Shortcuts / 打开键盘快捷方式 /
  바로 가기 키 열기」(VSCode「Preferences: Open Keyboard Shortcuts」);无默认键(VSCode ⌘K ⌘S 为和弦,不支持)
- 打开设置并切到快捷键页,焦点落到该页搜索框;设置已打开(哪怕正在别的页)→ 切到快捷键页,不关闭设置
- 焦点请求只用一次:之后在设置里切走再切回快捷键页,不再抢焦点

### 5. 查找 / 替换命令(`open-keybindings.spec.ts` 同文件末尾)

- `actions.find`(Find,⌘F / Ctrl+F)、`editor.action.startFindReplaceAction`(Replace,mac ⌥⌘F,其它 Ctrl+H),`when: editorFocus`
- 执行 = 在活动文本编辑器打开查找面板 / 替换框(焦点留在面板里;「替换」聚焦替换框还是查找框见 `editor-find-widget`);键经命令注册表分发(可改键,查找面板内同样生效,见
  `editor-find-keybindings`);终端里 ⌘F 仍是终端查找(上下文条件不同,不算冲突)

### 6. 「编辑 → 撤销 / 重做」按焦点分派(`menu-undo-routing.spec.ts`、`menu-template.spec.ts`)

VSCode 菜单的撤销 / 重做是 `undo` / `redo` 多实现命令(`UndoCommand.addImplementation`,资源管理器实现
`src/vs/workbench/contrib/files/browser/files.contribution.ts`:`explorerService.hasViewFocus()` 且有可撤销项 → 撤销文件操作,
否则交给下一个实现,最终是原生 / 编辑器撤销)。这里:

- 菜单项 id `undo` / `redo`,不是 role;键位同 Electron role 默认(撤销 CmdOrCtrl+Z;重做 Windows Control+Y,其它
  Shift+CmdOrCtrl+Z)
- 按键触发(`triggeredByAccelerator`:按键已先经 renderer 而未被处理)→ main 直接对获焦的 webContents 原生撤销 / 重做(同原 role 项)。
  renderer 只放行焦点在原生输入框 / 文本域(含终端)的 ⌘Z / ⇧⌘Z,其余都在 renderer 处理并 preventDefault(见下「按键」),所以到这里的
  只有输入框 / 终端
- 鼠标点击 → 发 `window:edit-undo-redo { op, fromPopout }` 给目标主窗(popout 子窗获焦 → 打开它的主窗);DevTools 获焦 / 无可用主窗 →
  直接原生
- macOS:没有获焦窗口,或焦点不在页面(原生保存 / 打开对话框的文本框等;DevTools 获焦除外)→ 按键与点击都
  `Menu.sendActionToFirstResponder('undo:' / 'redo:')` 交给 Cocoa 响应链(VSCode `menubar.ts` `makeContextAwareClickHandler` 的
  `inNoWindow`;`webContents.undo()` 够不到原生面板)。全选同理(`selectAll:`)。其它平台没有该分支
- renderer 按焦点分派(`undoRedoRoute`,移植 VSCode `EditorOrNativeTextInputCommand`(`coreCommands.ts`)+ 资源管理器实现
  (`files.contribution.ts`),按顺序):
  1. 焦点在原生文本输入框(无 type / text / search / url / tel / password / email / number)/ textarea(含编辑器内查找框、文件树改名框、
     终端)→ 经 `window:view-action` 的 `undo` / `redo` 请 main 对该窗口(popout → 该子窗)做 `webContents.undo()` / `redo()`
     (VSCode `runDOMCommand`)。勾选框 / 单选框 / 按钮等非文本输入不算(按非输入框继续往下:Modal 中 → 无操作;原生撤销会撤掉别处输入框的
     文字并把焦点拽出对话框,如移动确认框的「不再询问」)
  2. 有 Modal / 焦点在菜单里 → 无操作
  3. 焦点在资源管理器文件树的行 / 树容器上(改名 / 新建输入框不算)、有工作区、**且有可撤销 / 重做的文件操作**(`hasFileOp`)→
     撤销 / 重做文件操作(同 `explorer.undo` / `explorer.redo`,见 `explorer-file-undo`);没有 → 继续往下(第 5 步:活动编辑器)
  4. 焦点在编辑器正文 → 用编辑器自己的撤销栈(VSCode `CoreEditingCommands.Undo` / `Redo` 的 `runEditorCommand`:`editor.getModel().undo()`;
     栈空即无操作):代码编辑器 / Markdown 源码等 CodeMirror → `@codemirror/commands` 的 `undo` / `redo`;Markdown 编辑(ProseMirror,
     含其代码块)→ 在 ProseMirror 根上派发 `beforeinput` `historyUndo` / `historyRedo`(prosemirror-history 处理)。命令产生的修改
     (切换注释 / 缩进 / 替换 / 还原)与重做都能由菜单撤销 / 重做(Chromium 原生撤销栈没有这些)
  5. 其它(搜索结果树、编辑器 tab、文件树无文件操作…)→ 触发窗口可见编辑器组的活动 tab 若是文本编辑器(代码编辑器 / Markdown 编辑模式)
     → 先聚焦它再按第 4 步撤销 / 重做(VSCode generic-dom 实现:`activeEditor.focus()` 后执行);没有(无 tab / 图片 / Markdown 预览)→
     无操作,焦点不动。**不做原生撤销**:Chromium 原生撤销栈整页共用,会撤掉没有焦点的输入框(如侧栏搜索框)里的文字并把焦点拽过去。
     触发窗口的活动 dock 面板是编辑器区面板(不属于编辑器组)时它就是活动编辑器:冲突比较 tab → 先聚焦「你的版本」(右侧)再撤销 /
     重做(VSCode `codeEditorService.getActiveCodeEditor` 对差异编辑器返回 modified 一侧;唯一的编辑器组被它盖住时同样);欢迎页 /
     设置页等 → 无操作。第 265 轮:此前焦点在差异工具栏 / tab 上时落到 store 活动组(另一个编辑器组),撤掉那里的输入并把焦点拽过去。
     搜索编辑器是编辑器组里的 tab,结果区只读、不是登记的文本编辑器 → 无操作
- 按键(`trackUndoRedoKey`,主窗与 popout 子窗文档的冒泡阶段):⌘Z / ⇧⌘Z(Windows / Linux Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z)冒泡到文档时
  还没人处理(CodeMirror / ProseMirror 键表、树内有文件操作时都已 preventDefault)→ 按上面同一分派;第 1 步放行(不 preventDefault,
  原生撤销照旧:macOS 经菜单 accelerator,其它平台 Chromium 默认处理),其余 preventDefault。焦点在 ProseMirror 正文里时 ProseMirror
  自己总会截住 Mod-z / Mod-y(`captureKeyDown`,栈空也 preventDefault),不经这里;Markdown 编辑模式里点编辑区空白处后焦点在编辑器面板根上,
  此前 ⌘Z 落到原生撤销、清空侧栏搜索框 —— 现在走第 5 步(聚焦正文,栈空即无操作)。终端获焦时保持原行为(xterm 的 textarea)。
  该键在热键分发表里有胜出命令(用户把 ⌘Z 改绑给别的命令)且热键分发会执行它(无 Modal、不在菜单里;popout 子窗只分发子窗命令,
  与热键分发共用 `isHotkeyDispatchedIn` 判定 —— 胜者不是子窗命令时子窗没人执行它,照常兜底)→ 不处理、不 preventDefault,
  交给热键分发:一个按键只分派一个命令,用户绑定优先(VSCode 单表裁决;与两处文档监听的注册先后无关)。默认键位表里没有绑 ⌘Z / ⇧⌘Z 的命令

## 与 VSCode 的差异

- 只取关键入口;没有 打开最近 ▸ 子菜单(打开的是最近文件夹选择器)、Run 菜单、扩展 / 源代码管理等视图(显示 ▸ 运行 = 调试视图)
- 首选项 ▸ 设置 = `workbench.action.openSettings`(命令面板「首选项: 打开设置」,同 VSCode:只打开 / 聚焦,已显示不关);菜单显示的 ⌘, 是
  `settings.toggle` 的生效键位(`menuKeybindings` 的 `MENU_ACCELERATOR_FROM`,改键 / 解绑跟随)。刻意差异:⌘, 在设置已显示时收回(见 `settings-toggle`)
- 帮助 → 键盘快捷方式参考打开设置的快捷键页(VSCode 打开 PDF)
- 选择菜单的「展开行选择」对应 `expandLineSelection`(VSCode 选择菜单是语法级「扩大选区」)
- 编辑菜单保留「全选」(选择菜单也有)
- 撤销 / 重做的「原生输入框」只认文本类 input / textarea(VSCode `EditorOrNativeTextInputCommand` 认任何 input,勾选框获焦也走原生撤销)
- 「关闭窗口」各平台默认都是 ⇧⌘W / Ctrl+Shift+W(VSCode Windows / Linux 主键 Alt+F4、附加 Ctrl+Shift+W;Alt+F4 由系统关窗)。终端获焦时
  Windows / Linux 的 Ctrl+Shift+W 交给 shell(不在 commandsToSkipShell,同 VSCode;此前写死的菜单 accelerator 会抢先关窗)

## E2E

`tests/e2e/app-menu-bar.spec.ts`:E2E 模式下应用菜单为 null,经 main 的 e2e 钩子(仅 `CONTINUO_E2E=1`)读取同一模板、按菜单
路径调用菜单项的 click(与真实点击同一路径),验证 accelerator 跟随改键、主窗 / popout 子窗里执行正确;编辑 → 撤销 / 重做在代码编辑器里
撤销输入后可重做、打开文件后只做命令修改(切换行注释)也能撤销、popout 子窗的代码编辑器里同样生效、Markdown 编辑里撤销后可重做,
文件树聚焦时撤销 / 重做改名,焦点在编辑器 tab / 无文件操作的文件树时撤销 / 重做活动编辑器、侧栏搜索框不变;3000 行文件先选中 3–4 行再点「选择 → 全选」、输入 Z、保存后文件只剩 Z;Markdown 预览聚焦时「选择 → 全选」只选中预览内容;「关闭窗口」默认显示 ⇧⌘W,改键后跟随。
macOS 上撤销 / 重做 / 全选按系统焦点分派(无获焦窗口 → 原生响应链):这几条用例开头(在页面里设焦点之前)先让主窗拿到系统焦点(应用被隐藏
则先 `app.show()`;窗口第一次成为 key window 时 Chromium 会把焦点放到页面第一个可聚焦元素,点菜单前才获焦会丢掉编辑器焦点),点这些菜单项前
再确认目标窗口获焦;拿不到系统焦点(别的应用在前台)→ 记 focus annotation 并跳过,给出明确原因而非无关的断言失败(第 189 轮;
`app.hide()` 后启动的用例照常通过)。

`tests/e2e/undo-focus-routing.spec.ts`(第 6 条「按键」):Markdown 编辑模式无可撤销内容、点回编辑区空白处后 ⌘Z / ⇧⌘Z 不清空侧栏搜索框、焦点交给正文
(E2E 无应用菜单:按键未被 preventDefault 时用例补上菜单 accelerator 的 `webContents.undo()`,即真实应用里的兜底);搜索结果树 / 编辑器 tab
获焦时 ⌘Z 撤销活动编辑器、搜索框不变;搜索框里 ⌘Z 仍撤销搜索框;文件树无文件操作 → 活动编辑器,改名后 → 撤销改名;移动确认框的「不再询问」
勾选框获焦时 ⌘Z 无操作(搜索框 / 编辑器不变、焦点留在勾选框),命令面板(Modal)输入框里 ⌘Z 仍撤销它自己的输入;⌘Z 改绑给 `settings.toggle`
后编辑器 tab 获焦按 ⌘Z 只开 / 关设置,编辑器输入不被撤销;同样改绑后在 popout 子窗编辑器 tab 获焦按 ⌘Z → 撤销子窗编辑器(子窗查找框
不变),主窗不打开设置。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/app-menu.ts` | 菜单模板(纯函数,`acceleratorOf` 可注入) |
| `electron/main/menu-keybindings.ts` | 推送键位的存储、hotkey → accelerator |
| `electron/main/lib/menu-command.ts` | 菜单命令发往哪个窗口、payload;撤销 / 重做的分派(`runEditUndoRedo`) |
| `electron/shared/window-channels.ts` | `MENU_COMMAND_IDS`、`SET_MENU_KEYBINDINGS`、payload 校验 |
| `src/shell/menu-commands.ts` | renderer 执行菜单命令、推送生效键位、撤销 / 重做按焦点分派(菜单点击与未处理的按键 `trackUndoRedoKey`) |
| `src/core-plugins/KeybindingsTabPlugin.ts` | 打开键盘快捷方式命令 |
