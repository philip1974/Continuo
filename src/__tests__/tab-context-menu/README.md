# tab 右键菜单(对齐 VSCode 编辑器标签右键菜单)

编辑器文件 tab(`EditorHeader` 的 `TabNavItem`)与 dock 面板 tab(`SharedTab`:终端 / 设置 / Debug / 输出 / 编辑器组 / 插件
面板)右键弹出菜单;此前只处理中键,右键无反应。外壳共用 `src/lib/TabContextMenu.tsx`(Radix ContextMenu + design
`MenuItem`,同 Explorer / 终端右键菜单),菜单画在 tab 所在文档(popout 子窗里画在子窗)。

## 菜单项

| tab | 项(VSCode 同名同序) |
|---|---|
| 编辑器文件 tab | 关闭 / 关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭 ─ 复制路径 / 复制相对路径 ─ (svg)以源文本 / 图片预览重新打开 ─ 在 Finder 中显示 / 在资源管理器视图中显示 ─ (预览)保持打开 / 固定 ─ 向右拆分 / 向下拆分 / 移到上一组 / 下一组(见 `src/__tests__/editor-groups/`)─(Markdown / 图片)查找文件引用 |
| dock 面板 tab | 关闭 / 关闭其他 / 关闭右侧 / 全部关闭(同组、无分隔线,VSCode `1_close`;面板无「已保存」概念,不列「关闭已保存」) |

- 「关闭其他」只有一个 tab 时禁用;「关闭右侧」在最右 tab 上禁用。
- 复制相对路径相对当前 workspace 根(无根 → 绝对路径);复制 / 显示失败给 toast(同 Explorer)。已删除(orphaned)的文件
  tab「在 Finder 中显示」禁用。
- 「在资源管理器视图中显示」(VSCode EditorTitleContext `2_files`,排在「在 Finder 中显示」之后):只对工作区内、未删除的文件出现;
  显示侧栏并在文件树里展开、选中、聚焦该文件(同命令 `workbench.files.action.showActiveFileInExplorer`,见 `explorer-commands`)。
- svg 的「以源文本 / 图片预览重新打开」对应 VSCode 通用的「重新打开编辑器的方式…」(EditorTitleContext `1_open`):排在复制路径组之后、
  `2_files`「在 Finder 中显示」之前,自成一组。
- 「查找文件引用」(VSCode markdown 扩展 `markdown.findAllFileReferences`,editor/title/context 未指定 group;VSCode 菜单无 group 的项
  排在最后):tab 菜单最后一组(最大化组之后)。资源管理器右键仍在 `4_search`(见 `markdown-file-references/`)。
- 文案三语(`shell.tab.ctx.*`;路径项复用 `panels.explorer.ctx.*`)。

## 关闭语义(VSCode `editorGroupView.closeEditors` / `handleCloseConfirmation`)

- 目标集合(`src/lib/tab-close-targets.ts`,按 tab 顺序):关闭 = 自己;关闭其他 = 除自己外全部;关闭右侧 = 自己右边的;
  关闭已保存 = 执行那一刻不脏的(先把 Milkdown 尚未上抛的输入回写进 store,VSCode savedOnly 当场 isDirty();此前刚打的字所在的 tab 被算进「已保存」,弹「是否保存」、整批卡住);全部关闭 = 全部。
- 编辑器 tab 的「关闭其他」先把被右键的 tab、「关闭右侧」先把本组活动 tab 由预览转常驻(VSCode `closeOtherEditors` /
  `closeEditorsToTheRight` 先 `pinEditor`;见 `src/__tests__/editor-preview-tab/`)。
- **编辑器 tab**(`src/panels/Editor/tab-batch-close.ts` + `EditorPanel`):单个关闭与批量关闭同一路径。
  - 这批里**只有 1 个**仍脏的 tab:沿用「保存 / 不保存 / 取消」确认框(批量时先切到该 tab)。
  - **多于 1 个**:先弹**一个**合并确认框(VSCode `showSaveConfirm`):标题「是否要保存对以下 N 个文件的更改?」,逐行列出
    文件名(列表样式同资源管理器删除确认,最多 10 个,其余一行「…另有 N 个文件未列出」)+ 丢失提示;按钮「全部保存」(主按钮、
    初始焦点)/「不保存」/「取消」。「不保存」→ 不写盘、全部关闭;「取消」→ 整批不动。
  - 「全部保存」= 按 tab 顺序逐个保存(不再逐个询问)。遇磁盘已被外部修改 / 写保护 → 走该文件已有的覆盖确认:「覆盖」/
    「放弃并重新加载」成功 → 接着保存下一个;该确认「取消」或写盘 / 还原失败 → 整批结束、一个都不关。其它保存失败 → 失败提示
    (带文件名与原因),整批结束、一个都不关,改动留在 tab 里;之前已保存成功的文件已落盘(tab 保持打开、变为未修改),
    后面的不再保存 —— 与单文件「保存」失败不关闭的语义一致,用户处理后可再次关闭(此时合并框只列仍脏的文件)。
  - **全部处理完才一起关闭**:先关非活动的、最后关活动的(VSCode `doCloseEditors`;中途不临时激活同批的 tab,见
    `editor-navigation-history`)。单文件确认框:任一处「取消」→ 整批都不关(先前选「保存」的已落盘)。
- **dock 面板 tab**(`closePanelsInOrder`,对齐 VSCode `closeEditors`):先按顺序逐个跑各面板的关闭确认(终端运行中程序;
  确认框同时只有一个),全部放行后再按序统一 `api.close()`(关闭动画照旧,此时不再重复确认);任一处选「取消」→ 整批都不关
  (含前面已放行的)。单个关闭(× / 中键 / ⌘W / 右键「关闭」)仍是 `api.close()` 先问再关。

## 焦点(`tab-context-menu-focus.spec.tsx`)

- **所有菜单项**都在菜单先关闭、焦点按需还原(见下)**之后**才执行(VSCode 同:菜单动作在菜单关闭后运行)。
  - 关闭类项(编辑器 tab 的关闭 / 关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭;dock tab 的关闭 / 关闭其他 / 关闭右侧 / 全部关闭):
    否则 Radix 在菜单卸载后(setTimeout)才还原,抢走刚弹出的确认框的初始焦点(焦点留在背后 tab,Tab 进 CodeMirror)。期望同
    VSCode:确认框模态,初始焦点在「全部保存」/「保存」(dock:终端运行中程序的关闭确认同理)。
  - 动作同步移动焦点的项(「在资源管理器视图中显示」:父目录已加载时文件树在同一次渲染里就聚焦定位到的行;快捷键页「重置」聚焦
    该行的编辑按钮):否则模态菜单的焦点圈把焦点拉回菜单项、关闭后又还原到 tab。期望:焦点留在动作移去的地方(文件树的行)。
- 不弹框(无脏文件)时同 ⌘W / 点 ×:动作看到的焦点已在本组活动编辑器 / 面板(见下条)→ 关掉活动 tab 后焦点进(全部关完后)
  新的活动编辑器;只关掉非活动 tab(关闭 / 关闭已保存 / 关闭其他 / 关闭右侧)→ 焦点留在该组活动编辑器(VSCode 同点 ×)。
  dock 面板 tab 同理:右键「关闭」非活动面板后焦点在同组活动面板(`wrap-panel-close`)。
- 菜单关闭后,**只在焦点已丢失**(随菜单卸载落到 body / 脱离文档)时补焦点:
  - **编辑器 / dock tab**(`focusOnClose`,`tab-context-menu.spec.tsx` dock 用例):打开前焦点在被右键的 tab 上(右键按下 /
    Shift+F10)→ 回**该 tab 所在组的活动编辑器 / 活动面板内容**(VSCode editorTabsControl onTabContextMenu
    `onHide: () => this.groupsView.activeGroup.focus()`;右键按下让该组成为活动组)。此前还原到被右键的 tab(roving
    tabIndex=-1),之后键入落在 tab 上、不进编辑器。按本组,不跨窗口:popout 子窗里回子窗自己的组。该组没有可聚焦的编辑器 /
    面板(空组)→ 回 tab。打开前焦点不在 tab 上(macOS ⌃+单击 tab 按下被取消、不移焦,见 `shared-tab`)→ 回原处
    (VSCode ⌃+单击不激活组,activeGroup 仍是原来的)。
  - **列表行**(搜索结果、设置项、快捷键行)与无 `focusOnClose` 的用法:回到打开前的焦点(右键 / Shift+F10 时的那一行;
    VSCode 列表菜单关闭后焦点回列表)。popout 子窗里同样回到子窗里的元素(外壳自己还原:Radix FocusScope 按全局
    document = 主窗记录 / 还原,子窗里会落到 body);随后确认框「取消」/ Esc → 焦点回那里(VSCode 辅助窗口同)。
  通用规则,不逐项标注:
  - 动作自己移动了焦点 → 以它为准:「向右拆分 / 向下拆分」新组的编辑器获焦、成为活动组(同 ⌘\,VSCode 同);
  - 不移动焦点的项(复制路径 / 复制相对路径 / 在 Finder 中显示)、Esc → 编辑器 / dock tab 回该组活动编辑器 / 面板,列表行回该行;
  - 点菜单外部:被点处拿到了焦点(主窗点编辑器正文)→ 以它为准;没拿到(popout 子窗:菜单打开期间子窗 body 是
    `pointer-events:none`(Radix 模态菜单,菜单卸载即还原、无残留),mousedown 落到 `<html>`,Chromium 不把焦点给被点处)
    → 同上补焦点,键入不丢。
- **别的菜单开着时右键本 tab / 行**(`context-menu-reopen-focus.spec.ts`,e2e `context-menu-reopen-focus`):模态菜单令 body
  `pointer-events:none`,按下不移动焦点,打开前的焦点是旧菜单的项(随之卸载)或 body → 新菜单关闭后焦点会落到 body、键盘失灵。
  打开前(contextmenu,Radix 打开菜单之前)焦点已丢失或还在另一个菜单里时,把焦点给右键处最近的可聚焦元素(须在触发区内,
  `focusContextMenuTargetIfLost`);焦点在别处(右键按下已决定)不动。VSCode:右键行焦点移到该处,菜单关闭后回到它;右键 tab
  菜单关闭后回组的活动编辑器(见上)。
  本外壳(编辑器 / dock tab、搜索结果、设置项、快捷键行)与资源管理器右键菜单共用;终端正文菜单关闭后总把焦点交回终端,不涉及。
- 「重命名…」等随后打开自聚焦输入框的项仍是 `opensFocusedInput`(跳过还原);资源管理器右键「移到废纸篓」的确认框已由其
  `skipOnce` + FolderTree 接管焦点,不属本外壳。

## 键盘

tab 聚焦时 **Shift+F10 / 菜单键** 在 tab 左下角打开菜单(与终端右键菜单同一判定 `src/lib/context-menu-key.ts`);菜单内
方向键 / Enter / Esc 由 Radix 负责。双击 tab 切换组大小、菜单末尾「最大化组」见 `src/__tests__/dock-group-sizes/`;双击 tab 栏空白不做(前几轮已评估)。

## 触摸 / 笔长按

长按 = 在按下处右键(VSCode `base/browser/touch.ts` 长按派发 Contextmenu 手势,带 initialTarget,与右键同一处理):
**只开所按项的菜单**,菜单作用于所按项。Radix 的长按是每个触发区各自的 700ms 计时器、到时直接打开、不派发 contextmenu ——
嵌套触发区(资源管理器空白处菜单包住行菜单)会各开一个,触发区 / 行上 contextmenu 里的目标登记(资源管理器多选作用集、搜索结果
活动行、tab 打开前焦点与 popout 宿主、终端 popout 宿主)被跳过。共享 `src/lib/long-press-context-menu.ts`:触摸 / 笔按下由最内层
触发区记下按下的元素与坐标,计时器打开时改为在该元素上派发 contextmenu(button 0)走右键路径,外层计时器的打开忽略;之后系统
若再派发 contextmenu(Windows 抬手)= 再右键同一处,不重复开、不改目标。本外壳、资源管理器、终端右键菜单共用;鼠标右键不变。

## 规范

`long-press-context-menu.spec.tsx`(触摸 / 笔长按嵌套触发区只开行菜单、行上 contextmenu 登记照常、Esc 一次不留菜单、系统随后
再派发 contextmenu 仍一个、长按空白处开空白菜单、鼠标路径不变、长按中途移动不打开、tab 长按后 Esc 焦点回 tab);真机 e2e
`tests/e2e/touch-long-press-context-menu.spec.ts`(资源管理器多选后长按只作用于所按行、搜索结果长按第 N 行「消除」移除第 N 行、
编辑器 tab 长按后 Esc 焦点回该组活动编辑器,同右键);
`tab-context-menu-focus.spec.tsx`(右键关闭后确认框拿到焦点、不弹框时焦点进新的活动编辑器、关掉非活动的被右键 tab 后焦点留在活动编辑器、外壳「菜单关闭后才执行」语义、
动作移动焦点(含同步移动)时不还原 / 不移动时回 tab、子窗点外部焦点丢失时回 tab);
`tab-context-menu.spec.tsx`(目标集合、批量确认推进、两类 tab 的菜单项与动作、键盘打开、dock 批量关闭先问完再关 / 遇取消
整批不动);`editor-batch-close-confirm.spec.tsx`(多个脏文件的合并确认框:列表 / 全部保存 / 不保存 / 取消;「全部保存」中途遇写保护 / 磁盘冲突确认后继续或整批结束、其它失败整批结束);
真机 e2e `tests/e2e/tab-context-menu.spec.ts`(编辑器 tab 全部关闭遇脏文件确认、多个脏文件合并框「全部保存」遇写保护覆盖后继续、dock tab 关闭其他、
popout 子窗关闭 / 点正文关闭后的焦点、右键关闭非活动 tab 后可直接键入)与 `tests/e2e/editor-split.spec.ts`(右键「向下拆分」后新组获焦)。
- `stale-panel-close-mark.spec.ts`(边界审计第 204 轮):「关闭其他 / 关闭右侧 / 全部关闭」取到面板之后、真正关闭之前已被移走的面板跳过 ——
  不留永久的「关闭中」标记,同 id 的新面板也不会被误关。
- `batch-close-confirm-target-killed.spec.ts`(边界审计第 205 轮):逐个确认期间,被询问的终端会话被删(确认被撤销、面板由 reconciler 关掉)
  → 不当作用户取消,其余面板照常关闭(同确认期间 shell 自己退出)。

- 编辑器 tab 右键菜单开着时 tab 列表变化(别处打开 / 关闭 tab):菜单项状态与执行目标按当前 tab 列表(「关闭右侧」变为可用、「关闭其他」连新开的一起关;VSCode 执行时取 group.editors)。tab 项是 memo 组件,菜单开着期间订阅 tab 列表版本(TabContextMenu 新增 onOpenChange)。(边界审计第 354 轮,`close-to-right-targets-current-tabs.spec.tsx`)
