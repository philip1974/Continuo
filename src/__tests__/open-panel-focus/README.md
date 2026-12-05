# open-panel-focus(用户打开 / 显示面板后焦点进面板)

VSCode:`workbench.view.output` / `workbench.view.debug` 等「显示视图」命令以 `openView(id, focus=true)` 打开,
焦点落在该视图;`⌘,` 不论设置编辑器是新开还是已在后台 tab,总是聚焦设置搜索框;按快捷键打开视图后立刻打字不丢字。

## 模块

| 文件 | 职责 |
|---|---|
| `src/shell/dock/panel-focus.ts` | `focusPanelContentWhenReady`:微任务里把焦点交给面板内容;内容尚未渲染出落点(新建面板 / lazy chunk 挂起中)→ 观察内容 DOM,出现落点再聚焦;焦点已在内容里(面板自己 autoFocus / requestFocus)不再移动;面板已不是活动面板、用户按下指针、超时 → 放弃。`[data-panel-focus-root]` 是无控件面板的根落点;`[data-panel-empty-focus-root]` 是带操作按钮的空态容器(如调试空态),优先于其中的按钮(见 `51-debug-breakpoint-ui`) |
| `src/shell/dock/dock-api-ref.ts` | 用户入口的唯一落点:`revealDockPanel`(激活已有面板,主窗 / popout 子窗都交焦点)与 `addPanelAndFocus`(新建后交焦点);`openOrFocusPanelNow` / `openOrFocusPanel` 走它们 |
| `src/shell/dock/dock-panel-actions.ts` | `showPanelOfType`(查看:显示输出 / 显示调试)走同一落点;`focusEditorIfFocused`(⇧⌘D)视图已获焦 → 回编辑器 |
| `src/panels/Explorer/explorer-commands.ts` | ⇧⌘E `showExplorerOrFocusEditor`:焦点在侧栏 → 回编辑器,否则 `showExplorer` |
| `src/panels/Editor/editor-groups-actions.ts` | `focusActiveEditorGroupPart` / `focusEditorGroupPart`:焦点回(活动)编辑器组(被编辑器区面板挡住 → 聚焦该面板);⌘1–⌘8 `focusEditorGroup` 与 ⌃` 返回(`src/shell/dock/toggle-terminal.ts`)同用 |
| `src/shell/dock/HeaderActions.tsx` | dock「⋯」菜单:多实例面板(输出 / 调试)新建走 `addPanelAndFocus`,单例走 `openOrFocusPanelNow` |
| `src/panels/Output.tsx` | 空输出面板的根 `tabIndex=-1` + `data-panel-focus-root`(无任何控件时焦点仍进面板);有通道时滚动区 `data-editor-focus-target`(焦点落内容区,不落通道下拉) |
| `src/lib/lazy-panel.tsx` | `preloadableLazy`:预取完成后首次渲染直接用已加载的组件;未加载也不经 Suspense 挂起(React 挂起后至少 ~300ms 才揭示内容) |
| `src/core-plugins/SearchPlugin.ts` / `SettingsPanelPlugin.ts` | 面板组件经 `preloadableLazy`,导出 `preloadSearchPanel` / `preloadSettingsPanel` |
| `src/core-plugins/lazy-category-tab.ts` | 设置默认分类页签内容同经 `preloadableLazy`,随设置预取一并预取(外壳挂载后分类内容不再另挂起) |
| `src/main-app.ts` | 启动后空闲时(`requestIdleCallback`)预取 ⇧⌘F / ⌘, 两个面板 chunk |

## 行为

### 1. 打开 / 显示面板后焦点进面板(`open-panel-focus.spec.tsx`)

- 打开新面板(⌘, / ⇧⌘F / 「⋯」单例 / 插件 `app.dock.openPanel`)→ 面板内容获焦(终端里的焦点移走)
- 新面板内容稍后才渲染(lazy chunk / dockview 门户)→ 渲染出落点时获焦
- 等待期间用户按下指针 / 激活了别的面板 → 不抢焦点
- 面板已把焦点放进自己内容里(autoFocus / 自己的 requestFocus)→ 不改到别的控件
- 已存在但在同组后台 tab 的设置面板,⌘, 重新激活 → 设置搜索框获焦
- 「查看:显示输出」:新建 / 激活已有输出面板 → 焦点进输出面板
- dock「⋯」菜单选「输出」(多实例,新建)→ 焦点进新输出面板
- 空输出面板没有控件 → 焦点落在面板根(`data-panel-focus-root`)
- 有通道的输出面板 → 焦点落在输出内容区(滚动区 `data-editor-focus-target`),不落到标题栏的通道下拉按钮(VSCode `OutputViewPane.focus()`)
- 后台 / agent 建面板(MCP 建终端经 DockReconciler、会话恢复)不经这些入口,不抢焦点(既有规则不变)

### 2. 冷启动按 ⇧⌘F / ⌘, 后立刻打字不丢字(`panel-chunk-preload.spec.tsx`)

- `preloadableLazy`:预取完成后挂载同步渲染出内容;预取前先渲染空、加载完换上(均不经 Suspense 挂起,见 lazy-panel 主题)
- 预取前挂载(走 lazy)的实例在模块加载后父组件重渲染时不换组件类型、不重挂(状态保留)
- 搜索 / 设置面板经 `preloadableLazy`,启动后空闲时预取(与面板 lazy 共用同一加载器 → 同一 chunk)
- 设置的分类页签内容同经 `preloadableLazy`,设置预取时一并预取(设置外壳同步挂载后,分类内容不再另挂起约 300ms)
- 插件市场 / 插件 / 快捷键页签内容同经 `preloadableLazy`,随设置预取一并预取(见 `core-plugins/settings-chunk-parallel.spec.tsx`)

### 3. 侧栏视图命令连按:视图已获焦 → 焦点回编辑器(`view-container-toggle-focus.spec.tsx`)

VSCode `viewsService.ts` `registerOpenViewContainerAction`:侧栏视图容器的打开命令在容器已可见且侧栏有焦点时执行
`editorGroupService.activeGroup.focus()`,否则打开并聚焦视图 —— 连按在视图与编辑器间切换(第 270 轮 B1)。

- 「显示资源管理器」⇧⌘E(`workbench.view.explorer`):侧栏显示且焦点在侧栏里(资源管理器树,或同在侧栏的大纲 —— VSCode 大纲
  属资源管理器视图容器)→ 焦点回活动编辑器组,侧栏不收起;焦点不在侧栏 / 侧栏隐藏 / 从 popout 子窗触发 → 显示并聚焦上次获焦的
  侧栏视图(VSCode `openViewContainer(id, true)` → `ViewPaneContainer.focus()` 优先 `lastFocusedPane`,隐藏侧栏不清它;同 ⌘0 /
  F6 的侧栏落点,`keyboard-focus-parity` 第 10 条):上次是大纲 → 大纲树(侧栏刚显示 → 渲染出来的下一帧),大纲已收起 / 从没
  离开过文件树 → 文件树焦点行(第 272 轮);「新建文件 / 文件夹」无工作区时显示侧栏总落资源管理器的「打开文件夹」
- 「显示调试」⇧⌘D(`workbench.view.debug`,VSCode 运行和调试是侧栏视图容器):调试视图正显示且焦点在它所在的 dock 组里(触发
  命令的窗口)→ 焦点回活动编辑器组,调试视图仍显示;否则照旧激活 / 新建并聚焦
- 「活动编辑器组」落点(`focusActiveEditorGroupPart`):被同 dock 组的编辑器区面板(设置页 / 欢迎页 / 差异 tab,VSCode 里是组的
  活动编辑器)挡住 → 聚焦该面板,不露出后面的编辑器组(同 `isEditorGroupCoveredByEditorArea`);只被终端 / 输出挡住 → 露出编辑器组;
  有活动 tab → 其编辑器,空组 → 组根;挡住的是冲突比较差异 tab → 聚焦其右侧「你的版本」(VSCode `TextDiffEditor.focus()` 聚焦
  modified;`conflictDiffMineViewOf`,不是第一个可编辑区 —— 左侧只读磁盘版本)。组按**触发命令的窗口**取(`editorGroupInDocument`,
  VSCode 按活动窗口的编辑器部件):全局活动编辑器组在 popout 子窗时主窗 ⇧⌘E 回主窗的组,不把焦点请求发到子窗;该窗口没有编辑器组
  → 无操作(第 271 轮)
- ⇧⌘D「焦点在调试视图里」看**任一**调试面板(多实例:焦点在第二个调试面板也回编辑器,第 271 轮)。⇧⌘D 不在 popout 子窗分发
  (`workbench-editor-commands` 第 6 条:效果画在主窗的命令不在子窗分发),调试视图弹到子窗后在子窗按无反应属该登记,不在此修
- 同一落点(`focusEditorGroupPart(组)`,第 271 轮):⌘1–⌘8 聚焦第 N 个编辑器组(VSCode `focusFirstEditorGroup` → `group.focus()`)、
  ⌃` 焦点在终端时回到编辑器(VSCode `toggleTerminal` 隐藏后回活动编辑器)—— 组被设置页等编辑器区面板挡住 → 聚焦该面板、设置页
  仍在前;只被终端挡住 → 露出编辑器组(此前两者直接激活编辑器组面板,把设置页压到后面)
- 不改的同类命令:⇧⌘F 是 `workbench.action.findInFiles`(VSCode 搜索容器自己的打开命令键位永不匹配,⇧⌘F 总是聚焦查询框,不切换);
  ⇧⌘U 显示输出在 VSCode 是面板区容器(已获焦时关闭面板区),Continuo 无面板区、输出是 dock 面板,保持只激活 / 聚焦;Continuo
  没有扩展视图(⇧⌘X)等其它 `workbench.view.*`
- 真机:`tests/e2e/explorer-commands.spec.ts`「⌘⇧E / ⌘⇧D 连按两次」;`tests/e2e/keyboard-workbench-parts.spec.ts`「编辑器组被设置页
  挡住:⌘1 与 ⌃` 从终端返回后设置页仍在前并获焦」;`editor-save-conflict-compare.spec.ts`「⇧⌘E 从树回编辑器、⌘1 → 焦点在差异右侧」;
  `focus-after-close.spec.ts`「popout:用过子窗编辑器后回主窗树,⇧⌘E」;`explorer-commands.spec.ts`「两个调试面板、焦点在第二个」
