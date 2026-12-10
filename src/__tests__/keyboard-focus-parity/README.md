# 键盘焦点与区域导航(VSCode 对齐)

VSCode:代码编辑器里 Tab 缩进、⇧Tab 反缩进(Esc 后 Tab / ⌃M(mac ⌃⇧M)切换「Tab 移动焦点」供键盘用户逃逸);
F6 / ⇧F6(`workbench.action.focusNextPart` / `focusPreviousPart`)在工作台各区域间循环;编辑器移到新窗口后直接获焦;
点背景 tab 的 × 活动编辑器保持焦点;tab 条只有一个 Tab 停靠点(方向键移动),焦点指示为 focusBorder 蓝;
关掉最后一个编辑器后焦点留在空编辑器组;F6 能进空编辑器组;编辑器全弹出到子窗时主窗保留带水印的空编辑器组,F6 可达。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/CodeEditor.tsx` | Tab / ⇧Tab 键表(`indentLines` / `outdentLines`,VSCode ShiftCommand,见 `editor-indentation`):Tab / ⇧Tab 缩进;Esc 后 Tab 交给浏览器移出焦点(CodeMirror 内建 tab focus mode) |
| `src/panels/Editor/codemirror-tab-focus-mode.ts` | 切换常驻「Tab 移动焦点」(mac ⌃⇧M / ⇧⌥M、其它 ⌃M;字母按布局字符,⌥ 变形 / 非拉丁布局按物理键;用户键位占用时让出)+ 读屏播报;经 `codemirror-basic-setup` 挂到代码编辑器与 Markdown 代码块 |
| `src/shell/dock/HeaderActions.tsx` | 弹出到独立窗口成功 → `focusDockPanelSoon` 把焦点交给子窗里的面板内容 |
| `src/shell/dock/group-mru.ts` | 被移除组的活动面板仍在(随组挪进 popout / 别的组)→ 只激活该面板,不回落到同窗别的面板 |
| `src/design/TabNav.tsx` | 关闭按钮 pointerdown / mousedown 不抢焦点 |
| `src/shell/motion/SharedTab.tsx` / `src/styles/dockview.css` | 外层 `.dv-tab` 移出 Tab 顺序(去掉 tabindex,不可聚焦 —— tablist 下可聚焦的只有 role=tab,axe aria-required-children);焦点指示只在 focus-visible 时由 `::after` 显示、用 `--md-focus-ring`,`.dv-tab` / 内层 role=tab 自身不画系统 outline |
| `src/shell/dock/wrap-panel-close.ts` | `activateDockPanel`:面板已是活动组里的活动面板(`api.isActive`)时只撤销排定关闭、不再 setActive(避免 dockview 重挂内容 DOM 丢焦点) |
| `src/lib/content-focus-target.ts` | 面板内容焦点落点选择器(contenteditable / 输入框 / `data-editor-focus-target`)与可见落点查找 `findContentFocusTarget`(跳过隐藏浮层里的输入框),dock 面板聚焦与编辑器 tab 行共用 |
| `src/shell/dock/panel-focus.ts` | 面板内容无可编辑 / 可 Tab 元素时回退到面板根(`[data-editor-panel-root]` / 内容根下 tabIndex=-1 的根元素);空态容器 `[data-panel-empty-focus-root]`(调试空态)优先于其中的按钮 |
| `src/shell/dock/EmptyState.tsx` / `src/shell/dock/group-mru.ts` | 主窗空态(`data-dock-empty`,tabIndex=-1);`isMainWindowDockEmpty` 按主窗内面板数判空 |
| `src/panels/Editor/EditorPanel.tsx` | 关掉最后一个 tab 后焦点给面板根(tabIndex=-1) |
| `src/shell/focus-parts.ts` | F6 / ⇧F6 命令:活动 dock 组 → 状态栏 → 活动栏 → 侧栏循环;popout 子窗里组 tab 栏 ↔ 面板内容 |
| `src/lib/roving-toolbar.ts` / `src/shell/StatusBar.tsx` / `src/shell/IconSidebar.tsx` | 状态栏 / 活动栏 roving tabindex + 方向键(只认有布局盒的项);状态栏 Esc 回编辑器 |
| `src/shell/keyboard-focus-modality.ts` / `src/styles/tailwind.css` | 获焦方式标记 `<html data-keyboard-focus>` 与 `keyboard-focus` 变体(面板根描边) |
| `src/panels/Explorer/explorer-commands.ts` | 聚焦侧栏 `workbench.action.focusSideBar`(⌘0) |
| `src/panels/Terminal/terminal-hotkeys.ts` | F6 / ⇧F6 在终端里让出给命令(VSCode commandsToSkipShell 默认含 focusNextPart / focusPreviousPart) |
| `src/plugins/command-palette/useCommandHotkeys.ts` | 无修饰的功能键(F1–F24)绑定在可编辑控件里照常分发(不是文字输入键) |

## 行为

### 1. 代码编辑器 Tab(`code-editor-tab.spec.tsx`)

- Tab 缩进当前行 / 选区,⇧Tab 反缩进(`indentLines` / `outdentLines`),焦点留在编辑器
- 按 Esc 后紧接着 Tab:编辑器不处理(浏览器默认把焦点移到下一个控件)
- ⌃M(mac ⌃⇧M,另保留 CodeMirror 原键位 ⇧⌥M)切换常驻 Tab 移动焦点模式:开着时 Tab / ⇧Tab 一律移出焦点,再按一次恢复缩进;
  切换时读屏 alert 播报「Pressing Tab will now move focus to the next focusable element」/「Pressing Tab will now insert the
  tab character」(VSCode `editor.action.toggleTabFocusMode`)。M 键同全局快捷键规则认:字母按布局字符(AZERTY 上是标着 M 的键,
  标着「,」的键不算;VSCode macLinuxKeyboardMapper),⌥ 改写了字符(mac 上 ⇧⌥M 的 key 是「Â」)/ 非拉丁布局 / 死键时按物理键 KeyM;
  CodeMirror basicSetup 自带的 toggleTabFocusMode 绑定(其 mac Shift-Alt-m 在真实键盘上匹配不上)去掉,切换一律经这里并播报;
  Markdown 编辑模式代码块同(Crepe 在 basicSetup 前另放的 `keymap.of(defaultKeymap.concat(indentWithTab))` 里的同命令绑定一并去掉,
  否则用户改绑 ⌃M 时这份键表静默切换、用户命令不执行)。用户把同一组合绑给别的命令时让出(不切换、不拦截,交给全局分发执行该命令;VSCode 用户键位压过默认)。
  刻意差异:VSCode 的模式全局共享,这里按编辑器视图,重开 / 切换 tab 后为关
- Markdown「编辑」模式(Milkdown / Crepe):列表项 Tab 缩进 / ⇧Tab 反缩进(缩不进去时不动),代码块内 Tab 缩进,表格里 Tab / ⇧Tab
  换格;其余位置(普通段落、标题、引用等)Tab / ⇧Tab 不改文档也不插空格,按键被吞掉、焦点留在编辑区(离开编辑区用 F6 / ⇧F6;
  `milkdown-writing-keys.ts` 的 `plainTab` / `tableTab`,见 `editor-markdown-writing-keys` 与 `milkdown-list-keys`)—— 与 VSCode 的纯文本
  Markdown 编辑器(Tab 插缩进)不同,属富文本编辑器惯例

### 2. 弹出到独立窗口(`popout-focus.spec.tsx`)

- 弹出成功(addPopoutGroup resolve true)→ 下一个 microtask 里面板仍是活动面板时,子窗里的面板内容获焦;失败 / 已不活动 → 不动焦点
- 源组随弹出被移除(浮动组弹出)时,MRU 不再把同窗别的面板设为活动(终端被激活会自己抢焦点);活动面板随面板走

### 3. 编辑器 tab 关闭按钮(`tabnav-close-focus.spec.tsx`)

- TabNav 关闭按钮的 pointerdown / mousedown 被 preventDefault:点背景 tab 的 × 不把焦点从编辑器移走

### 4. dock tab 条一个 Tab 停靠点(`dock-tab-single-stop.spec.tsx`)

- SharedTab 挂载后外层 `.dv-tab`(dockview 写死 tabIndex=0)改为 -1,Tab 顺序里只剩内层 role=tab(roving:仅活动 tab 为 0)
- `.dv-tab` 获焦指示默认透明,仅键盘焦点(focus-visible)时显示,颜色 `--md-focus-ring`
- 外层 `.dv-tab` 与内层 role=tab 的 `:focus-visible` 自身 `outline: none`(不叠 Chromium 默认系统强调色 / base 层通用焦点环),只由 `::after` 显示

### 5. 关闭最后一个编辑器 tab(`editor-empty-focus.spec.tsx`)

- 焦点在编辑器面板里关掉最后一个 tab → 焦点留在编辑器面板根(空编辑器组),不掉到 body;焦点在面板外 → 不动

### 6. F6 区域切换(`focus-parts.spec.ts`)

- `workbench.action.focusNextPart`(F6)/ `focusPreviousPart`(⇧F6),三语标题,分类「查看」
- 顺序(VSCode `navigationActions.ts` findVisibleNeighbour:编辑器 → 面板 → 辅助栏 → 状态栏 → 活动栏 → 侧栏 → 编辑器,取 Continuo 有的):
  活动 dock 组(活动面板内容,同 `focusPanelContent`)→ 状态栏(roving 停靠点 = 上次聚焦的项,没有则第一个控件)→ 活动栏(同)→
  侧栏(Explorer 树当前项;上次获焦的是大纲 → 大纲树,见第 10 条)→ 循环;
  ⇧F6 反向;不可聚焦 / 隐藏的区域跳过;焦点不在任何区域 → F6 / ⇧F6 都先到活动 dock 组(VSCode 同)
- 活动面板在 popout 子窗时,主窗 F6 不跳过 dock:激活并聚焦主窗(grid / floating)最近使用的组(组 MRU)的活动面板
  (VSCode:主窗 F6 只在主窗自己的区域循环)
- 空编辑器组(关光 tab,内容只剩 tabIndex=-1 的面板根):F6 聚焦面板根(VSCode:F6 落到空编辑器组),不跳过 dock
- 没有可聚焦控件的第三方插件面板 / 插件面板占位同样有面板根(名称 = 面板标题),F6 聚焦它,不跳过 dock;有控件仍落控件
  (见 `dock-plugin-panel-placeholder` 面板焦点;e2e `plugin-panel-focus.spec.ts`)
- 空编辑器的 Welcome 带「打开文件夹 / 显示所有命令」按钮时,F6 仍聚焦编辑器面板根而非第一个按钮(水印入口不抢焦点,Tab 再进);打开了文件时仍优先聚焦可编辑区
- 主窗没有面板(全关光,或所有组都弹出到子窗 —— DockShell 按主窗内面板数判空,显示空态):F6 聚焦主窗空态容器
- 调试面板无会话空态:F6 / ⇧⌘D / 活动栏打开都聚焦空态容器(`data-panel-empty-focus-root`),不落「复制 MCP 配置」按钮(见
  `51-debug-breakpoint-ui`;e2e `keyboard-focus-parity.spec.ts`)
- 活动栏「资源管理器」在侧栏隐藏时按 Enter / 点击 → 显示侧栏并焦点进资源管理器树(同 ⇧⌘E;见 `entry-discoverability` 第 4 条)
- 终端里 F6 / ⇧F6 让出给命令(不发给 shell);编辑器(CodeMirror / ProseMirror)里 F6 照常触发命令
- popout 子窗里 F6 / ⇧F6 也分发(`POPOUT_HOTKEY_COMMAND_IDS`),作用于按键所在子窗(`getCommandDocument`):只在本窗的两个区域间
  切换 —— 组 tab 栏(正显示的 tab,roving tabIndex=0;没有 tab 时落到栏里第一个控件)↔ 面板内容(同 `focusPanelContent`,终端
  走 xterm 焦点句柄);焦点在子窗 body 时先到面板内容。不碰主窗的区域。只有终端的子窗里 Tab 进了 shell,键盘用户靠它到达
  tab 与「更多操作」(VSCode:辅助窗口里 F6 只在本窗口的区域间移动 —— 编辑器 ↔ 状态栏,子窗没有状态栏)

### 7. 再次激活已活动的面板不丢焦点(`reactivate-active-panel.spec.ts`)

- dockview 6 对已活动面板 `setActive` 仍 openPanel → renderPanel,把面板内容 DOM 摘下再挂回,内容里的焦点掉到 body。
  编辑器 tab 行在 editor 面板内容里:键盘 ←/→ 移到另一 tab 后 Enter / Space 激活(editorFocusPulse → DockShell 激活
  editor 面板)焦点随之丢失。VSCode:键盘激活编辑器 tab 焦点留在 tab,Tab 再进编辑区
- `activateDockPanel`:面板是活动组里的活动面板 → 不 setActive(焦点留在原处),仍撤销排定中的关闭;组不是活动组 /
  面板不是组内活动面板 → 照常激活
- 其它重挂触发点:dockview tab pointerdown 只对非活动面板 openPanel;MRU 回落 / F6 / popout 收回在激活后再聚焦内容;
  SharedTab 的 Enter / Space 焦点在 tab 条(内容之外),不受重挂影响

### 8. 状态栏 / 活动栏键盘(`statusbar-activitybar-keyboard.spec.tsx`)

- 活动栏 aside 标 `data-workbench-part="activitybar"`、`role="toolbar"` + `aria-orientation="vertical"`,参与 F6 循环(见第 6 条)
- 两者都是 roving tabindex:整栏只有一个 Tab 停靠点(初始第一项,之后跟随焦点),项增减后仍只有一个。`useRovingTabStops()` 返回
  callback ref,区域根元素挂上 / 换掉时重挂:状态栏隐藏且挂载时无安全项、之后受限模式 / agent 授权才出现的精简状态栏同样只有一个
  停靠点、方向键可移动(此前按 `visible` 重挂,精简状态栏出现时 `visible` 不变 → 每项都是独立 Tab 停靠点、方向键无效)
- 状态栏:←/↑ 上一项、→/↓ 下一项(循环),Home / End 首 / 末(VSCode `workbench.statusBar.focusPrevious` / `focusNext` / `focusFirst` /
  `focusLast`);Esc 把焦点还给活动编辑器(`workbench.statusBar.clearFocus`)
- 状态栏无动作的文字项(工作区名 /「未打开文件夹」、文件名、行 / 词 / 字符统计、渲染为纯文字的插件项;同分支项)照 VSCode
  `statusbarItem`(每项 `role=button`、`tabIndex=-1` 由 ActionBar 管理,无命令的也是)为 `role=button` + `data-disabled`,在 roving 里,
  名称取其文字,Enter / Space 无动作。插件项渲染出元素(可能自带按钮)时外层不套 `role=button`,免得交互元素嵌套
- 活动栏(VSCode 纵向 ActionBar):↑ / ↓ 循环、Home / End;←/→ 不动
- 带修饰键的方向键不处理;经 portal 冒泡上来的按键(区域里打开的弹窗)不移动焦点
- 同一约定适用于其它方向键列表 / tab 条(VSCode 列表与 tab 键位要求修饰键完全匹配):dock tab 条(`SharedTab`)、design
  `handleTablistArrowKeys` / `SegmentedControl`、侧栏分隔条、搜索结果树、调试变量树 —— 带 ⌘ / Ctrl / Alt 的方向(及
  Home / End / 翻页)键不处理、不 preventDefault、不截住冒泡,交给全局绑定(mac ⌥⌘← / ⌥⌘→ 上 / 下一个编辑器只执行一次,
  不再同时切 dock 面板,也不被调试树吞掉);Shift 保持各自原语义。资源管理器树(headless-tree 按键集合完全匹配)、大纲、
  toast、状态栏 / 活动栏本来就如此
- 只认有布局盒的项(VSCode 状态栏只把可见项放进 ActionBar):窄窗口下容器查询隐藏的状态栏项(`@max-lg:hidden` / `@max-md:hidden`)
  不当停靠点,方向键 / Home / End 跳过;状态栏组 `flex-wrap` 把放不下的项整项换到看不见的第二行(仍有布局盒),落在
  `data-roving-clip` 容器框外的项同样跳过(VSCode 状态栏不跳过换走的项,可把焦点移到看不见的项上;这里刻意跳过);这种显隐不改
  DOM → 区域尺寸变化、`data-roving-clip` 组里任一项尺寸变化(ResizeObserver;如光标移到长行末尾位置项变宽把「LF」换走)、
  `data-roving-clip` 组本身尺寸变化(组外的项变宽把组压窄,如右侧插件项文字变长把左组的分支项换走,第 315 轮)时
  重新对账停靠点,F6 / Tab 进区域总落在可见项上。焦点所在的项被换走时焦点留在原地(不自动跳),←/→ 从它的 DOM 位置移到
  最近的可见项(到头循环)、Home / End 到首 / 末可见项,键盘不会困在看不见的项上(第 314 轮)。F6 落到的停靠点聚焦不了
  时退到区域里能聚焦的第一个控件
- **差异(刻意)**:VSCode 状态栏第一次 Esc 先把焦点停在状态栏容器、第二次才回编辑器;Continuo 状态栏容器不可聚焦,一次 Esc 直接回编辑器。
  VSCode 活动栏的视图图标与底部「管理」是两个 ActionBar(Tab 在两组间移动),这里整栏一组

### 9. 面板根落点的焦点指示(`panel-root-focus-indicator.spec.ts`)

- 只经脚本聚焦(tabIndex=-1)的面板根:空编辑器组(`data-editor-panel-root`)、输出面板根(两种状态)、主窗空态(`data-dock-empty`)、
  欢迎页根、资源管理器空文件夹提示 —— 键盘获焦时 1px 内描边 `--md-focus-ring`(负 offset,不被裁),鼠标操作带来的焦点不显示;
  四套主题 token 各有值
- 「键盘获焦」= `:focus-visible` 且获焦时最近一次输入是键盘(`keyboard-focus` 变体,`<html data-keyboard-focus>` 由
  `src/shell/keyboard-focus-modality.ts` 在每次 focusin 时按最近的 keydown / pointerdown 设置,主窗与 popout 子窗各一份):Chromium
  对脚本移焦沿用原焦点的 focus-visible —— 焦点原在编辑器(contenteditable / 文本框)时,鼠标点 ✕ 关掉最后一个 tab 后空编辑器组根
  也算 focus-visible。获焦之后的按键不改标记(同 :focus-visible:焦点不动描边不变)。只用于这批面板根,其它控件的 focus-visible 不变
- VSCode:欢迎页 `.gettingStartedContainer:focus-visible` focusBorder;列表 / 空编辑器组获焦有描边(`editorGroupView.css`
  `.editor-group-container.empty.active:focus`)。**差异(刻意)**:VSCode 空编辑器组描边色 `editorGroup.focusedEmptyBorder` 默认只在
  高对比主题有值、编辑区全空时不画;这里四套主题都画 focusBorder(键盘用户 F6 / ⌘W 后要能看到焦点在哪)

### 10. 聚焦侧栏(`focus-sidebar.spec.ts`)

- `workbench.action.focusSideBar`(VSCode `sidebarActions.ts` FocusSideBarAction,`Focus into Primary Side Bar`,⌘0 / Ctrl+0),分类「查看」,三语
- 侧栏已显示 → 按 F6 的侧栏落点聚焦(文件树当前项 / 第一个控件);隐藏 → 先显示,再同「显示资源管理器」聚焦(树就绪后 / 无工作区时下一帧)
- 侧栏落点记得上次获焦的视图(第 271 轮;VSCode `viewPaneContainer.ts` ViewPaneContainer.focus 优先 `lastFocusedPane`):
  焦点最后在大纲(树 / 过滤框 / 标题栏)→ ⌘0、F6 / ⇧F6 进侧栏回到大纲树(无行时大纲过滤框);大纲已收起 / 无可聚焦内容 →
  忘掉它(VSCode 收起视图清掉 lastFocusedPane),回退文件树当前项;焦点回到资源管理器(含其标题栏按钮)后恢复文件树落点。
  视图容器标 `data-sidebar-view`,ExplorerSidebar 的 focusin 经 `noteSidebarFocus` 记录(宽度拖拽条不属于任何视图,不改记录)。
  侧栏隐藏时的 ⌘0 与「显示资源管理器」⇧⌘E(含活动栏「资源管理器」按钮、状态栏「侧栏已隐藏」)显示侧栏后同样回到它(VSCode
  FocusSideBarAction 先显示再 `viewlet.focus()`,隐藏侧栏不清 lastFocusedPane;第 272 轮,`focusLastSidebarView`);「新建文件 /
  文件夹」无工作区时显示侧栏先忘掉它(`forgetLastSidebarView`,VSCode explorer.newFile 聚焦资源管理器视图)。
  大纲还在解析(侧栏隐藏时大纲不解析,隐藏期间换了活动文档 → 显示后的下一帧新文档还没解析完;第 273 轮 A1)→ 落到解析中的大纲树
  (`aria-busy`,无行 tabindex=-1),其获焦转成「聚焦到大纲视图」请求,解析完聚焦树(VSCode `outlinePane.focus()` 等
  `_editorControlChangePromise` 再 `domFocus`);不清记录、不回退文件树。解析失败 / 换文档 / 收起 / 隐藏侧栏照该请求的规则作废
  (见 `markdown-outline` 第 2 条),不永远挂起;解析结果确定无内容(没有标题)/ 解析失败 → 树卸载,焦点仍在它上面或已落 body
  时回退文件树(第 274 轮 A1),焦点已被移走不动。
  e2e:`tests/e2e/markdown-outline.spec.ts`「大纲获焦后 ⌘0 / F6 / ⇧F6 …」「⇧⌘E / 侧栏隐藏时 ⌘0 …」「侧栏隐藏期间换了活动文档 …」
  「侧栏隐藏期间换到没有标题的 Markdown …」
- ⌘0 归它:重置缩放只剩 VSCode 的 ⌘Numpad0(菜单「显示 › 重置缩放」把 ⌘NumPad0 写进标签、不设 accelerator —— macOS 上 `num0`
  accelerator 会被主键盘 ⌘0 触发;见 `src/__tests__/window-zoom/`、`src/__tests__/app-menu-bar/` 第 2 条)
- 终端里 ⌘0 让出(带 Meta),Win/Linux 的 Ctrl+0 照常进 shell(不在 VSCode commandsToSkipShell 默认列表)
- popout 子窗里 ⌘0 也分发(`POPOUT_HOTKEY_COMMAND_IDS`;第 330 轮 B3,此前子窗按 ⌘0 无反应):侧栏只在主窗 → 先激活主窗
  (`focusMainWindowFromPopout`,同 ⇧⌘E「显示资源管理器」)再按上面的落点聚焦侧栏(VSCode 辅助窗口里 ⌘0 同样激活主窗聚焦侧栏)。
  e2e:`tests/e2e/keyboard-workbench-parts.spec.ts`
- 图片预览获焦时 ⌘0 仍是「适应窗口」(视图自己的键,先于全局快捷键)

## 端到端

- `tests/e2e/keyboard-focus-parity.spec.ts`:代码编辑器 Tab 缩进、Esc+Tab 移出;编辑器里 F6 → 状态栏 → 侧栏 → 回编辑器;
  空编辑区 F6 进编辑区;编辑器 tab 上 ←/→ + Enter / Space 激活后焦点留在 tab,Tab 进入编辑区
- `tests/e2e/keyboard-workbench-parts.spec.ts`:F6 循环经过活动栏;状态栏 ←/→ / Esc;空编辑器组键盘获焦有可见描边(截图);
  ⌘0 聚焦侧栏、⌘1 回编辑器、缩放后 ⌘0 不重置缩放;命令面板「聚焦通知」→ 通知里 Esc 还回焦点(两条通知 ↑ 后 Esc 仍回编辑器);
  460px 窗口里停靠点所在项被隐藏后 F6 仍进状态栏、→ 走遍可见项 / Home / End;鼠标点 ✕ 关最后一个 tab 空组无描边、⌘W 后有
