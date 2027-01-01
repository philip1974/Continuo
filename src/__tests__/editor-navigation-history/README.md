# 后退 / 前进(⌃- / ⌃⇧-)

对齐 VSCode `workbench.action.navigateBack` / `workbench.action.navigateForward`(HistoryService 的编辑器导航栈,
`workbench.editor.navigationScope` 默认范围)。此前没有后退 / 前进:⌘P 换文件、⌃G 跳远后回不到原处。

1. **命令**:id 同 VSCode,三语标题「返回 / 前进」。默认键 mac `ctrl+-` / `ctrl+shift+-`(⌃- / ⌃⇧-,Control 不是 ⌘);
   Windows / Linux `alt+left` / `alt+right`(VSCode Windows 默认值;VSCode Linux 默认是 Ctrl+Alt+- / Ctrl+Shift+-,Continuo
   的平台模型不区分 Windows 与 Linux,按 Windows 取)。经命令注册表接入快捷键页、命令面板键位与冲突判定。
   CodeMirror 在 Windows / Linux 上把 Alt+← / Alt+→ 当「按语法跳」(会吞掉按键)→ 去掉;mac 的 ⌃← / ⌃→ 不变。其 Shift 变体
   (⇧Alt+← / ⇧Alt+→,mac ⌃⇧← / ⌃⇧→)按 VSCode 归收缩 / 扩展选区(见 `editor-language-commands`)。
2. **什么时候记一条**(VSCode 语义):
   - **换编辑器**:活动编辑器(活动编辑器组 + 该组的活动 tab)换成另一个 —— ⌘P、资源管理器、搜索结果、终端链接、⇧⌘T、
     ⌃Tab、tab 点击、点进另一个编辑器组、关掉当前 tab 后相邻 tab 接替 —— 都经 editor.store 的活动 tab 变化统一记录;
     会话恢复(requestFocus:false 的程序化打开)不记。⌃Tab 按住修饰键连按只记最后落到的编辑器(途经的不留记录;VSCode
     在选择器里浏览不打开编辑器)。
   - **批量关闭**(第 300 轮;右键「关闭其他 / 右侧 / 已保存 / 全部关闭」、全部关闭 / 关闭编辑器组):组内先关非活动的、最后关活动的
     (VSCode editorGroupView `doCloseEditors` / `doCloseAllEditors`;`tab-batch-close.ts` `activeClosedLast`)→ 只记最终接替的
     编辑器。此前按 tab 顺序逐个关,关掉活动 tab 后按最近使用接替的同批 tab 被临时激活、记进历史,第一次后退落到没去过的文件。
   - **离开时补光标**:这条带换过来时该视图的光标(VSCode 记 `editorPane.getSelection()`,视图状态已恢复);
     ⌘P 等切回后台 tab 时视图在活动 tab 变化之后才挂载、按缓存恢复光标不产生选区变化 → 这条只记了文件。离开该编辑器(换走 /
     关掉,关掉时视图此刻仍登记着)且当前这条仍只记文件 → 按视图此刻的光标补上(Markdown 编辑 / 预览照旧只记文件;执行后退 /
     前进期间不补)。此前切回后台 tab 后不动光标直接 ⌘W,⌃- 重新打开落在第 1 行。
   - **同一文件里跳远**:活动编辑器的光标(取选区起止中较小的行)相对当前位置移动 **≥ 10 行**(VSCode
     TEXT_EDITOR_SELECTION_THRESHOLD)→ 新记一条:转到行(⌃G / Quick Open `:N` 的 Enter)、查找跳转、搜索结果点击、
     鼠标点远处都是这条路径。
   - **小幅移动 / 打字**:< 10 行 → 不新记,只把当前这条更新成最新光标(VSCode replace),所以后退回到的是离开前的光标。
   - **跳转 / 导航来源**(第 289 轮):相距 < 10 行、但不是同一行,且选区变化来自跳转(转到行 ⌃G / Quick Open `:N` 的 Enter、
     `@` 符号跳转、大纲点击)或带位置打开(`editor.openFile({line})`:搜索结果、⌘P `file:N`、转到定义、终端链接)→ 同样新记一条
    (VSCode `justifiesNewNavigationEntry`:SIMILAR 且 reason 是 JUMP / NAVIGATION)。来源经 CodeMirror 事务注解
     `navigationSelectionSource` 携带(scrollToLine `source` 选项)。此前 ⌃G 跳 5 行后 ⌃- 回不到原处。普通光标移动 / 打字照旧。
     **Markdown 编辑 / 预览**(第 290 轮):带位置打开(`openFileInEditor`)时活动编辑器是 Markdown 编辑 / 预览 → 先记下跳转前的位置
     (`recordNavigationOrigin`:编辑取光标所在源码行、预览取顶部可见源码行;代码编辑器的光标本就在栈里);目标是 Markdown 编辑 / 预览 → 定位成功后按源码行以 navigation 来源记目标 —— 与源码模式一致(此前完全不记:
     搜索结果 / ⌘P `file:N` 打开到编辑模式的 Markdown 后 ⌃- 回不到跳转前的行;锚点链接见 `markdown-anchor-links`)。调用方
     已在打开前记下来处(锚点链接先打开、后定位)时传 `originRecorded`,不再补记(否则多出一条目标文件打开时的顶部行)。
   - 转到行的实时预览与 Esc 取消不记;Enter 记「原位置 → 目标」。
   - 记录时当前这条还没有光标(刚换过来的文件尚未移动过),且这次是用户动作(点击 / 方向键 / 打字,CodeMirror 事务带
     userEvent)→ 先按移动前的光标补上(用户在该视图里实际停留过的位置),再判断是否新记。
   - **打开到第 N 行**(搜索结果、终端链接、调试栈帧等 `editor.openFile({line})`;后退到未打开的文件):视图刚挂载即程序化
     定位(scrollToLine,事务无 userEvent)→ 不补记视图初始的第 1 行,目标直接替换只记文件的当前这条 —— 只记一条,后退一次
     即回到来处(VSCode 同;第四十轮审计:此前多停一个第 1 行)。⇧⌘T 重新打开按视图状态恢复光标(建视图时即带上,不产生
     选区变化),同样只记一条。转到行(Quick Open `:N`)的 Enter 显式记「原位置 → 目标」,不受影响。
3. **栈**:每条 = 编辑器组 + 文件路径 + 光标(行 / 列;Markdown 编辑 / 预览模式与图片只记文件 —— 锚点链接跳转除外:按源码行记跳转前 / 后的位置,见 `markdown-anchor-links`)。上限 **50** 条,超出丢最旧;
   后退后再产生新导航 → 前进部分清掉。只在内存,不跨重启。
4. **窗口范围**:每个主窗一份(各主窗是独立的渲染进程);popout 子窗与其主窗共用一份(VSCode 辅助窗口与主窗共用一个
   HistoryService)。两条命令在 popout 子窗里也分发。
5. **执行后退 / 前进**:
   - 打开 / 激活该条的文件:原编辑器组还在 → 在原组;否则在触发窗口的编辑器组(`commandEditorGroupId`)。编辑器组关掉时，它的条目与相邻的同一文件同一位置(不论组)合并(拆分 ⌘\ 后关掉新组：此前后退落到同一处，白按两次才动)。文件没开着 → 读盘打开;
     读不到 → 「打开失败 <文件名>：<按 code 的原因>」(同资源管理器打开,`openFileOrNotify`;此前不带文件名)。
   - **非 UTF-8 文件**(第一百五十五轮):关闭时用户选定过编码(`encodingPinned`:⌘P / 资源管理器打开时在选择器里选的、通过编码
     重新打开 / 保存)→ 记下编码(只记栈里还有条目的路径;随移动改写、随删除 / 换根 / 清除历史丢弃;之后以自动识别再打开又关掉 →
     记录清掉),回到它时按该编码读,不弹选择器(VSCode 导航记录持有的 EditorInput 带 `preferredEncoding`;⇧⌘T 同理见
     `editor-reopen-closed`)。没有记录且不是 UTF-8(`FS_UNKNOWN_ENCODING`,如关闭后被外部改成 Latin-1)→ 弹编码选择器,选定后按
     该编码打开并恢复该条的光标与焦点;这次重开仍算执行中(不新记条目、不截前进部分)。此前两种都只弹不带文件名的提示、无选择器。
   - 有光标 → 移到该行列(越界夹到末行 / 行尾，见 6b)并居中(scrollToLine),编辑器获焦;Markdown 编辑 / 预览模式按源码行经 markdown-reveal-registry
     定位;只记文件的 → 只激活并聚焦。焦点意图(含来源)在命令入口、第一个 await 之前记下:第三方插件执行后退 / 前进而目标编辑器
     在另一窗口 → 该窗口只移到最上层、不激活(用户执行照旧激活,见 `popout-picker` README 第 4 条)。
   - 执行本身不产生新记录(VSCode navigating 标志)。栈到头 → no-op。
   - **冲突比较差异 tab(及设置页等编辑器区面板)挡住触发窗口的编辑器组**(第 267 轮):VSCode 差异编辑器作为活动编辑器进导航栈,
     后退回到冲突文件。这里后退的第一步回到被挡住组的**活动 tab**(露出并聚焦它),栈不动;再后退照常沿栈(b.ts …)。此前跳过
     冲突文件落到更早的文件,只开着冲突文件时无反应。刻意差异:差异 tab 本身不记入栈(无持久 id、关掉后条目即失效),前进回不到它。
     「挡住」按编辑器组面板在它自己的 dock 组里判定,与窗口活动面板无关(第 268 轮):焦点在同组终端里、终端挡在差异 tab 前同样
     先露出冲突文件;点差异 tab 使其来源组成为活动组,多编辑器组时后退作用于被挡住的组(同 ⌃Tab,见 src/__tests__/editor-recent-cycle/)。
     重启恢复后(面板 MRU 只有窗口活动面板)同样先露出冲突文件(第 269 轮:此前后退回到 b.ts)。
6. **文件被删除 / 移动**(`onEditorPathChange`):删除(含目录)→ 剔除其下条目,相邻重复合并,位置回到栈尾(VSCode remove);
   移动 / 改名(含目录)→ 条目路径同前缀改写,相邻重复合并。切换工作区根 → 不在新根下的条目剔除(同最近关闭栈)。
   **已关闭的文件被外部删除**(第 289 轮;VSCode `onDidFilesChange` gotDeleted → remove):工作区文件监听(`fs:dir-changed`,
   外部文件同步 useExternalFileSync 的同一订阅转给 `pruneDeletedNavigationEntries`)报告的变化项是栈里条目本身或其祖先目录 → stat 确认不存在、500ms 后复查仍不存在
   (原子保存的中间态不算)→ 剔除并合并;只改内容(changeOnly)不查。上报的文件名与条目按大小写 + Unicode NFC 折叠比较
   (`foldFileName`,与外部同步的重读匹配同一口径;第 290 轮:此前原样比较,栈里 `Foo.ts`、监听报 `foo.ts` 时不查不剔)。此前后退落到它时「打开失败」、停在原处。刻意差异:不在
   打开失败时自动跳过(VSCode 也不跳过);Linux 非递归监听只覆盖已展开目录。
   **关掉的无标题文件**(第 289 轮;VSCode 编辑器释放时 remove):从栈剔除并合并相邻重复(没有可回的内容;此前后退白按一次,
   编号复用时还会跳到同名的新无标题文件)。另存为在换 id 前已改指新路径,不受影响。
6b. **位置超出文档**(文件之后被外部改短 / git checkout):后退 / 前进到的行超出 → 文档末尾(VSCode `_validatePosition`),列超出 → 行尾(VSCode setSelection 由模型校正;
   同转到行、⌘P「文件:行」的 `clampGotoLine`;此前越界原地不动，后退看起来没反应)。
7. **终端里**:不让出,⌃- 照常交给 xterm,并截住冒泡、不交给全局分发(VSCode commandsToSkipShell 默认列表不含这两条命令,
   终端获焦时由 xterm 处理,不触发后退;第四十轮审计:此前 xterm 不发任何内容、事件冒泡到全局执行了后退,焦点离开终端)。
   带 ⌘ 的改绑键照常交给工作台(VSCode Meta 键跳过 shell)。见 `isTerminalKeptHotkey`。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/navigation-stack.ts` | 纯栈:记录 / 替换 / 上限 / 截断前进 / 删除 / 移动(EditorNavigationStack) |
| `src/panels/Editor/navigation-history.ts` | 每窗口一份:活动编辑器订阅、选区通知、后退 / 前进执行、路径变更 |
| `src/panels/Editor/codemirror-navigation-history.ts` | CodeMirror 选区变化 → 选区通知 |
| `src/panels/Editor/editor-commands.ts` | 命令 spec |
| `src/panels/Editor/codemirror-basic-setup.ts` | Win/Linux 去掉 Alt+← / Alt+→ 按语法跳 |
| `src/plugins/quick-open/use-goto-line.ts` | 预览 / 取消不记,Enter 记原位置 → 目标 |
| `src/panels/Editor/editor-recent-cycle.ts` | ⌃Tab 连按替换当前这条 |

## 规范

- `navigation-stack.spec.ts`:栈语义(阈值、跳转 / 导航来源、替换、上限、截断、删除 / 移动合并、离开时补光标)
- `navigation-history.spec.ts`:命令注册与键位、终端不让出、popout 分发、换编辑器 / 跳远 / ⌃Tab 记录、离开 / 关掉时补光标、后退前进执行、
  路径变更、工作区切换、CodeMirror Alt+← 去冲突、回到已关闭的非 UTF-8 文件(按记下的编码 / 编码选择器)、读不到提示带文件名、
  差异 tab 挡住编辑器组时后退第一步露出冲突文件、跳转来源 / `@` 符号相距 < 10 行新记、关掉的无标题文件剔除、
  已关闭的文件被外部删除剔除(pruneDeletedNavigationEntries;文件名大小写 / NFC 折叠)
- e2e `tests/e2e/conflict-diff-ctrl-tab-back.spec.ts`:差异 tab 上后退 → a.ts → b.ts;只有 a.ts 时露出 a.ts
- e2e `tests/e2e/navigate-back-forward.spec.ts`:⌘P 切回后台 tab(第 120 行)直接 ⌘W → ⌃- 重新打开回到第 120 行;
  ⌘P `lat.txt:2` 选 Windows 1252 → 换文件 → 关掉 → ⌃- 按该编码回到第 2 行;
  关闭后被改成 Latin-1 → ⌃- 弹编码选择器;⌃G 跳 5 行 → ⌃- 回到原行;关掉的无标题文件不白按;
  已关闭的文件被外部删除 → ⌃- 直接回到更早的文件;非活动 tab 上右键「关闭其他」→ ⌃- 第一次回到原活动文件
- `navigation-batch-close.spec.tsx`:右键「关闭其他」/ 全部关闭不记中途临时激活的 tab(活动的最后关)
- `navigation-goto-line.spec.tsx`:转到行的预览 / 取消不记,Enter 记原位置 → 目标(相距 < 10 行同样记)
- `navigation-popout.spec.tsx`:原组已不在 → 触发窗口(主窗 / popout 子窗)的编辑器组
- `navigation-open-at-line.spec.ts`:打开到第 N 行(editor.openFile / 搜索结果)、⇧⌘T、后退到未打开的文件 —— 只记一条;
  目标是 Markdown 编辑模式时同样记来处与目标(同文档相距 < 10 行也新记)

- `picker-origin-after-doc-change.spec.tsx`(边界审计第 197 轮):`:` / `@` 确认时记进历史的原位置取此刻视图的光标(预览不移光标),
  不用进入时存的偏移(选择器开着时文档变了,旧偏移落在别的行)。

- 活动文件被删除后当前位置置空,切回栈当前条那个编辑器(视图未挂载、只记文件)不另压一条(VSCode onSelectionAwareEditorNavigation 比栈当前条):第一次 ⌃- 就回到更早的文件。(边界审计第 316 轮,`navigation-deleted-active-no-duplicate.spec.ts`)
