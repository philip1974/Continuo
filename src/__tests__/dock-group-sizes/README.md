# dock-group-sizes(只用鼠标调整组大小:双击分隔条等分 / 双击 tab 展开 / 最大化组)

行为契约:**不用键盘也能把组等分、把一个组撑大、最大化一个组**,对齐 VSCode 编辑器组。作用于 dock 主窗网格里的所有组
(编辑器组与终端等面板同在一个 dockview 网格);floating / popout 组不在网格里,不参与。

## VSCode 参照

- 分隔条双击:`Sash.onDidReset` → `SplitView.onDidSashReset` → `Grid.onDidSashReset(location)`:左(上)侧视图有 preferred 尺寸
  → 恢复它,否则右(下)侧;都没有(编辑器组没有)→ `gridview.distributeViewSizes(parentLocation)`,只等分**该分隔条所在那一排**
  (同一 splitview),不递归。侧栏 `SidebarPart.preferredWidth` = max(最佳宽, 300),面板 `PanelPart.preferredHeight` = 容器高 40%、
  `preferredWidth` = max(最佳宽, 300)。
- 双击 tab:`multiEditorTabsControl` —— 预览(未 pinned)tab → `pinEditor`;pinned tab → 按
  `workbench.editor.doubleClickTabToToggleEditorGroupSizes`(默认 `'expand'`)调 `EditorPart.toggleExpandGroup`:
  该组已展开(`gridWidget.isViewExpanded`:沿途每一级的其它可见兄弟都是最小尺寸)→ `arrangeGroups(EVEN)` =
  `gridWidget.distributeViewSizes()`(整个网格递归等分);否则 `arrangeGroups(EXPAND)` = `gridview.expandView`(沿途每一级
  `resizeChild(index, +∞)`,兄弟缩到最小)。组数 < 2 → 不动。双击后 `EventHelper.stop`(不再冒泡给 tab 栏)。
- 最大化组:`workbench.action.toggleMaximizeEditorGroup`(标题「Maximize Group」/ 最大化后「Unmaximize Group」,前置条件:
  多个编辑器组或已最大化)。VSCode 把它放在编辑器标题栏「…」菜单;Continuo 的 dock / 编辑器 tab 栏没有这个溢出菜单,
  放在 **tab 右键菜单末尾**(单独一组)。

## 行为

1. **双击组之间的分隔条**(dockview `.dv-sash`):其它排不动(如右列上下拆分后双击上下之间的分隔条,左右宽度不变)。改动经
   `onDidLayoutChange` 通知(布局照常持久化)。第 300 轮 B2 起按 VSCode `onDidSashReset` 先看首选尺寸(此前一律等分:侧栏 280 +
   编辑器 672 双击 → 476 / 476):
   - 分隔条两侧类别不同(编辑器组 / 侧栏组 / 其它组(终端等)/ 混放分支,类别同 5)时,左(上)侧有首选尺寸 → 恢复它,否则右(下)侧:
     侧栏组(搜索 / 调试)首选宽 = 侧栏默认宽 280(`SIDE_PANEL_INITIAL_WIDTH`,同资源管理器侧栏默认宽);其它组(终端、输出等
     VSCode 面板区视图)首选高 = dock 区高 40%、首选宽 300;编辑器组、混放分支没有首选尺寸。如侧栏 400 + 编辑器 → `[280, 672]`;
     编辑器 370 + 下方终端 370 → 终端 296;编辑器 | 终端横排 952 → `[652, 300]`。差值只由分隔条另一侧的子节点吸收,同排其它
     子节点不变(第 301 轮 A1;VSCode 编辑器部件 `LayoutPriority.High` 吸收,侧栏 / 面板不连带改变;此前 dockview `resizeView`
     把差值给该排最后一个组):`[400(搜索), 500(编辑器), 300(终端)]` 双击搜索 / 编辑器之间 → `[280, 620, 300]`(此前
     `[280, 500, 420]`);`[400(编辑器), 500(终端), 300(右侧搜索)]` 双击编辑器 / 终端之间 → `[600, 300, 300]`(此前
     `[400, 300, 500]`)。受两侧最小尺寸约束;有隐藏的组(最大化)时不动。
   - 两侧同类(都是编辑器组、都是终端…)或都没有首选尺寸 → 只在那一排与两侧同类的子节点之间等分,其它子节点不动(VSCode 编辑器
     网格、终端拆分各在自己的 splitview 里)。如 `[280(搜索), 200, 472]` 双击两编辑器组之间 → `[280, 336, 336]`。
   - 刻意差异:侧栏首选宽取侧栏默认宽 280(VSCode max(视图最佳宽, 300));面板容器高取 dock 区高(VSCode 主容器高)。
     吸收差值的是分隔条另一侧的组(不论类别);VSCode 由高优先级的编辑器部件吸收(侧栏、面板与编辑器部件之间只有一条分隔条)。
2. **双击 tab**:
   - dock tab(终端 / 编辑器组 / 设置等面板,`SharedTab`):dock 面板没有预览态 → 总是切换组大小:未展开 → 展开(其它组缩到最小);
     已展开 → 整个网格等分。双击 tab 上的关闭 / 退出最大化按钮不算。
   - 编辑器文件 tab(`EditorHeader`):预览 tab → 转常驻(不改组大小,见 `editor-preview-tab`);常驻 tab → 对该编辑器组所在的
     dock 组切换大小(同上)。
   - 网格里只有一个组 → 不动。
   - **编辑器组只在编辑器组之间**(第 300 轮 B1;VSCode `toggleExpandGroup` / `arrangeGroups` 作用于编辑器网格,终端面板 / 侧栏
     不在其中,编辑器组数 < 2 不动;第 209 轮只改了激活展开 `restoreMinimizedGroup`,这两个兄弟入口漏改):编辑器组 = **含编辑器**
     区面板的 dock 组(混放终端 / 输出等 tab 的也算,同 3 的计数;计数、展开、等分、是否已展开用同一判定,第 301 轮 A1:此前
     计数含混放组、展开 / 等分却跳过它 → `[300(编辑器), 652(混放 editor:2 + 终端)]` 双击组 1 无反应)。不足 2 个 → 不动;展开只把
     沿途**含编辑器组**的兄弟子树缩到最小,已展开时只在各排含编辑器组的子节点之间等分(递归);是否已展开也只看含编辑器组的兄弟。
     编辑器组与终端等混排的分支(如右列「编辑器 / 下方终端」)在它所在那一排算编辑器网格的一个单元(VSCode 终端在面板区,那一格
     就是其中的编辑器组),整体参与压缩与等分,分支内部终端等不含编辑器组的子节点尺寸不变;终端、侧栏等不含编辑器组的子节点 /
     分支尺寸不变(第 307 轮 A1:此前写作「编辑器与其它组混排的分支尺寸不变」,本意是终端 / 侧栏尺寸不被编辑器组的展开等分带动,
     但展开、等分、是否已展开对混排分支口径不一:`[476(编辑器), 476(右列:编辑器 / 终端)]` 双击右组 → `[100, 852]` 后,再双击右组、双击左组、激活左组都停在
     `[100, 852]`;现按「操作前后对称、可逆」:双击右组 → `[100, 852]`,再双击 → `[476, 476]`,双击 / 激活左组 → 左组展开、右列
     缩到最小,终端高始终不变)。如单编辑器组 + 下方终端 370 / 370 双击 → 不动(此前 670 / 70);`[280(搜索), 200, 472]` 双击组 1 →
     `[280, 572, 100]`,再双击 → `[280, 336, 336]`(此前侧栏也被等分 317 / 317 / 318);两编辑器组 + 下方整行终端 → 终端高不变;
     `[300, 652(混放)]` 双击组 1 → 混放组缩到最小,再双击 → `[476, 476]`。终端等其它组的 dock tab 双击仍按整个网格(VSCode 面板区
     视图没有对应操作,沿用原行为)。
3. **tab 右键菜单末尾「最大化组」**(dock tab 与编辑器 tab 都有;三语 `shell.tab.ctx.maximize_group`):最大化该组(dockview
   原生 `maximizeGroup`,同 ⇧⌘Enter 终端缩放);已最大化时该项为「取消最大化组」(`unmaximize_group`)→ 还原。组不在主窗网格里 /
   网格里只有它一个组 → 不列。编辑器组按编辑器组计数(第 300 轮 B1;VSCode 前置条件「多个编辑器组或已最大化」):单编辑器组 +
   终端 / 侧栏 → 不列,「最大化编辑器组」命令无操作(此前执行后终端被隐藏)。计数(含 2 的双击)按**含编辑器**的组:输出等视图作为
   tab 落进另一编辑器组后那仍算编辑器组(VSCode 视图在面板区,编辑器组数不变),最大化照常可用。
   - 刻意差异:dockview 最大化隐藏网格里所有其它组(含终端、侧栏);VSCode 只在编辑器网格里最大化,面板 / 侧栏不动。
4. **组最小高 70**(第 170 轮 B5;VSCode 编辑器组 `DEFAULT_EDITOR_MIN_DIMENSIONS.height` = 70,组头 35 + 一行内容;Continuo 组头 36):
   dockview 默认 100,最小窗口(dock 区约 210 高)纵向三组放不下、第三组几乎看不见。所有组(已有、新建、从布局恢复)经
   `trackGroupMinimumHeight` 设组约束 `minimumHeight: 70`(dockview 无全局组约束选项)。e2e `window-min-size-layout`
5. **加组 / 删组不把整排均分**(第 208 轮 B1;VSCode `workbench.editor.splitSizing` 默认 `'auto'`:`EditorPart.addGroup` →
   `gridWidget.addView(…, Sizing.Auto)`、`doRemoveGroup` → `removeView(…, Sizing.Auto)`;`SplitView.addView / removeView`
   遇 auto:`areViewsDistributed()`(该排各视图差 ≤ 2px)→ distribute,否则 split):
   - 「等宽」判断与等分只在那一排里与增删的组**同类**的子节点之间(编辑器组 / 侧栏组 / 终端等其它组;全是编辑器组的子树算
     编辑器组,混放算其它;没有同类 → 整排),其它类尺寸不变(第 209 轮 A1;VSCode 编辑器网格里只有编辑器组,终端面板 / 侧栏
     不在其中)。如 `[476(编辑器), 476(终端)]` ⌘\ → `[238, 238, 476]`;`[400, 400(编辑器), 400(终端)]` 关组 1 → `[800, 400]`。
     组的类别按组内**全部**面板判定(全是编辑器区面板 → 编辑器组;全是侧栏 → 侧栏组;否则其它),不随活动 tab 变化(第 210 轮
     A1):`[476(编辑器), 476(混放 editor:2 + 终端)]` ⌘\ → 不论混放组活动 tab 是哪个都是 `[238, 238, 476]`。编辑器区面板 =
     编辑器组面板 + 注册时明确声明 `editorArea: true` 的面板(设置页、保存冲突对比、欢迎页),VSCode 里
     它们都是编辑器组里的编辑器(第 211 轮 A1):`[476(编辑器 + 设置 / 冲突比较 / 欢迎页 tab), 476(editor:2)]` 在 editor:2 拆分 →
     `[317, 318, 317]`。第三方插件面板与未注册类型(除非注册显式声明 `editorArea`)算其它(VSCode 面板区的扩展视图不是编辑器;
     第 212 轮 A1):编辑器 640 + 下排「终端 | 插件面板」100,激活插件面板 → 不展开,编辑器仍 640、下排仍 100。
   - 加组:那一排原本等宽 → 等分;否则新组与**参照组**对半分参照组原来的尺寸,其它组(含终端、侧栏等非编辑器组)不变。如
     `[238, 714]` 在组 1 ⌘\ → `[119, 119, 714]`。拆出与该排垂直的新组(向下拆分右组)→ 各列宽不变、参照组上下对半。
   - 删组(关闭空组 / 关掉组内最后一个文件 / 合并组 / 组移到 popout):那一排原本等宽 → 等分;否则尺寸并给左(上)邻组,第一个
     组则给右(下)邻组(`Grid.removeView`:`Sizing.Auto(index === 0 ? 1 : index − 1)`)。如 `[467, 167, 318]` 关组 3 →
     `[467, 485]`。只剩一个子节点的那一排并入上一级时上一级尺寸不变。
   - 移动组(把 dock tab 拖到别的组边缘且源组只有它 → dockview 整组移动)= 先删后加。
   - 参照组:拆分命令 / tab 右键拆分 / 移动编辑器到新组 / ⌘N 新建组 / 资源管理器与 Finder 拖到组边缘(都经 `splitEditor`)
     记下源组;dock tab 拖到组边缘记下 `onWillDrop` 的目标组与被拖的组;其它入口(终端拆分等 `addPanel` 带 position)没有记录 →
     新组左(上)侧紧邻的组,没有则右(下)侧。
   - 刻意差异:邻组是侧栏组(搜索 / 调试)时删组尺寸改给另一侧邻组(VSCode 侧栏不在编辑器网格里,不会吃到编辑器组的宽);侧栏组
     自身的增删 / 移动不按此规则调(它带初始宽加入、关掉时由 side-panel-width 记宽,见 workspace-search 1a);整体换布局
     (fromJSON:启动恢复、重置布局)、有组被隐藏(最大化)时不调;同一时刻增删多个组不调(保持 dockview 均分)。
6. **激活被缩到最小的编辑器组 → 展开**(第 208 轮 B2;VSCode `doSetGroupActive` → `doRestoreGroup`:组宽或高等于最小值 →
   `arrangeGroups(EXPAND)`):所有激活路径(⌘1…⌘8、点击、打开编辑器、组间导航)经 dockview `onDidActiveGroupChange`;
   只对含编辑器区面板的 dock 组(VSCode 只管编辑器组;含设置 / 冲突比较 / 欢迎页 tab 的照常展开,第 211 轮 A1;混放终端等视图
   的组也算,不随活动 tab 变化,与 2 的双击展开同一判定,第 301 轮 A1),只在主窗网格里、网格里至少 2 个**编辑器**组时(VSCode
   `arrangeGroups` 组数 < 2 不动)。如 `[476, 476]` 双击组 2 的 tab 展开 → ⌘1 → 组 1 展开、组 2 缩到最小。
   - 只在编辑器组之间重新分配(第 209 轮 A1;VSCode `expandView` 作用于编辑器网格,终端面板 / 侧栏不在其中):沿路径每一级只在
     该组处于最小的那个方向上调(组只是宽最小 → 只调横排),只把含编辑器组的兄弟子树(含编辑器与终端混排的分支,同 2)缩到最小、
     让出的尺寸给该组;终端、侧栏等不含编辑器组的兄弟尺寸不变(侧栏宽不变,也就不会被记成用户宽)。如单编辑器组 + 下方终端:不动;
     左右两编辑器组 + 下方终端、左组宽最小:只调两编辑器组的宽,终端高不变;`[280(搜索), 572, 100]` 激活组 3 → `[280, 100, 572]`;
     `[最小(编辑器), 476(混放), 编辑器]` 激活组 1 → 混放组与右侧编辑器组都缩到最小(不论混放组活动 tab;第 301 轮 A1 前混放组不变);
     `[最小(编辑器), 852(右列:编辑器 / 下方终端)]` 激活左组 → `[852, 100]`,终端高不变(第 307 轮 A1 前右列不压,左组停在最小)。
   - 刻意差异:VSCode `expandView` 在编辑器网格内沿途每一级都展开(两个方向);这里只调处于最小的方向。
   - 刻意差异:编辑器组最小宽仍是 dockview 默认 100(VSCode `DEFAULT_EDITOR_MIN_DIMENSIONS.width` 220)。dock 组里编辑器与终端等
     面板可混放(组约束按 dock 组而非面板),且侧栏让位(`sidebarMaxWidthFor`)、`dock-minimum-width`、窄窗口布局都按 100
     计算;改 220 会使最小窗口下三组并排放不下并连带改动侧栏让位规则,超出缺陷修复范围。最小值判断按组自己的 `minimumWidth`
     / `minimumHeight`(高 70,见 4),与 VSCode 同一判据。
7. **分隔条的指针与悬停反馈**(第 244 轮 B4;VSCode `sash.css` / `sash.ts`):
   - 悬停光标:竖向分隔条(左右两组之间)`col-resize`、横向 `row-resize`(VSCode mac 光标;同侧栏分隔条 `cursor-col-resize`;
     dockview 默认 `ew-resize` / `ns-resize`)。已在极限(`dv-minimum` / `dv-maximum`)保留 dockview 的 e/w/n/s-resize(同 VSCode)。
   - 拖动期间全局强制光标(VSCode `onPointerStart` 注入 `* { cursor: X !important; }`,松开移除):dockview 拖动时视图
     `pointer-events: none` 且不设全局光标,此前拖过极限、指针离开分隔条后变回箭头。`trackSashDragCursor`(网格根上的
     pointerdown 委托,禁用的分隔条不算)在 pointerup / pointercancel / contextmenu(同 dockview 的结束条件;指针在窗口外松开
     document 照样收到 pointerup)时移除。窗口失焦**不**移除(第 245 轮 A1):dockview 拖动不因失焦结束,失焦就撤光标会让拖动继续而
     光标变回箭头;VSCode `sash.ts` 也只在 pointerup 移除样式、不监听 blur。侧栏分隔条同样改为全局强制(`use-column-resize`;它在
     失焦时连拖动本身一起结束,光标随之撤销,两者一致)。
   - 悬停 / 拖动高亮:`--dv-active-sash-color` = 侧栏分隔条 `hover:bg-sash-hover`,同一 token `--md-sash-hover`(theme.css;
     亮 / 暗 primary 40%,HC 两套不透明 `--md-focus-ring` = VSCode `sash.hoverBorder` = `focusBorder`,见 `high-contrast-theme`;
     dockview 默认 transparent)。
   - 禁用的分隔条(`dv-disabled`,两侧都不能再变,如窗口太窄时)悬停 / 按下不高亮、光标 default(第 245 轮 A1;VSCode
     `.monaco-sash.disabled { cursor: default; pointer-events: none }`):dockview 自带悬停规则写的是 `:not(.disabled)`,禁用类实为
     `dv-disabled`,排除从未生效 → dockview.css 对 `.dv-sash.dv-disabled` 把 `--dv-active-sash-color` 置透明;光标沿用 dockview 的
     `dv-disabled { cursor: default }`(col / row-resize 只给 `dv-enabled`)。
   - 刻意差异:非 mac 也用 col / row-resize(同侧栏;VSCode 非 mac ew / ns-resize);拖到极限时 VSCode 换 e/w/n/s-resize,这里
     拖动期间保持 col / row-resize;悬停高亮延迟沿用 dockview 0.5s(VSCode 300ms);亮 / 暗悬停色 primary 40%(VSCode 不透明
     focusBorder;第 244 轮登记,HC 下照 VSCode 不透明);禁用分隔条不设 pointer-events:none(只清高亮,dockview 已是 default
     光标);popout 子窗里的分隔条不强制全局光标(dockview 拖动监听挂在主窗 document 上)。

## 实现

| 文件 | 职责 |
|---|---|
| `src/shell/dock/group-sizes.ts` | `distributeSashSizes` / `trackSashReset`(网格根元素上的 dblclick 委托)/ `isGroupExpanded` / `toggleExpandGroup` / `canMaximizeGroup` / `toggleMaximizeGroup` / `groupSizeMenuEntries`。dockview 6 无公开 API:经 `api.component.gridview` 的 BranchNode(`children` + `splitview`)调 `distributeViewSizes` / `resizeChild`,再按拖动分隔条结束同一路径(`_onDidChange`)通知布局变化;内部结构不符 → 静默不动 |
| `src/shell/dock/group-split-sizing.ts` | `trackGroupSplitSizing`(每次布局后记下网格结构与尺寸;组集合 / 结构变化后的微任务里按上一份记录算 VSCode Auto 目标尺寸,经分支 `resizeChild` 写回;激活的编辑器组在最小尺寸 → `restoreMinimizedGroup`)/ `noteSplitReference`(`splitEditor` 与 `onWillDrop` 记参照组) |
| `src/shell/dock/DockShell.tsx` | onReady 注册 `trackSashReset` / `trackSashDragCursor` / `trackGroupMinimumHeight` / `trackGroupSplitSizing` |
| `src/lib/drag-cursor.ts` | `forceDragCursor`:拖动期间注入全局光标样式,返回释放函数(dock 与侧栏分隔条共用) |
| `src/styles/dockview.css` | 分隔条 col / row-resize 光标、`--dv-active-sash-color`(= `--md-sash-hover`)、禁用分隔条不高亮 |
| `src/styles/theme.css` | `--md-sash-hover`(四套主题)/ `bg-sash-hover` utility(侧栏分隔条 `ExplorerSidebar` 用) |
| `src/shell/motion/SharedTab.tsx` | dock tab 双击 + 右键菜单项 |
| `src/panels/Editor/EditorHeader.tsx` | 编辑器常驻 tab 双击 + 右键菜单项 |

## 规范

- `group-sizes.spec.ts`:真实 dockview —— 分隔条等分(只等分那一排)、真实 dblclick 委托、展开 / 等分切换(含嵌套)、单组不动、最大化 / 取消、浮动组不可最大化;编辑器组展开 / 等分 / 最大化只在编辑器组之间(单编辑器组 + 终端 / 侧栏不动、侧栏宽与终端高不变、另一组混放终端 tab 时照常展开 / 等分、`[编辑器 | 右列(编辑器 / 终端)]` 展开再双击等分、双击左组展开左组);分隔条双击侧栏回 280、终端高 40% / 宽 300(差值只给分隔条另一侧,三组横排时第三组不变)、两编辑器组之间只等分编辑器组
- `tab-double-click.spec.tsx`:dock tab 双击 / 双击关闭按钮 / 右键最大化;编辑器常驻 tab 双击展开、预览 tab 双击只转常驻、右键最大化;单编辑器组 + 终端双击不动、右键无「最大化组」
- `group-split-sizing.spec.ts`:真实 dockview —— 拆分对半分参照组 / 等宽时等分 / 按记下的参照组 / 无记录取左邻 / 垂直拆分;删组并给左邻、第一个给右邻、等宽时等分、左邻是侧栏组给右邻;移动组先删后加;fromJSON 不动;等宽 / 等分只在同类组之间(编辑器与终端并排拆分 / 关组终端不变);激活最小编辑器组展开、终端组不展开、不在最小不动、单编辑器组 + 终端不动、两编辑器组 + 下方终端终端高不变、搜索侧栏 + 两编辑器组侧栏宽不变;混放组(编辑器 + 终端)拆分等分按全部面板算其它类、激活展开算编辑器组(第 301 轮),都不随其活动 tab 变化;左组旁是「编辑器 / 终端」右列时激活最小的左组 → 右列缩到最小(第 307 轮);含冲突比较 / 设置 / 欢迎页 tab 的组算编辑器类(拆分等分、激活展开)
- `sash-drag-cursor.spec.ts`:`forceDragCursor` 注入 / 释放;`trackSashDragCursor` 竖向 col-resize / 横向 row-resize、极限仍强制、
  禁用不强制、pointerup / pointercancel / contextmenu 移除、窗口失焦不移除;dockview.css 光标、悬停色 token、禁用分隔条不高亮
- e2e `tests/e2e/dock-group-sizes.spec.ts`:真实鼠标双击分隔条等分、双击 tab 展开再等分(含「左编辑器 | 右列(编辑器 / 终端)」展开 → 等分、展开后点左组 tab 左组展开)、右键最大化组;分隔条悬停 col-resize、
  悬停色 = 侧栏分隔条悬停色、拖过极限时指针下元素计算光标仍 col-resize、松开后恢复;拖动中窗口失焦拖动与全局光标继续、松开才撤;
  4 组 + 440 宽窗口下禁用分隔条悬停 / 按下背景透明、光标 default;hcDark / hcLight 下 dock 与侧栏分隔条悬停色 = 不透明 focusBorder
- e2e `tests/e2e/editor-group-split-sizing.spec.ts`:两组不等宽时 ⌘\ 对半分源组、另一组不变;三组不等宽关最右组宽度给相邻组、最左组不变;双击组 2 tab 展开后 ⌘1 组 1 恢复;单编辑器组 + 下方终端拖到最小高后点编辑器终端高不变;搜索侧栏 + 两编辑器组右组最小后 ⌘2 侧栏宽不变
