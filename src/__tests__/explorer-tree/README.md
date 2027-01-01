# explorer-tree (M-Explorer Step 4)

行为契约:**资源管理器 UI 层**(Explorer 容器 + EmptyWorkspace + FolderTree + FileRow)。

本主题**只测 `tree-config.ts` 的纯逻辑**(dataLoader + 配置工厂),
React 组件渲染 / 虚拟滚动 / 真键盘交互留 Step 7 smoke E2E。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/tree-config.ts` | `createTreeConfig({ root, fs })` 工厂,组装 headless-tree 的 TreeConfig |
| `src/panels/Explorer/index.tsx` | 容器:根据 `workspaceRoot` 路由 EmptyWorkspace ↔ FolderTree |
| `src/panels/Explorer/EmptyWorkspace.tsx` | 中央"打开文件夹"按钮,调 `fs.selectDirectory` |
| `src/panels/Explorer/FolderTree.tsx` | `useTree` + `@tanstack/react-virtual` |
| `src/panels/Explorer/FileRow.tsx` | 单行(`Folder` / `Document` 图标 + 名称 + 状态) |

## 关键行为(tree-config 层)

- `rootItemId` 等于传入的 `root`
- `features` 启用:`asyncDataLoaderFeature` + `selectionFeature` + `hotkeysCoreFeature`
- `dataLoader.getItem(root)` 返回构造的 root entry(`name` = `basename(root)`,`isDirectory: true`)
- `dataLoader.getChildrenWithData(parentPath)` 调 `fs.listDir(parentPath)`:
  - 成功:把 `FileEntry[]` 映射为 `{ id: entry.path, data: entry }[]`
  - 失败:返回 `[]`,`onIpcWarn(message, code, 该目录)` 回调被调(默认 console.warn)
  - `showHidden()` 返回 false 时去掉 `.` 开头的项(每次加载时读取;缺省不过滤)。在 loader 层而非只在渲染时过滤:
    headless-tree 的 ↑/↓/Home/End、全选、Shift 范围选都基于 `tree.getItems()`,须与渲染一致
  - 每次结果回报 `onChildrenLoad(itemId, failure | null, entries?)`(成功 null + 原始列表,未按隐藏 / 排序处理;失败 / 抛错带
    code + message),调用方据此区分读取失败与空目录
- `dataLoader.getItem(child)`(非 root)调 `fs.listDir(parent)` 查找,找不到时降级返回最小信息
- `getItemName(item)` 返回 `item.getItemData().name`
- `isItemFolder(item)` 返回 `item.getItemData().isDirectory`
- 重命名:IME 组合中(`isComposing` / `keyCode 229`)的 Enter / Escape 不提交、不中止(覆盖 `hotkeys.completeRenaming` / `abortRenaming`,须带全 preset 字段);普通 Enter / Escape 照常
- headless-tree 预设热键里 VSCode 资源管理器没有的关掉(照抄 hotkey、`isEnabled` 恒 false;第 256 轮):`expandAllFeature` 的
  Ctrl+Shift+-(含小键盘 -,递归折叠选中文件夹;mac ⌃⇧- 是「前进」,库原生 keydown 不阻止冒泡 → 此前一键既折叠又前进)与
  Ctrl+Shift+小键盘+(递归展开选中文件夹),`selectionFeature` 的 Ctrl+Space(切换选中;VSCode `list.toggleSelection` 是 mod+shift+Enter)。
  `expandAllFeature` 本身保留(「全部展开」/「全部折叠」用)。保留的预设:↑ / ↓ / ← / Home / End / Shift+↑↓ / F2(与 VSCode list.* /
  renameFile 一致),→ 另有覆盖,Control+A 已关(见下)。e2e:`navigate-back-forward.spec.ts`(树获焦 ⌃⇧- 只前进)、
  `explorer-expand-all.spec.ts`(Ctrl+Shift+小键盘+ 不展开)

## FileRow 渲染隔离(perf,`folder-tree-row-memo.spec.tsx`)

- `FileRow` 是 memo 组件;FolderTree 经 `readFileRowState(item, tree)` 把行状态(data / isDir /
  isSelected / isFocused / isExpanded / isLoading / isRenaming / renamingValue / level / posInSet /
  setSize / isDraggingOver)以 primitive 下传,定位只传 `start`(行内构造 style)
- 滚动(virtualizer range 变化)时一直在视口的行不重渲;新进入的行按 start 定位
- 键盘移动焦点只重渲新旧焦点行,tabIndex 跟随
- 选中 / 展开 / 剪切灰显 / 重命名受控输入 / 兄弟增删后的 aria-setsize 均正确反映到对应行(行上的 aria-posinset /
  aria-setsize 取下传的 posInSet / setSize;树内查找筛选时 FolderTree 换成按显示中的行重算的值,见 `explorer-tree-find`)
- OS 文件拖过同一行:行内子元素冒泡的多次 dragenter 回报同一落点(path + isDirectory 相同)时
  FolderTree 不逐次重渲;换行照常更新落点
- 选中集合不作为 prop 下传:行接稳定的 `getSelectedPaths()`,只在右键(contextmenu 事件)时取快照给本行
  ContextMenu —— 方向键让选中高频变化,只重渲新旧选中行;右键多选中的一项,菜单仍按整组
- 已知:剪贴板空↔非空翻转仍会重渲全部可见行(hasClipboard 供每行 ContextMenu 使用),属低频交互

## 键盘导航滚动到窗口外的行(`folder-tree-scroll-to-item.spec.tsx`)

- headless-tree `updateDomFocus` 在焦点变化后调 `config.scrollToItem`,再轮询最多 500ms 等目标行挂载,
  超时把焦点打回首项;FolderTree 将其接到 `virtualizer.scrollToIndex(下标, { align: 'auto' })`
- 下标取**实际渲染的 items**(`selectVisibleTreeItems` 过滤隐藏文件后)中的位置,不是 `getItemMeta().index`
- 长列表按 End → 滚到末项且 DOM 焦点落在末项;显示隐藏文件时下标包含隐藏项
- 拖放结束不滚动:库在行 drop(内部移动 / OS 文件拖入)后 `setFocused` + `updateDomFocus` 会调
  `scrollToItem`(无焦点时回退首项)→ 该次跳过,列表不跳回源行或首项;库未调用时一次性标志随即清除,
  之后键盘导航照常滚动
- 长列表 drop 后焦点落在实际松手的那一行(库 updateDomFocus 轮询取不到焦点项会重置到首项):内部拖动源行已滚出
  窗口 / OS 文件拖入,焦点都在松手行、列表不跳回;之后方向键从该行继续。被移动的文件正是活动编辑器的文件时,移动后
  「跟随活动编辑器」把树焦点 / 选中移到移动后的项,DOM 焦点随之过去(同 VSCode,单一焦点状态,见 `explorer-auto-reveal/`)

## 键盘操作(`folder-tree-keyboard.spec.tsx` + `tree-keyboard.spec.ts`,对齐 VSCode Explorer)

焦点在树内(非输入框)时,`tree-keyboard.ts` 的 `handleTreeKeyDown` 挂在树容器 keydown 冒泡阶段
(晚于 headless-tree hotkeys 的原生监听):

- Enter:文件 → 打开(与单击同一 `openFileByPath`),打开成功后 DOM 焦点交给编辑器(VSCode Windows/Linux 键位
  `explorer.openAndPassFocus`,同双击;打开失败焦点留在树里);目录 → 选中焦点项并切换展开。不接库的 `onPrimaryAction`:
  库在每次行单击(含 ⌘ / Shift 多选单击)都调它
  - ↓ 后立即 Enter:焦点交给编辑器后不被拉回树行。库 `updateDomFocus` 在定时器里(首次检查 20ms 后)聚焦焦点行,
    由 `guardedDomFocusFeature`(`tree-config.ts`)覆盖:安排时焦点在树内、到点时焦点已在树外的元素上 → 放弃;安排时焦点
    不在树内(对话框关闭后、聚焦树的命令)或焦点落到 body 照旧聚焦(VSCode 列表同步移 DOM 焦点,不存在延后抢焦点;
    `folder-tree-keyboard.spec.tsx`,e2e `explorer-keyboard-focus-repair.spec.ts`)。等待期间树焦点项被改(如跟随活动编辑器)
    → 聚焦最新的焦点项,不落到定时器开始时取到的过时行(`tree-config.spec.ts`,第 345 轮)
  - 多选(选中 > 1)且焦点在文件上:按下述「键盘动作目标」打开选中集里的全部文件(VSCode `openAndPassFocus` 用
    `getContext(true)` + `openEditors`:依次常驻打开到活动组,第一个成为活动编辑器并获焦;`openDroppedFiles`),选中不变。
    获焦意图在按键那一刻(读盘之前)记下:读盘期间用户把焦点移到别处的输入框 → 打开后不抢回(同单选 Enter;
    见 `explorer-drag-out/open-focus-intent.spec.ts`)。
    刻意差异:选中集里的文件夹不打开(VSCode 把文件夹也交给 openEditors)
- 键盘动作目标(`focusedActionTargets`,VSCode explorerView `getContext(respectMultiSelection = true)`;Delete / 剪切 / 复制 /
  Enter / ⌃Enter 在侧边打开 / ⇧⌥F 在文件夹中查找 / 命令「复制路径」):选中 > 1 → 整个选中集(不论焦点项在不在其中:
  ⌘ 单击取消选中后焦点留在刚取消的项上,动作仍作用于选中集);否则焦点项。右键菜单 / Shift+F10 按右键项判断
  (VSCode `getActionsContext`):右键项在选中集内 → 选中集,否则只作用于右键项
- 方向键 / Home / End / PageUp / PageDown / 键入跳转:只移焦点,选中不变(VSCode 资源管理器不开 `selectionNavigation`,
  `listCommands` `updateFocus` 只改焦点)。锚点:↑ / ↓ / Home / End / PageUp / PageDown、← 到父目录、→ 到第一个子项之后设到新焦点
  (VSCode `navigate()` 的 `setAnchor`;← / → 只收起 / 展开时不变),随后 Shift+单击从新焦点起算范围(单击 src、↓ 到 a.ts、⇧↓、
  ⇧ 单击 README.md → a.ts、b.ts、README.md);⇧↑ / ⇧↓ 扩选与键入跳转不动锚点(`expandMultiSelection` 不设锚点,
  `TypeNavigationController` 只 `setFocus`;`folder-tree-keyboard.spec.tsx`)—— ⌘ 多选后 ↓ 不丢多选,随后的 Delete 等按
  上面「键盘动作目标」作用于选中集;单选时移开焦点后作用于焦点项。单击 = 焦点 + 选中;Enter 在文件夹上
  选中并切换展开(VSCode `list.select`);空格不改选中(见下)
- ⇧↑ / ⇧↓(VSCode `list.expandSelectionUp / Down` 的 `expandMultiSelection`,含 microsoft/vscode#352020;
  `folder-tree-keyboard.spec.tsx`):原焦点未选中(↓ 把焦点移出了选区)→ 以原焦点为起点开新选区 [原焦点, 新焦点],原选中丢弃
  (单击 src、↓ 到 a.ts、⇧↓ → 选中 a.ts、b.ts,不再含 src);新焦点已选中 → 取消原焦点(收缩);否则加选新焦点。按住连续扩选
  (自动重复的 keydown 也处理)。查找筛选模式同一实现(见 explorer-tree-find)
- 单击文件夹的展开箭头(不带 ⌘ / Ctrl / Shift):只设焦点、切换展开,选中与锚点不变(VSCode `abstractTree`
  `TreeNodeListMouseController.onViewPointer` 的 twistie 分支;`folder-tree-click-modifiers.spec.tsx`)。箭头范围即行首箭头元素;
  刻意差异:双击箭头每下都切换(VSCode 第二下交给列表改选中)
- Esc(无修饰键):有剪切项 → 取消剪切(VSCode `filesExplorer.cancelCut`,权重高于 `list.clear`;灰显去掉、粘贴不再移动),选中不变;
  否则清除选中与锚点(`list.clear`)。查找条打开时 Esc 先关查找条;重命名 / 新建输入框里的 Esc 是放弃输入。刻意差异:单选时
  VSCode 还清焦点 —— headless-tree 没有「无焦点」状态(`focusedItem: null` 即把首项当焦点),焦点留在原处;没有可清的时不截住
- 单击行下方空白处:清除选中与锚点(VSCode `listWidget` `onViewPointer` 点到无行处 `setFocus([])` / `setSelection([])` /
  `setAnchor(undefined)`;焦点同上留在原处);空白处右键菜单照旧,右键时焦点进树的焦点行(VSCode 列表 domNode 含空白区,按下即
  列表获焦),菜单关闭后焦点还原到它、树仍是活动列表。「空白」只看滚动容器内(侧栏 `<aside role="none">` 等祖先不算行;
  `isBlankTreeAreaTarget`)。树容器 `aria-multiselectable="true"`(VSCode 多选列表同)
- →(VSCode `list.expand`,when = 可展开 || 有子项):折叠的目录 → 展开;已展开且有子项 → 焦点到第一个子项;文件 / 已展开的空目录
  → 无动作(焦点、选中都不动;库默认 `expandOrDown` 会移到下一行,`tree-config` 覆盖该热键)
- PageDown / PageUp(VSCode `list.focusPageDown` / `focusPageUp`,`listWidget.focusNextPage` / `focusPreviousPage`,`pageFocusTarget`):
  焦点不在可视区末行(首个完整可见行)→ 先移到那里;已在 → 滚一整页再移到新一页的末行(首行);落点是不可落的行则就近找
  (不越过焦点;找不到就继续翻页,直到找到或滚不动)。可落的行与 ↑ / ↓ 相同:不落读取失败行;树内查找命中 > 1 时只落命中项
  (VSCode `focusNavigationFilter`,见 `explorer-tree-find`)。刻意差异:VSCode 找不到可落行时落到该页末行(首行)本身。
  一路翻页时只检查新进入视口的行(已确认没有落点的行不重扫),每行最多检查常数次(整体 O(N),`tree-keyboard.spec.ts` 计次);
  只移焦点;preventDefault(浏览器不再滚一次)。Shift+PageDown / PageUp 在 VSCode 无绑定 → 不处理
- Delete(mac 另有 ⌘⌫):移到废纸篓,与右键「移到废纸篓」同一 `onTrash`;目标见上「键盘动作目标」;
  确认后焦点与选中移到下一项(没有则上一项;焦点项不在删除目标里时留在原处),取消则不动;按住不放的自动重复(`e.repeat`)不连删
- 删除确认(VSCode `explorer.confirmDelete`,默认开,设置页可关):键盘与右键共用一处 `ConfirmDialog`(destructive,
  初始焦点在「移到废纸篓」:`defaultAction='confirm'`,可从废纸篓恢复,回车即执行,同 VSCode 删除确认的主按钮默认)。单项标题「确定要删除“x”吗?」/ 文件夹「…及其内容吗?」;多项「确定要删除以下 N 个文件 /
  文件夹吗?」并列出名字(最多 10 个,其余「另有 N 项未列出」);说明「可以从废纸篓恢复」;确认按钮「移到废纸篓」。
  数量与名单只算最外层项(VSCode `deleteFiles` 先 `distinctParents`):⌘A 全选连展开文件夹里的子项也选中,子项随父目录删,
  不另算 —— 只剩一项时按单项句式(文件 / 文件夹);「无法移到废纸篓 → 永久删除」的确认同样(第七十五轮审计 A2)
- 未显示隐藏文件时(loader 已过滤),方向键 / Home / End 不会把焦点 / 选中落到隐藏项;防御:焦点项不在实际渲染的
  行里时 Delete / 复制 / 剪切 / 粘贴都不执行;多选里不在渲染行中的项也被剔除(只作用于可见的选中项)
- 切换「显示隐藏文件」→ 刷新全部已加载目录(loader 缓存按旧设置过滤),隐藏项随之出现 / 消失;关掉时把隐藏项
  (及隐藏目录下的项,`isHiddenWithinRoot`)移出选中集合 —— 右键菜单 / 拖动按选中集合作用,不会再带上看不见的项
- 右键「移到废纸篓」:右键先把树焦点移到该行(VSCode 同款,选中不变);菜单关闭跳过 Radix 焦点还原(否则其 setTimeout
  会抢走确认框的自聚焦,焦点落在遮罩后的树行)。确认框打开期间焦点在框内;取消(Esc)→ 焦点显式回到该行
  (`updateDomFocus`,不依赖 Modal 记录的 prevFocus —— 那是已卸载的菜单项);确认 / 无需确认 → 焦点与选中移到相邻项
- Shift+F10 / 菜单键(VSCode 列表同,`isContextMenuKey`):在焦点行左下角派发 contextmenu(`dispatchContextMenuAt`),
  与鼠标右键同一路径 —— 文件 / 目录各自的菜单,多选且焦点行在选中集内时作用于整组;Esc 关闭后焦点回到该行
- 菜单(本树或编辑器 tab 等别处的)开着时右键另一行:模态菜单下按下不移动 DOM 焦点,打开前先把焦点给该行
  (`focusContextMenuTargetIfLost`,见 `tab-context-menu` README「焦点」),Esc / 菜单项关闭后焦点回到该行、↑↓ 照常
  (e2e `context-menu-reopen-focus`;此前落到 body)
- mod+C / mod+X / mod+V(mac ⌘、其它 Ctrl,平台判定同全局命令热键 `matchesHotkey`):与右键剪切 / 复制 /
  粘贴同一实现;粘贴落点 = 焦点目录,焦点是文件则其父目录
- macOS 按住 ⌘ 时其它键无 keyup:按 ⌘ 组合后从库的 pressedKeys 摘掉该键,之后方向键照常
- 键入可打印字符(空格除外,VSCode `mightProducePrintableCharacter` 不含空格):跳到名称以已键入前缀开头的项(不分大小写、
  环绕;停顿 800ms 重置),只移焦点。照 VSCode `TypeNavigationController`:本轮首字符从焦点项的下一项找起,之后从当前焦点项起按
  完整前缀匹配 —— 无同字母循环(b1 / b2 / bb 中键入 bb → bb)
- 空格(`folder-tree-select-all-space.spec.tsx`;键入跳转中途也一样,不并入前缀、不清键入缓冲):文件 → 预览打开(同单击),
  焦点留在树里(VSCode `filesExplorer.openFilePreserveFocus`);目录 → 切换展开(VSCode `list.toggleExpand`);都阻止默认滚动。
  与 VSCode 的差异:多选时只打开焦点项(VSCode 打开选中的全部文件)
- mod+A 全选(mac ⌘A、其它 Ctrl+A,VSCode `list.selectAll`,`selectAllTargets`):范围 = 焦点项(不在选中里时;否则第一个选中项)
  的父目录,选中范围内显示中的行(已展开目录的子孙);再按一次把该目录也加进来,下一次扩大到上一级;根下即全部显示中的行。
  阻止浏览器全选页面文字。headless-tree 预设的 Control+A(选中含隐藏项的全部 `getItems()`)关掉:mac 上 ⌃A 不全选
- mod+alt+F(mac ⌥⌘F,VSCode `list.find`):打开树内查找条,见 `src/__tests__/explorer-tree-find/`
- 重命名输入框内的按键、重命名进行中:以上都不触发

## 行的键盘焦点样式与缩进参考线(`file-row-focus-style.spec.ts`、`file-row-indent-guides.spec.tsx`)

- 行 `outline-none` 去掉浏览器默认焦点环(macOS 为系统强调色框);`:focus-visible` 时 1px 内嵌 `focus-ring` 轮廓
  (`--md-focus-ring`,经 theme.css `@theme inline` 暴露为 `--color-focus-ring`,两主题各有取值)
- 选中 / 焦点样式随树是否为活动列表变化(VSCode `listWidget`:`.monaco-list:focus .selected` 用 activeSelectionBackground,否则
  inactiveSelectionBackground;focusOutline 只在 `:focus` 下画)。树容器带 `data-selection-tree`,`tailwind.css` 的 `tree-active`
  变体 = 焦点在树内,或树 / 树内行 / 树外层(空白处根菜单挂在滚动容器上)的右键菜单开着(菜单获焦时不闪成非活动)。菜单触发区的
  `data-menu-open` 从打开延续到关闭后焦点还原(Radix 卸载菜单后 `setTimeout` 才还原焦点,中间帧焦点不在树内;VSCode 无中间帧),
  所以 Esc 关菜单不闪一帧非活动色;菜单项把焦点移到树外(如打开编辑器)则还原后即非活动、不残留(`tree-active-menu.spec.tsx`,
  e2e `file-row-selected-visual` 逐帧 / 逐次 DOM 变更采样)。活动:选中 `bg-accent/15`(同搜索结果 / 大纲选中行),
  焦点行左侧 accent 竖条;非活动(如双击打开后焦点进编辑器):选中 `bg-hover`、不画竖条。搜索结果 / 大纲选中行同理
  (`picker-row` `treeRowClassName`;弹层 picker 输入框始终获焦,仍用 `pickerRowClassName`)。高对比主题:非活动树的选中行轮廓
  改 dotted(VSCode `listSelectionOutline` 1px dotted contrastActiveBorder),活动树沿用实线
- 缩进参考线(`file-row-indent-guides.spec.tsx`):第 k 条对准第 k 层祖先行展开箭头中心(4 + k·indent + 6),任何
  `explorer.indentSize`(8–32)都对齐。**刻意差异**:始终显示(VSCode `workbench.tree.renderIndentGuides` 默认 `onHover`,
  悬停列表时才显示),也不高亮活动参考线

## 修饰键单击(`folder-tree-click-modifiers.spec.tsx`)

- 普通单击文件 → 打开;⌘ / Ctrl / Shift + 单击文件只改选中(selectionFeature 的多选语义),不打开(VSCode 同款)。
  双击不受此过滤(VSCode `listService.ts` ResourceNavigator `onMouseDblClick`):⌘ / Ctrl 双击常驻打开到侧边、⇧ 双击常驻打开到活动组,
  见 `src/__tests__/explorer-open-to-side/`
- Shift+单击(含 ⌘⇧ 单击)的选中集(`tree-keyboard.rangeSelectionOnClick`,VSCode `listWidget` `MouseController.changeSelection`):
  锚点到被点行的范围 ∪ 原选中里「锚点所在连续段」(原选中 ∪ {锚点} 中含锚点、行号相连的一段)以外的已选项;只在显示中的行里取
  (筛选模式下被筛掉的行不进范围;不在显示中的已选项丢弃)。如单击 a.ts → ⌘ 单击 README.md → Shift+单击 b.ts → a.ts、b.ts、
  README.md 都选中(库的 `selectUpTo` 不带 ⌘ 时只留范围、按含被筛掉行的 `tree.getItems()` 取范围,树容器在冒泡阶段覆盖它的结果)
- 行内可编辑元素(重命名输入框)或按钮上的单击 / 双击 / ⌘ / Shift 单击不归树(`tree-keyboard.isRowControlTarget`,VSCode
  `listWidget` / `abstractTree` `onViewPointer` 遇 `isEditableElement` / `isButton` 直接返回):不折叠展开、不改焦点 / 选中 / 锚点、不打开

## 行内重命名(`folder-tree-rename-input.spec.tsx`,VSCode 同款)

- F2 进入:输入框聚焦并预选主名 —— 文件选 `[0, 最后一个点)`,目录 / 无扩展名 / 点只在开头(`.env`)全选
  (`path-utils.renameStemEnd`);预选只在输入框挂载时做一次,键入不会把光标打回
- 失焦 = 提交(库默认失焦是放弃);提交不把焦点拉回树(用户点到编辑器等处,焦点留在那里)
- Esc 放弃,其后的失焦不提交;Enter 提交只发一次重命名
- 输入框里单击 / 双击 / ⌘ / Shift 单击是编辑文字:文件夹不折叠展开,焦点 / 选中不变,仍在重命名(见上「修饰键单击」)。
  右键是输入框的原生编辑菜单(剪切 / 复制 / 粘贴):不冒泡到行,不打开资源管理器菜单、不移焦点(VSCode `explorerView.onContextMenu`
  遇可编辑元素直接返回);不 preventDefault,原生菜单照常出现
- Enter 提交成功 → 焦点与选中留在改名后的新项(VSCode);旧 id 随父目录刷新消失,不用库 `completeRenaming` 的
  `updateDomFocus`(它轮询 500ms 等旧项挂载,超时把焦点打回首项),改为 `tree-config.commitRenaming` + 聚焦原项,
  新项出现时再经「新建后定位」同一机制(`pendingReveal`)移过去;失败(如同名冲突)→ 焦点留在原项。
  新项(及原项消失后的焦点修复落点)已渲染时当场聚焦(`tree-keyboard.focusItemElement`),不交给库 `updateDomFocus`
  的定时器(首次检查在 20ms 后、找到行就无条件聚焦):提交后立刻点进编辑器,焦点不被抢回树(否则随后的 ⌘Z 撤销的是改名)
- 失焦提交成功 → 新项成为树的焦点 / 选中项,但 DOM 焦点不拉回树(`tree-config.isRenameCommittingOnBlur`):不按新项出现时
  焦点在哪判断 —— 改名正在编辑的文件后 ⌘1 / 点进编辑器 / ⌘B,编辑器随 tab 换 id 重挂载,焦点暂落 body,此前被当作「仍在树内」
  拉回新行、随后键入进了树(第 341 轮 B 组;编辑器一侧见 `explorer-rename-editor-focus`)。例外:切到别的应用造成的失焦
  (提交时窗口已失焦,焦点并未在应用内移走)→ 仍交给新行,切回时不落 body
- 改名后的定位按**提交那一刻**的树内操作序号作废(不是改名 IPC 返回时):失焦提交由点树里另一行触发(按下时失焦提交,随后的
  click 才计数)→ 改名完成后树的焦点 / 选中留在被点的行,与 DOM 焦点一致,↑ / ↓ 从被点的行走(第 342 轮;此前焦点项被设成
  新项、DOM 焦点却在被点的行)

## 新建文件 / 文件夹(`folder-tree-create.spec.tsx`,VSCode 同款)

- 成功:关输入框 → 父目录(非 root 且折叠时)展开 → 新项一出现在渲染列表就成为树的焦点与唯一选中项
  - 文件:随即在编辑器打开,打开成功后 DOM 焦点进编辑器(可接着输入,VSCode 同款;见 `editor-focus-on-open`);
    树只把新行设为树焦点 / 选中并滚动到新行
  - 文件夹:DOM 焦点落在新文件夹行,不打开任何文件
  - 新项始终不出现(如隐藏文件)时 3s 后放弃定位
  - 滚动照 VSCode `explorerService.select` → `explorerView.selectResource`:新行未完整可见 → 居中;已完整可见 → 不滚动
    (粘贴后定位到第一个结果同此;改名 / 撤销后的定位与键盘移动仍就近滚入 —— VSCode 改名不经 select、列表键盘导航就近)
- 放弃(Esc / ✕ / 空名 Enter)→ 输入框卸载,DOM 焦点回到树的焦点行(`updateDomFocus`;无焦点行则首项;树为空不动),
  不掉到 body(VSCode:取消后焦点回资源管理器树)
- 失败(含同名冲突 FS_EEXIST):输入框与已输入的名字保留,下方 `role="alert"` 显示按错误码本地化的原因
  (`localizeErrorByCode`),不弹 toast;改名后提示消失,Enter 重试;Esc 放弃(输入框与提示一并消失)
- 再次新建(输入条已开着,不论是否获焦;右键菜单 / 标题栏按钮 / 命令面板「资源管理器: 新建文件…」)→ 换成新的输入条:清空、
  类型与目录随之改变,焦点进新输入框(`creating.seq` 递增作 key 重挂载;VSCode 每次新建都是新的行内输入框并聚焦)
- 失焦(VSCode `InlineEditInputBox`):有名字 → 提交新建(同 Enter);空名 → 放弃,焦点留在用户点的地方(不拉回树)。
  失焦提交尚未完成时又开了新的新建 → 那次提交的成功 / 失败只回写它自己(按 seq),不关掉新输入条
- 实时重名校验(VSCode `validateFileName`「已存在」,`parent.getChild` 平台感知大小写):输入与父目录**已加载**子项同名(文件
  或文件夹;macOS / Windows 忽略大小写,Linux 区分)→ 输入框下方即时提示「已存在」,Enter 不创建;失焦 → 放弃,不创建,焦点
  留在用户点的地方。嵌套名(`a/b.ts`)不在此判
- 实时非法名校验(VSCode 新建与重命名同用 `validateFileName`):输入不合法(`a:b.ts`、Windows 保留名、嵌套路径任一段非法如
  `x/../y.ts`,规则同 main 端 `splitRelativeName`)→ 不必回车,输入框下方即时提示与重命名同一句「名称「x」不能用作文件或文件夹
  名称。请选择其他名称。」(`panels.explorer.rename_invalid`)并 `aria-invalid`,Enter 不创建;失焦 → 放弃
- 失焦触发的提交在 main 端失败(未加载 / 隐藏的同名项、权限等)→ 输入条直接关闭并 toast「无法创建文件「名字」：原因」(文件夹另一条;输入条已消失,须带名字。VSCode 文件服务报错含资源名;失焦时输入无效即取消),
  不留无焦点、带错误的孤立输入条;Enter 提交失败仍保留输入并内联提示(可改名重试)
- 输入框组件契约(重试守卫 / aria-invalid / onEdit / 失焦)见 `create-input` 主题

## 空列表三态(`folder-tree-load-state.spec.tsx`,VSCode 同款)

- 根目录尚未读到(loader 未经 `onChildrenLoad` 回报;点「重试」后也回到此态)→ 「加载中」(`common.loading`,role=status)
- 读取成功但无可显示项 → 「此文件夹为空」
- 根目录读取失败(`onChildrenLoad` 回报)→ `role="alert"` 显示「无法读取此文件夹:{按错误码本地化的原因}」+
  「重试」按钮(与 Header「刷新」同一 `refreshAll`);重试成功后列出文件、失败态消失。不经 loader 的
  `refreshParent` 读到根目录时同样置为已读到
- 根目录失败只走内联提示,不另弹 toast(两个 role=alert 读屏会播报两次)
- 子目录读取失败(VSCode:展开失败的目录下显示错误行):展开着的失败目录之后插入一行内联错误(`DirLoadErrorRow`,
  同根目录文案的普通文本 + 「重试」),不弹 toast;重试 → 焦点先回到该目录行,再重新读取,成功后列出子项、错误行消失
  - 读屏播报:每次读取失败经全局常驻播报区(`src/lib/announce` 的 `announce(text, { politeness: 'assertive' })`,与 toast / Debug 共用)播一次「无法读取“目录名”:原因」;
    错误行自身不是 live region —— 随虚拟滚动出入 overscan、收起再展开重新挂载时不重播
  - 「重试」上的按键不触发树命令:Enter / ← / → / F2 / Delete / Ctrl(⌘)+C 等不收起、不改名、不删除、不复制失败目录,
    焦点留在「重试」;按钮自身的 Enter / 空格激活照常重试(`handleTreeKeyDown` 只处理来自行本身的按键;
    headless-tree 在树容器上的原生 hotkeys 由错误行截住树用到的无修饰键 —— 方向键(含 Shift)/ Home / End / F2 / Enter /
    Delete / 空格(`TREE_ITEM_PLAIN_KEYS`);F5、单字母、Esc 等其它无修饰键与带 ⌘ / Ctrl / Alt 的组合键照常冒泡到全局热键,
    用户自绑的单键全局命令在「重试」上仍生效)。截键在错误行提交时即生效:行刚显示、其 effect 尚未执行就按键
    (主线程繁忙)同样不动失败目录
- 已折叠目录的后台刷新失败(看不到错误行)→ 限流 toast「无法读取“目录名”:{按错误码本地化的原因}」,不含原始诊断串
- 点「重试」后焦点不掉到 body:成功且有项 → 树的焦点行;成功但为空 → 空态提示(tabIndex=-1);仍失败 → 新的「重试」按钮。
  每种结果都清掉待定标记 —— 残留会在之后根目录出现文件时把用户在编辑器 / 终端的焦点拉回树。
  「重试」在显示它的那次渲染的 effect 尚未执行时就点下(手快 / 主线程繁忙),落点照样按本次重试的结果
  (旧的失败结果不会提前消费标记)。空根目录重新读取期间来的 focusTree 请求,读完后落到空态提示。
  focusTree 请求之后、落点之前焦点被移到别处(不是请求时的焦点元素、也没丢失;如切换文件夹后立刻打开「更多操作」菜单)→
  不抢(focusWithinOrLost);「重试」不受此限
- **焦点进树不滚动(第 189 轮)**:⇧⌘E / 显示资源管理器(focusTree)与 Tab 从树外进树时,树里还没有焦点项(库把首行当回落落点,
  常驻渲染)而列表已滚开 —— Chromium 聚焦首行前先把它滚入视口,列表跳回顶部。VSCode `explorerView.focus` → `tree.domFocus()`
  (容器 `focus({ preventScroll: true })`,不滚动),只有已有焦点项(且 autoReveal)才 reveal → 行的 focus 事件里把滚动位置还原到
  聚焦前(最近一次 scroll 事件记下的值),焦点改落视口内第一行并设为焦点项(`preventScroll`),之后 ↓ 从这里走
  (`redirectOffscreenEntry`)。e2e `explorer-focus-no-scroll`(120 个文件滚到 1200:⇧⌘E、Tab、⇧⌘F → ⇧⌘E 后 scrollTop 不变)。
  **刻意差异**:VSCode 焦点为空时只聚焦容器、不设焦点项(随后 ↓ 落首项并滚回顶部);这里落在视口内第一行。已有焦点项时照旧
  把它滚入视口(就近,VSCode `reveal(focused, 0.5)` 居中)。

## 恢复的展开状态(`folder-tree-stale-expanded.spec.tsx`)

- 恢复的展开状态只在首次加载时套用(VSCode `AsyncDataTree.setInput` 的 viewState 只用于这一次刷新,保存的 `getViewState`
  只含实际展开的节点):挂载时本根内的展开项,在其父目录**首次**读到时核对一次 —— 已不在 / 不再是文件夹的连同后代移出展开集合,
  之后外部新建的同名文件夹按默认折叠、不自动展开。按原始列表核对(隐藏的文件夹仍算在);别的根的展开项不动。
- 挂载后展开状态又被整体恢复(store `restoreExpandedPaths`:同一窗口切到有快照的文件夹时树随 root 先重挂、快照回复后到)
  → 按恢复来的本根展开项重新登记核对:父目录已读过的补读一次,没读过的等首次读到。启动恢复先于树挂载,行为不变。
- 读不到的目录不核对、不丢:根不可用(卷没挂 / 根被移走)时展开状态原样保留,根回来后照常展开(见 explorer-root-unavailable、
  editor-session-restore「启动时工作区根不可用」)。
- e2e:`tests/e2e/session-restore-root-unavailable.spec.ts` 最后两条(启动恢复 / 同一窗口切回有快照的文件夹)。

## 不在本主题验证

- 真实浏览器虚拟滚动行为(留 E2E)
- selection feature 的内部 state 流转(headless-tree 自带覆盖)
- `EmptyWorkspace` 按钮点击 → fs.selectDirectory → setRoot 的真实 IPC 路径(留 E2E)
- `initExplorerPersistence` 在 main-app.ts 的接入(已在 explorer-stores 主题测过)

## 深层缩进不横向滚动(`explorer-no-horizontal-scroll.spec.tsx`)

- 行缩进超出侧栏宽度时(如侧栏 280、缩进 16、25 层嵌套)超出部分裁掉:列表不出现横向滚动,聚焦 / 单击深层行、Home 回首行
  scrollLeft 始终为 0,首行完整可见(VSCode `workbench.list.horizontalScrolling` 默认 false,list.css `.monaco-list-row { overflow: hidden }`)
- 行的容器(role=tree)`overflow-x: clip`:缩进是行的 paddingLeft,超宽时行(border-box)被撑宽,由容器裁切;clip 不可程序滚动,
  纵向保持 visible(重命名校验提示浮在下一行之上不被裁)。真实布局见 e2e `explorer-deep-indent-no-hscroll`

## 焦点行滚出视口仍渲染(`folder-tree-focus-pinned.spec.tsx`)

- 鼠标滚轮把 DOM 焦点所在行滚出视口时,虚拟列表不卸载它:virtualizer 的 `rangeExtractor` 在
  `defaultRangeExtractor(range)` 结果中并入焦点行下标(`rangeWithPinnedIndex`,升序去重;越界原样返回)
- 未聚焦过时(headless-tree `getFocusedItem` 回落首项)首项同样常驻,Tab 进树仍有落点
- 滚出视口后 DOM 焦点仍在该行(不掉到 body),↓ / Shift+F10 / ⌘C 等照常;按 ↓ 焦点移到下一行并滚回(VSCode 列表滚动不丢焦点)
- 滚出视口后 Shift+F10:菜单定位点夹在树滚动容器的可视区内(`dispatchContextMenuAt`,见 `list-context-menus` README),
  不画到窗口外(e2e `explorer-scroll-keep-focus`)
- 同一做法用于搜索结果树(活动行)、大纲(活动行)、命令面板 / Quick Open 等选择器(选中项):滚出视口后仍渲染,
  `aria-activedescendant` 不丢

## 焦点项不再显示时的修正(`folder-tree-focus-repair.spec.tsx`)

- 焦点项从渲染行里消失(「折叠全部」/ 折叠其祖先 / 外部删除 / 关掉显示隐藏文件)→ 焦点项修正到最近的显示中祖先目录,
  没有(在根下)则原下标处的行(越界取末行,跳过读取失败行;`focusFallbackIndex`)—— 始终有一行 tabIndex=0,Tab 能进树
  (VSCode 列表容器本身可 Tab 进入、焦点为空时 ↓ 从首项起;这里是 roving tabIndex,须修正焦点项)
- DOM 焦点原在被移除的行上(focusin 记录)且已丢失(落到 body)→ 同时移到新焦点行,↓ / ↑ 照常;DOM 焦点在树外 → 只修正 tabIndex,不抢焦点
- 父目录正在重新读取(子项暂缺)不算移除,读完再判断

## 外部删除 / 改名后的选中集(`folder-tree-keyboard.spec.tsx`、`tree-keyboard.spec.ts` 的 `goneTreeIds`)

- 父目录刷新(watcher / `refreshParent`)后,已从各级父目录已加载列表里消失的项(及其子孙)移出选中集与 Shift 扩选锚点
  (VSCode abstractTree `Trait.onDidModelSplice`);同名重建后不再自动显示为选中,右键 / 拖动 / 键盘动作不带旧路径。
  父目录未加载 / 正在重新读取时该级不判断。焦点项消失按上节修正,重建后不回到它。选中为空(⌘ 单击取消选中)时锚点同样剔除
- Shift+单击前修正锚点(`repairSelectionAnchor`,VSCode `listWidget` `MouseController.changeSelection`:没有锚点 → 焦点,
  没有焦点 → 被点行):锚点不在显示中的行(外部删除、所在目录被折叠 / 「全部折叠」、被筛掉)→ 改用焦点项,焦点项也不在显示中
  → 被点行;不再按库的 -1 行号选空

- 重命名框开着时该项被外部删除 / 改名:结束重命名态(边界审计第 124 轮;VSCode 行内编辑绑定具体条目)。此前行与输入框消失后重命名态残留 —— 树的 Delete 等按键不再处理,同名文件再出现时带旧输入的框跟着出现并抢焦点,失焦即把新文件改名。
- 粘贴 / 拖放复制 / 导入 / 新建在途时换了文件夹(文件树以 key={root} 挂载,已卸载):完成后不在新工作区里打开旧根的文件、不建旧根副本的脏 tab(边界审计第 124 轮)。

- 重命名框开着时祖先被折叠(「全部折叠」等不移动焦点的方式):行不再显示,同样结束重命名态(边界审计第 125 轮复审)。
- 剪贴板里的源被外部删除 / 改名(已从已加载的父目录列表消失):剪除(边界审计第 125 轮;本应用自己的删除 / 改名 / 移动由 path-gone-cleanup 剪除)。此前剪切多项后其中一项被外部删除 → 粘贴先撞上它、报找不到并中止,其余项粘不过去且一直灰显;同名文件再出现时带剪切灰显,粘贴把新文件移走。
  - 树里本来就不列的源(未显示的隐藏项、默认排除的 `.git` / `node_modules` 等目录下的项)不算消失,剪贴板保留(第 126 轮复审:换到上级文件夹 / 关掉「显示隐藏文件」后剪贴板被误清)。
  - 隐藏项一律不自动剪除(不看「显示隐藏文件」开关):开关切换后列表要等异步刷新才换,按新值判会在中间一帧误清(第 127 轮复审)。
  - 父链上有读取失败的目录(含根)时不判:失败时列表是空的,不等于已不存在(第 128 轮复审:一次列目录失败就清空剪贴板)。
  - 失败目录自身已从上级列表里消失(被外部删除,读它得到的正是「找不到」)→ 不再算失败,其下的项照样剪除;失败期间文件被删光、恢复后读回空列表也当场重判(第 129 轮复审)。

- 拖动悬停文件夹的自动展开(库的 `openOnDropDelay` 定时器):拖动结束 / 放下时取消;悬停的目录被外部删除 / 改名(行消失)时取消 —— 否则到点把已不存在的路径写进展开集合并持久化,同名目录再出现时直接是展开的(边界审计第 132 轮)。

## 「刷新资源管理器」后 DOM 焦点回到原焦点行(`refresh-focus-lost.spec.tsx`,边界审计第 181 轮)

- 刷新逐个重读根与展开目录,两次回执之间焦点行暂时卸载、DOM 焦点掉到 body;读完行回来时把 DOM 焦点还给它(只在「因重读而卸载时丢了焦点」的情形)。
  此前只等不还:刷新后 Delete / F2 / ⌘C / ⌘V / 方向键都落在 body 上、全部无反应,直到再点一次树(无数据风险)。
- `expanded-folder-deleted-nameless-parent-event.spec.tsx`(边界审计第 210 轮):父目录不点名的整体重读发现展开中的子文件夹不在了 →
  同点名路径一样作废其展开状态与缓存子项(此前展开状态残留并随持久化写盘,外部重建同名文件夹后直接显示为展开、可能列不出子项)。
- `explorer-tree-many-subfolders-refresh-linear.spec.tsx`(边界审计第 211 轮):目录重读时核对「原有子文件夹是否还在」按集合查找,
  与子项数成线性(55a86d6ca 的逐个比较是 O(N²),上万个子文件夹时每次变动卡顿数秒)。
- `explorer-tree-refresh-deleted-expanded-folder.spec.tsx`(边界审计第 211 轮):「刷新」(经 loader 的整树重读)发现展开中的子文件夹已不在 →
  同不点名事件路径一样作废其展开状态;外部重建的同名文件夹按默认折叠。

- **改名在途时「刷新」(边界审计第 212 轮)**:展开中的文件夹改名还没落盘时按「刷新」,刷新对父目录的读取早于改名,读回的列表里还没有新名字;改名完成后展开状态转到新路径,随后那次过时的读取不得据此把新名字的文件夹当作「已不在」折叠并移出展开集合 —— 读取在途期间有推后的刷新时,loader 读完不核对子文件夹,交给随后那次刷新(`explorer-tree-refresh-during-rename-keeps-expanded.spec.tsx`)。

- **「刷新」在途时有推后的刷新,已删的展开中文件夹(边界审计第 213 轮)**:loader 读完不核对(交给推后的刷新,见第 212 轮),推后的那次目录重读除缓存子项外连同展开中的直接子文件夹一起核对 —— 缓存是 loader 刚写入、已不含消失文件夹的列表,只按缓存核对时展开状态残留并写盘(`explorer-tree-refresh-deleted-expanded-folder-with-deferred-refresh.spec.tsx`)。
- `create-enter-pending-then-blur-fails.spec.tsx`(边界审计第 254 轮):新建按 Enter 提交后、创建返回前点到别处(那次失焦被丢掉),创建失败 →
  同失焦提交:输入条收起并 toast 原因,不留无焦点、带错误的输入条(VSCode 按 Enter 即关输入框,失败只通知)。
- `create-enter-blur-just-before-failure-notifies.spec.tsx`(边界审计第 255 轮):Enter 提交在途时失焦、失败结果先于失焦的延后处理到达 →
  仍按失焦提交处理(收起并 toast),不无声失败。
- `create-enter-blur-failure-before-commit-no-resubmit.spec.tsx`(边界审计第 256 轮):Enter 提交在途时失焦、失败已按失焦提交处理(收起中)
  而失焦的延后处理先于收起的渲染跑 → 不再拿同一个名字提交第二次(一次 Enter 只创建一次、只通知一次)。
- `rename-reply-after-watcher-keeps-expanded.spec.tsx`(边界审计第 282 轮):展开中的文件夹改名,磁盘已改而改名回报晚于 watcher 事件
  (父目录重读已不含旧名 / 点名旧名的重读读到「找不到」)→ 改名在途的源路径不按「已不在」折叠,回报到了展开状态带到新名
  (见 `src/panels/Explorer/move-tracking.ts`,拖放 / 剪切粘贴移动 / 撤销同走);期间跳过过核对而改名失败 → 重读父目录核对。
- `rename-fails-after-source-deleted-forgets-collapsed-subtree.spec.tsx`(边界审计第 283 轮,上一条的回归):折叠着的文件夹(其下仍记着
  展开的子文件夹)改名在途时被外部删除、改名随后失败 → 按被跳过的路径逐个核对,作废它及其下的展开状态(只重读父目录时,
  父目录缓存已不含它、它又不在展开中,不会再被当作候选)。
- `rename-reply-late-after-child-deleted-forgets-collapsed-subtree.spec.tsx`(边界审计第 284 轮,551e5c649 的回归):折叠着的文件夹
  下展开中的子文件夹被外部删除、删除事件防抖期间文件夹改名(回报晚到)→ 改名成功后,源之下待确认已不在的路径换到新位置直接
  读一次核对,不在了就作废(它的父目录已随改名读不到,不会再有人核对,展开状态被带到新名并写盘)。
- `rename-collapsed-folder-then-child-deleted-forgets-expanded.spec.tsx`(边界审计第 285 轮,既有,551e5c649 起确定可达):折叠着的
  文件夹改名后(缓存已作废、其下展开状态带了过来),外部删除其下展开中的子文件夹 → 父目录虽未加载,仍核对展开中的子文件夹,
  不在了就作废(VSCode 删除即从模型摘除)。
- `rename-recheck-read-during-second-rename-keeps-expanded.spec.tsx`(边界审计第 285 轮,3e0468b3d 的回归):改名成功后的核对读取
  期间又改了一次名、读到「找不到」→ 不作废,仍待确认、交给第二次改名结束后在新位置核对(仍存在的子文件夹保持展开)。
- `rename-collapsed-folder-then-collapsed-child-deleted-forgets-nested-expanded.spec.tsx`(边界审计第 286 轮,既有,上一条没修全):
  更深一层 —— 折叠的 d1/mid 下 sub 仍记为展开,d1 改名后 d2/mid 整个被外部删除 → 未加载目录读到「找不到」也交给上级确认,上级
  (同样未加载)连同待确认的直接子项一起核对,作废 mid 整棵子树的展开状态。
- `rename-pending-child-deleted-forgets-expanded.spec.tsx`(边界审计第 287 轮,551e5c649 的回归):改名在途时其下展开的子文件夹
  被外部删除(重读因在移动而跳过作废),随后收起、改名成功 → 被跳过的路径也换到新位置核对,不在了就作废。
- `rename-collapsed-folder-then-deleted-before-refresh-forgets-nested-expanded.spec.tsx`(边界审计第 287 轮,既有):折叠着的文件夹
  改名后、父目录缓存还没记下新名就被外部整个删除 → 目录重读的核对候选含「其下有展开项」的直接子文件夹(不只缓存子项与展开中
  的直接子项),作废其下展开状态。
- `rename-collapsed-folder-then-stale-child-delete-event-forgets-expanded.spec.tsx`(边界审计第 288 轮,既有):折叠着的文件夹其下
  展开的子文件夹已被外部删除,改名先成功、按旧路径的删除事件后到 → 改名 / 移动成功后对带到新位置的全部展开中的子孙直接读一次,
  不在了就作废(不依赖按旧路径到达的删除消息)。
- `stale-rename-check-collapses-moved-in-folder.spec.tsx`(边界审计第 289 轮,26849c848 的回归):改名结束后的核对读取(读到
  「找不到」)回报前,另一个同名文件夹被移入该路径 → 结果已过时,不作废移入的文件夹(核对读取按发起时的移入序号判断过时)。
- `rename-recheck-reads-bounded-concurrency.spec.tsx`(边界审计第 289 轮,26849c848 引入的并发 fan-out):改名 / 移动结束后对带到新
  位置的展开子孙的核对读取同时在途不超过 8 个(allSettledWithConcurrency;VSCode 移动后不逐个读,这里至少不一次打出数百个 IPC)。
- `stale-rename-check-collapses-copied-or-created-folder.spec.tsx`(边界审计第 290 轮,上一条没修全):核对读取在途时同名文件夹
  经复制粘贴 / 新建(不经 onPathMoved)出现并被展开 → 读到「找不到」后按此刻再读一次,仍不在才作废。
- `rename-check-second-read-stale-collapses-new-folder.spec.tsx`(边界审计第 291 轮,上一条没修全):读到「找不到」后再读一次只把
  过时窗口挪到第二次读取 → 改为按出现记录判断过时:核对读取期间该路径被(重新)展开(复制 / 新建 / 外部重建后用户展开),或有项
  移入它或其上级 → 不作废;去掉第二次读取。
- `rename-check-stale-collapses-reappeared-expanded-folder.spec.tsx`(边界审计第 292 轮,上一条的回归):同名文件夹在核对读取期间
  重新出现、展开状态未变(原本就记为展开)时出现记录记不到 → 不再逐一记录出现途径:核对读到「找不到」只记为「待确认已不在」
  并交给父目录重读确认(同 watcher 事件的路径;未加载目录的重读也按路径只认最新一次),去掉出现记录与展开订阅。
- `rename-check-parent-reread-stale-collapses-moved-in-folder.spec.tsx`(边界审计第 293 轮,上一条的回归):核对交给父目录的重读
  在途时同名展开文件夹经批量粘贴移入(整批结束才刷新)→ 过时列表把它作废;移入时目标目录有在途重读即重新读一次取代它。
- 第 294 轮(上一条修得不完整 + 引入每项一次读取):批量复制进来、目标目录展开读取在途时移入,过时列表仍作废新项;且每移入一项
  就重读一次目标目录(并发无上限)。改为统一判定:资源管理器经包装 fs 发起的写盘类操作(移动 / 复制 / 新建 / 删除 / 写入)记本地
  改动序号,目录重读回报时若读取期间本应用改动过磁盘(或仍在改)→ 整个丢弃这次结果,等改动都结束后补读一次(同一目录只补一次);
  去掉移入时的取代重读。`rename-check-parent-reread-stale-collapses-batch-copied-folder` /
  `…-moved-in-folder-while-loading` / `batch-move-into-dir-with-inflight-refresh-reads-per-item` /
  `move-tracking-local-change-mark`。外部重建且 watcher 事件晚于过时列表到达时仍会作废(读取时磁盘上确实没有,VSCode 同样)。
- `long-copy-defers-unrelated-external-refresh.spec.tsx`(边界审计第 295 轮,上一条的回归):本地改动标记不分目录,任一复制 / 移动
  在途时所有目录的刷新都被丢弃推迟(外部新增文件要等复制结束才显示)→ 按目录记:每个写盘类操作记下它改动了哪些目录的直接
  子项(新建按其下各级),只推迟这些目录的重读。
- `long-copy-into-folder-defers-external-change-in-same-folder.spec.tsx`(边界审计第 296 轮,上一条的回归):往一个文件夹复制大文件
  期间该文件夹的外部改动(新增 / 删除)都不显示 → 读取期间本应用改动过该目录时列表照常显示,只不据此判定子项 / 它自己已消失,
  那一部分等改动结束后补读再判定(VSCode 收到文件事件即刷新)。
- `local-copy-into-folder-does-not-keep-removed-subfolder-cache.spec.tsx`(边界审计第 297 轮,上一条的回归):本地复制在途时照常写进
  缓存的列表让外部删掉的折叠子文件夹不再是补读的候选,其缓存子项永不作废(同路径重建后展开显示旧文件)→ 这次列表里没有的子文件夹
  记为「待确认已不在」,交给补读确认。
- `local-copy-into-folder-recreated-subfolder-does-not-keep-old-cache.spec.tsx`(边界审计第 298 轮,上一条没修全):本地复制在途期间
  外部删掉又在同一路径重建的折叠子文件夹,补读确认「又在了」即丢掉记录,旧缓存子项仍在(展开显示已不存在的文件)→ 本地改动期间
  列表里不见了的项补读确认又在时作废其缓存子项(展开状态保留,VSCode 同路径重建是新节点)。

- 「全部展开」期间合并重建(`batchedExpandAllFeature`):库逐目录 item.expand() 每步都把整棵已展开的树重新扁平化,1000 个文件夹 × 20 个文件首次展开约 7 秒、子项已加载时再展开约 4 秒(全程在微任务里,界面冻结)。批量期内 rebuildTree 只记脏、每个任务最多重建一次(子项加载慢时仍逐批显示),结束时同步重建一次(VSCode 递归展开一次 splice)。(边界审计第 351 轮,`explorer-expand-all-many-folders-stays-fast.spec.ts`、`explorer-expand-all-shows-progress-while-loading.spec.ts`)

- 「全部展开」批量期内改名已展开的文件夹,结束后保持展开:批量期记下的改写(先作废目标路径、再改名移入)已就地应用,批末只对不在「最后一次改写后的展开集合」里的项(库之后新展开的、或库仍持旧状态回传的)重放;此前整体重放会再次作废目标路径,把刚改名移入的展开状态抹掉(37baa7db2 之前即存在)。(边界审计第 353 轮,`expand-all-rename-expanded-folder-keeps-expanded.spec.tsx`)

- 合并重建推广到批量加载:恢复上次的展开状态、刷新资源管理器(逐个 invalidateChildrenIds)时每读回一个目录库都 rebuildTree 整棵已展开的树,1000 个展开的文件夹约 8 秒。还有别的目录在读(loadingItemChildrens 除当前外非空)或全部展开进行中时只记脏、每 16ms 最多重建一次,最后一个目录读回 / 全部展开结束时同步重建。(边界审计第 354 轮,`explorer-many-expanded-folders-load-rebuild-linear.spec.ts`)

- 根读取失败后读回来的头几次可能是过渡态(可移动卷挂回途中挂载点只有 `.autodiskmounted`):7a1018d74 起变更事件重读 / loader 整树重读发现「展开中的子文件夹不在列表里」即作废展开状态,挂回后已展开的子目录全部收起(main 上保持展开)。读取失败过的目录在读到一次「子文件夹都还在」之前不据列表作废,之后照常核对。(边界审计第 357 轮,收敛后全量 e2e `explorer-volume-unmount` 查出,`explorer-root-remount-transient-listing-keeps-expanded`)

- 上条不全:「读到一次子文件夹都还在才退出豁免」在恢复后确有子文件夹被删时永不退出(卸载期间被删 / 权限错误恢复后被删),之后该目录下真删的展开中文件夹都不作废、同名新建显示成展开。改为缺了子文件夹时约 1 秒后退出豁免并重读确认,仍缺即作废。(边界审计第 358 轮复审,同 `explorer-root-remount-transient-listing-keeps-expanded`)

- 上条补:宽限期内又读取失败(卷再次掉线)时上一轮的确认计时器作废,下一次过渡态重新给满宽限;否则旧计时器按原时刻到期、读到第二次过渡态即作废。过渡态超过约 1 秒(慢卷)时按缺失作废、展开状态收起,与 VSCode 刷新时消失的节点不保留展开一致。(边界审计第 358 轮复审,同 `explorer-root-remount-transient-listing-keeps-expanded`)

- 重命名 / 新建时名字超长的「名称无效」提示截到 255 码元不切开代理对(末尾不显示 �)。(边界审计第 385 轮,`rename-invalid-long-name-surrogate`)
