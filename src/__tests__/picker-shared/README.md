# picker-shared(重构:CommandPalette / QuickOpen 共享的 picker 机制)

## 行为契约

命令面板与 Quick Open 是同一种交互:**焦点留在搜索框(combobox),上下键移动虚拟化 listbox 的
选中行,Enter 触发当前项**。此前两边的 store action、virtualizer 接线、越界钳制、滚动跟随、键盘导航、
ARIA 属性逐段复制,a11y(A15/A100/A101/A111/A112)与 race(R48/R49)修复每次都要两边同步。
收口到 `src/plugins/picker/`:`createPickerSlice`(store 切片)与 `usePickerList`(列表机制)。
DOM 输出与收口前逐属性一致。

### 规则(createPickerSlice)

1. `open` 置 `isOpen=true` 并重置 `query=''`、`selectedIndex=0`;`close` 只置 `isOpen=false`。
2. `setQuery` 截断超长 query(E279)并把 `selectedIndex` 归 0。
3. `moveSelection(delta, max)` 循环移动;`max<=0` 归 0。`clampSelection(len)` 钳到 `[0, len-1]`。
4. 任何 action 在无变化时保持 state 引用不变(不触发订阅者)。

### 规则(usePickerList)

5. combobox:`role=combobox`、`aria-expanded` 恒 true;仅 `count>0` 时 `aria-controls` 指向
   `${idPrefix}-listbox`;`aria-activedescendant` 仅当选中下标在范围内**且**在渲染窗口内时指向
   `${idPrefix}-option-${index}`。选中项常驻渲染(virtualizer `rangeExtractor` = `rangeWithPinnedIndex`,同资源管理器焦点行):
   滚轮把它滚出可视区后仍指向它。
6. 键盘:ArrowDown / ArrowUp → `moveSelection(±1, count)`;Enter → `onEnter(selectedIndex)`;PageDown / PageUp →
   按可视行数翻页(VSCode Quick Input / List `focusNextPage` / `focusPreviousPage`:先到可视区完全可见的末 / 首行;已在末行 →
   末行成为首行后的新末行,已在首行 → 向上翻整页;不循环,共用 `src/lib/list-page-nav.ts`;所有用 `usePickerList` 的选择器:命令面板 /
   Quick Open(含转到行)/ 打开最近 / 主题选择器);以上都 `preventDefault`,其余键不拦。修饰键须匹配 VSCode `quickInputActions.ts`
   的绑定:↑↓ 接受无修饰 / ⌃(withCtrlMod)、mac 另接受 ⌘ / ⌘⌥ / ⌘⌃ / ⌘⌥⌃、其它平台另接受 Alt / Ctrl+Alt(分隔符导航键位,
   **刻意差异**:Continuo 选择器无分隔符,这些组合仍按一行移动);PageUp / PageDown 接受 Alt / Ctrl /(mac)⌘ 组合;**带 Shift**、
   mac 上单独 ⌥ / ⌃⌥ 的 ↑↓、其它平台带 Win / Super 键的组合一律不处理、不 `preventDefault`,交给输入框原生处理(⇧↑ 扩选到行首、
   ⌥↑ 移到行首)。Enter 任意修饰都触发(`quickInput.accept` 带全部修饰变体)。IME 组合中(`isComposing` / `keyCode 229`)的按键一律不处理(不执行、不移动、不拦默认)。
7. `count` 变化 → `clampSelection(count)`;`selectedIndex` 变化且 `count>0` → `scrollToIndex`。滚动容器带 `py-1`(4px,`PICKER_SCROLL_PADDING_Y`),
   listbox 在滚动内容里下移 4px → virtualizer 以 `scrollPaddingEnd` 4px 对齐行底,滚入的行完整可见(此前 ↓ / PageDown 滚入的行底被裁 4px)。
8. option:`id` / `role=option` / `aria-selected` / 绝对定位样式由 `getOptionProps(row)` 给出。

### 规则(PickerVisibleCount,常驻结果计数)

14. 所有用 `usePickerList` 的选择器(命令面板 / Quick Open / 打开最近 / 切换窗口 / 主题 / 界面语言 / 编码 / 定义·引用)在搜索框所在的
    常驻容器里渲染 `src/plugins/picker/picker-visible-count.tsx`:视觉隐藏、`aria-live=polite`、`aria-atomic=true`,随弹窗挂载即存在
    (先于首个结果),文字为「N 个结果」(`picker.visible_count_one/_other`,translateCount),结果数变化只改文字(同一节点),
    文字不变不重复播报、不防抖。对照 VSCode quickInputController `.quick-input-visible-count` + CountBadge「{0} Results」
    (list.onChangedVisibleCount 即时更新)。各弹窗的空态 / 无匹配 / 扫描中 / 截断提示只静态显示,不再自带 `role=status`
    (与内容同一次提交出现的 live region 多数读屏不播,同 ResultMessage / 设置搜索 / 快捷键页)。
    **刻意差异**(同 45e3633a 快捷键页):无结果时计数区读可见空态文案(`emptyText`)而非「0 个结果」——VSCode 把这类提示做成列表项
    随活动项读出,Continuo 是列表外文字;加载中(切换窗口列表未取到)`emptyText=''` 不读;Quick Open 扫描失败由既有 `role=alert`
    播报、计数区为空;截断 / 跳过目录提示不单独播报(VSCode 无)。不走 `src/lib/announce.ts`(那是一次性播报;此处是 VSCode 同款常驻区)。

### 规则(usePickerToggleHotkey)

10. 两个 picker 互斥:按 ⌘P 打开 Quick Open 前关掉命令面板,按 ⌘⇧P 打开命令面板前关掉 Quick Open
    (Quick Open 的占位文案同 VSCode「按名称搜索文件(追加 : 转到行，追加 @ 转到符号)」,不提 ⇧⌘P:文件模式下它是选中上一项,
    见规则 16;此前写着「⇧⌘P 切到命令面板」)。同一热键再按**不关闭**自身(VSCode QuickAccessController.show 同前缀直接返回:命令面板开着
    再按 ⇧⌘P 保持打开;此前 toggle 关闭)。Quick Open 的 ⌘P / ⇧⌘P 由搜索框先处理(规则 16),不冒泡到这里。
11. 从另一个选择器(或 Quick Open 的别的模式)切过来:去掉旧前缀的过滤文字接到新前缀后(VSCode QuickAccessController.show;
    `src/plugins/picker/show-picker.ts`,⌘P / ⇧⌘P 监听、F1、⌃G、⇧⌘O、转到工作区符号共用):命令面板 `abc` 按 ⌘P → Quick Open
    `abc`;`:12` 按 ⇧⌘P → 命令面板 `12`;文件模式 `foo` 按 ⇧⌘O → `@foo`。已以同一前缀开着 → 不动(F1 不清命令面板的文字)。此前切换时
    文字清空。
12. 只开着选择器时(其上没有确认框 / 授权框),打开选择器的命令(F1、⌃G、⇧⌘O、转到工作区符号)照常分发(VSCode Quick Input 不是
    对话框,这些绑定无 when 条件;此前 Quick Open 开着按 F1 / ⌃G 无反应)。BDD: `src/__tests__/hotkey-modal-suppression/`。

### 规则(选择器焦点与快速导航)

15. 对话框容器自身获焦(点列表 / 输入框四周留白、在行上按下拖到行外松开 → 浏览器把焦点给 `tabIndex=-1` 的 `role=dialog`)→ 焦点交回
    搜索框(`src/plugins/picker/picker-dialog-focus.ts` `focusPickerInput`,各选择器 `<Modal onFocus={focusPickerInput}>`;焦点落到容器里
    的按钮等可获焦子元素不改;design Modal 自身行为不变)。VSCode quickInputController:容器 focus → `inputBox.setFocus()`。此前焦点
    停在对话框上,↑↓ / Enter / 输入全部失效,只有 Esc 能关。
16. 快速导航(`usePickerList` 的 `quickNavigateKey`;VSCode `quickNavigate`):按键选中下一 / 上一项(拦默认、不冒泡),之后松开该组合
    里的 ⌘ / ⌃ / ⌥(或单独的 ⇧:⇧⌘P 先松 ⇧ 不算)执行选中项一次(QuickPick.registerQuickNavigation);列表为空不进入。只经 ↑↓ 移动、
    或只按了打开选择器那一次的组合键,松开修饰键不执行。快速导航中窗口失焦(⌘Tab 切走后在别处松开 ⌘;按选择器所在窗口,popout
    子窗同)即退出快速导航:回来后松开修饰键不执行,面板与选中项不变(VSCode Quick Open 失焦即关闭 `closeOnFocusLost`,快速导航随之
    结束;**刻意差异**:这里不关闭面板,只清快速导航状态)。
    - Quick Open 文件模式(VSCode `inFilesPicker`):⌘P / ⇧⌘P(其它平台 Ctrl+P / Ctrl+Shift+P)= quickOpenNavigateNext / Previous
      InFilePicker —— ⌘P ⌘P 松手打开列表第二项(最近打开里的上一个编辑器);⇧⌘P 不切到命令面板。
    - Quick Open `:` / `@` / `#` 模式:⌘P 切回文件搜索,保留前缀后的文字(VSCode `show('')` 换 provider 时沿用去掉旧前缀的过滤文字),
      不关闭;⇧⌘P 照旧切到命令面板。
    - 打开最近(mac):⌃R / ⌃⇧R = quickOpenNavigateNext / PreviousInRecentFilesPicker,松开 ⌃ 打开(⌘Enter 的「在新窗口打开」修饰
      不适用,同 VSCode 快速导航时 keyMods 失效)。**刻意差异**:其它平台不处理(Continuo 在其它平台不绑打开最近的 Ctrl+R)。
    - 其余选择器(主题 / 界面语言 / 编码 / 切换窗口 / 定义·引用)VSCode 无快速导航键,不设。

### 规则(pickerRowClassName,选中行可辨识)

11. 弹窗内容区背景是 `--md-surface-container-high`(= `bg-hover`),选中行不得用 `bg-hover`(计算值与背景
    完全相同,看不出选中)。两个 picker 共用 `src/plugins/picker/picker-row.ts`:选中 = `border-l-2 border-accent
    bg-accent/15`,未选中 = 同宽透明边 + 悬停 `bg-accent/10`。竖条色 `--md-primary` 对弹窗背景两主题 ≥ 3:1
    (WCAG 1.4.11)。对照 VSCode Quick Input:选中行是与弹窗底色明显不同的强调色(list.activeSelectionBackground)。
12. 行内次要文字(命令分类前缀 / 文件相对路径)走 `pickerRowSecondaryClassName(selected)`:常态 `text-fg-dim`;
    选中行与悬停行(行带 `group`,`group-hover:`)改 `text-fg-muted`。按 token 实值把 `--md-primary` 以行底透明度
    合成到 `--md-surface-container-high` 上,次要文字两主题 ≥ 4.5(选中 亮 6.25 / 暗 5.97,悬停 6.68 / 6.69;
    原 fg-dim 选中 4.05 / 3.20、暗色悬停 3.58 不达 AA)。对照 VSCode:选中行描述文字随
    `list.activeSelectionForeground` 提亮。
13. 行内命中字符(`<mark>`,`PICKER_MATCH_CLASS_NAME` = `bg-transparent font-semibold text-list-highlight`;VSCode
    `list.highlightForeground` + 加粗):Continuo 自有 `--md-list-highlight` 对弹窗底 / 选中行 / 悬停行(合成)两主题
    均 ≥ 4.5(亮色 `--md-primary` 在选中行上仅 4.31,故另设槽位)。

### 接线守卫

9. 两个 store 都用 `createPickerSlice`;两个组件都用 `usePickerList`,不再直接 `useVirtualizer`。

### 命中高亮(`highlight-surrogates.spec.tsx`)

模糊匹配按 UTF-16 码元(同 VSCode fuzzyScorer),命中下标可落在代理对一半:`highlightMatches` 把每段高亮扩到完整码点、
与前一段重叠的部分并入,不把 emoji 劈成两个孤立代理(此前显示成乱码)。

- mac `⌃N` / `⌃P`:下 / 上一项(VSCode `quickInput.next` / `quickInput.previous` 的 mac 副键;带 ⌘ / ⌥ / ⇧ 或其它平台交给输入框)。边界审计第 100 轮。

- 选中项跟随(`useFollowSelectedItem`,命令面板 / Quick Open 文件与最近文件夹 / 打开最近共用):选择器开着时列表变了而查询没变、用户已移动过选中项 → 选中项跟着原来那一项(边界审计第 118 / 119 轮;此前「打开最近」与未打开文件夹时 Quick Open 的最近文件夹列表只按下标记,最近列表跨窗同步后 Enter 切到了相邻的另一个工作区)。
