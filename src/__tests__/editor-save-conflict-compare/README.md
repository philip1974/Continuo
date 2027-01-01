# editor-save-conflict-compare

对齐 VSCode 保存冲突的「Compare」(`textFileSaveErrorHandler.ts`:`ResolveSaveConflictAction` 打开
「{file} (in file) ↔ {file} (in Code) - Resolve save conflict」差异编辑器;标题栏动作 `acceptLocalChangesCommand`
「Use your changes and overwrite file contents」/ `revertLocalChangesCommand`「Discard your changes and revert to file contents」,
执行后回到原编辑器并关闭差异编辑器)。

## Contracts

1. 冲突确认框(⌘S 遇 EDITOR_DISK_CHANGED)按钮依次 [比较, 放弃更改并重新加载, 取消, 覆盖](三语),初始焦点仍在「取消」
   (覆盖不可恢复;比较 / 放弃也都不由回车误触)。说明文案提到比较。
   - 比较 → 确认框关闭,不写盘、tab 内容与脏态不变,打开差异 tab;来自关闭脏 tab 时的「保存」→ 这批关闭结束(同取消),tab 不关。
2. 差异 tab = dock 面板(type `conflict-diff`,id `conflict-diff:<tabId>`),落在原编辑器组面板所在的 dock 组里并获得焦点;
   同一文档已有差异 tab → 只激活它,不重建。标题「{name}（在磁盘上）↔ {name}（你的版本）」三语,随界面语言切换
   (params.titleKey + titleArgs,useDockLocaleSync)。
   面板类型注册为 hidden(不进 Dock「⋯」菜单,插件 app.dock.openPanel 按 type 打开也忽略)+ multiInstance。
3. 差异视图(懒加载 chunk,@codemirror/merge):
   - 左 = 磁盘当前内容,只读(可聚焦);右 = 原 tab 的同一文档:右侧输入即改原 tab(变脏、内容同步),原 tab 的编辑也同步到右侧。
     两向同步与编辑器组之间同一机制(见 `editor-groups` README「共享文档方案」;第 262 轮 B 组):传原始修改、不进对方撤销栈 ——
     右侧 ⌘Z 只撤右侧的输入,组里 ⌘Z 只撤组里的输入,任意撤销 / 重做序列都不把同一修改应用两次(此前右侧按单段差异把组里的修改
     记进自己的撤销栈:组里输入 `Y` 撤掉后右侧 ⌘Z 把 `Y` 加回来,组里再重做成 `YY`;右侧 ⌘Z 撤掉组里的输入);多处编辑按区段套用,
     对侧光标 / 选区随之映射(不被整体替换挤走)。版本对不上 / 程序化改内容按细粒度差异套用,同样不进右侧撤销栈;磁盘重载 / 还原
     只进编辑器组的撤销栈,右侧清空撤销历史。
   - 差异 tab 是活动面板、焦点在它的工具栏 / dock tab 等非正文处时,⌘Z / ⇧⌘Z 与菜单「编辑 → 撤销 / 重做」作用于右侧(先聚焦它),
     不落到别的编辑器组(VSCode `getActiveCodeEditor` 对差异编辑器返回 modified 一侧;第 265 轮,见 `app-menu-bar` 第 6 条第 5 步)。
   - 增删指示符(VSCode `diffEditor.renderIndicators` 默认开):并排时左侧变更行 gutter「−」、右侧「+」;内联时磁盘版本的只读块
     每行一个「−」、你的版本的变更行「+」(gutter 12px 淡底 + git 装饰色遮罩字形);强制颜色下 gutter `forced-color-adjust: none`
     + `Canvas` 底 `CanvasText` 字形,不只靠红绿底色区分。
   - 逐行高亮 + 行内差异;工具栏显示差异数 / 当前第几处;上一处 / 下一处差异按钮与编辑器内 Alt+F5 / Shift+Alt+F5
     (VSCode compareEditor.nextChange / previousChange)循环跳转,跳转后读屏播报「第 n 处差异，共 m 处，第 L 行」,无差异播报「没有差异」。
     同 VSCode `diffEditorWidget.goToDiff` / `_goTo`:「第几处」与跳转都以右侧(你的版本)的光标为准 —— 跳转移动右侧光标,按行号选块(下一处 = 起始行大于光标行的第一块,
     上一处 = 起始行小于光标行的最后一块;光标在块后一行行首、只有一处差异时同样跳);工具栏按钮 /
     右侧按键后焦点在右侧,左侧按 Alt+F5 焦点留在左侧;左侧光标移动不改变「第几处」。差异块变化(含磁盘版本更新:并排左侧改动、内联
     原文更新)即刷新差异数与第几处、导航按钮可用性(第 207 轮 B 组:此前内联下磁盘更新后计数不变,并排按左侧光标算)。
   - 两侧都是完整文本编辑器(VSCode 差异编辑器;第 207 轮 B 组):⌘F / ⌘G / ⌘/ / ⌥↑↓ / ⌘D / ⇧⌘K / ⌘] ⌘[ / 折叠等经命令注册表作用于
     获焦的一侧(见 `editor-text-commands` 契约 2),查找面板在该侧打开;左侧只读不执行编辑类命令(含 ⌃Space / ⌘I 触发建议:补全扩展
     自带键表的 ⌃Space、mac ⌥` / ⌥I 在只读视图里同样不弹,第 210 轮 B 组 3;VSCode triggerSuggest precondition 含 writable),
     查找 / 选择可用;不会作用到被差异
     tab 挡住的原编辑器。⌃G 转到行同一规则,作用于打开选择器前获焦的一侧(左侧只读也可跳转;见 `editor-goto-line`,第 208 轮 A1)。
   - 读屏名称:两侧文本区「{name}（在磁盘上，只读），编辑器」/「{name}（你的版本），编辑器」;工具栏 role=toolbar 有名称。
   - 行尾:「你的版本」与编辑器同一文档,回写 / 复制按文档行尾(无换行时取 `tab.eol` 并随其变化,见 `editor-crlf-line-endings`);
     磁盘版本一侧复制按它自己内容的行尾(第 291 轮 A1:此前无换行的文档选 CRLF 后在这里回车写回 `\n`,两侧复制都得 LF)。
   - 磁盘再次变化(fs:dir-changed 命中该文件,或 watcher 恢复覆盖它)→ 重读,左侧更新;读失败 → 提示原因,左侧为空。
     读失败与「文件过大,无法比较」提示只静态显示(不带 role / aria-live —— 与内容同次出现的 live region 多数读屏不播),出现时经
     常驻播报区(`src/lib/announce.ts`)播一次:读失败 assertive(VSCode 用户打开编辑器失败弹对话框)、过大 polite;同一原因的重读不重播。
   - 窄宽改单栏内联(VSCode `diffEditor.useInlineViewWhenSpaceIsLimited` 默认开,`renderSideBySideInlineBreakpoint` 900):差异区宽
     ≤ `CONFLICT_DIFF_INLINE_BREAKPOINT`(900)→ 单个可编辑编辑器 = 你的版本,磁盘版本被删 / 改掉的行以只读块显示在上方
     (@codemirror/merge `unifiedMergeView`,无逐块接受 / 拒绝按钮);宽度跨过阈值时随之切换(宽度为 0 = 隐藏 / 未布局 → 不切换)。
     切换只重建视图:你的版本内容(含未保存修改)、CRLF、光标位置不变,原先在差异编辑器里的焦点留在「你的版本」;磁盘版本更新、
     差异导航与读屏播报、接受 / 使用磁盘版本在两种布局下行为一致。两栏标题在内联时合成一行「磁盘 ↔ 你的版本」。
     面板移到 popout 子窗后按子窗的 ResizeObserver 观察差异区宽度(面板 `onDidLocationChange` 后重建,`usePanelHostWindow`),
     两侧视图按子窗文档重绑 root(同 `editor-popout-root`;第 266 轮 B 组 1:修前子窗里点「你的版本」第 2 行输入落到别处)。
     (偏离:VSCode 拖动分隔条从窄拉宽时保持内联,这里只按宽度判定;VSCode 读屏模式下不自动内联,这里不区分。)
   - 工具栏窄时换行(按钮组整体靠右,仍放不下再横向滚动),按钮文字不换行(设计层 Button `white-space: nowrap`)、不盖住代码;
     状态文字截断。
   - Markdown 按源码文本比较(markdown 高亮,不进 Milkdown)。
   - 两侧(并排与内联,含内联的磁盘版本只读块)跟随 `editor.wordWrap`(VSCode `diffEditor.wordWrap` 默认 inherit;⌥Z 切换同样即时
     生效)、`editor.lineNumbers`(关 → 只隐藏行号,变更 gutter 照常)、`editor.lineHeight`(与代码编辑器同一来源
     `--wm-editor-line-height`,字体缩放时一并放大)、字号与字体族;设置运行时变化即时 reconfigure,不重建视图
     (共享片段 `editor-line-layout.ts`)。切换换行前后视口顶部那一视觉行不动(同代码编辑器 `editor-word-wrap-viewport`;
     第 266 轮 B 组,修前顶部在折行长行中间时关换行,并排跳到文末、内联跳到文首)。
   - 缩进同代码编辑器(第 265 轮 B 组;此前写死 CodeMirror 默认 2 空格单位、tabSize 4):「你的版本」与原 tab 是同一文档,用同一份
     缩进记录(`editor-indentation`:按 `editor.tabSize` / `editor.insertSpaces` / `editor.detectIndentation` 与内容推断;状态栏缩进项 /
     命令 / 设置变化随之即时 reconfigure)—— 4 空格文件回车缩 4 格、⌘] 加 4 格,insertSpaces 关(不推断)时插 Tab(VSCode 修改侧与
     编辑器共用文本模型的 tabSize / insertSpaces);磁盘一侧是独立文档,按磁盘内容推断,缩进设置变化时重新推断。两侧挂
     `editor.guides.indentation` 缩进参考线与 `editor.occurrencesHighlight` 光标处单词高亮(同 `codemirror-editor-guides`,设置变化即时
     生效)。e2e `editor-save-conflict-compare`「你的版本跟随文件缩进」。右侧 Tab 缩进 / ⇧Tab 反缩进与代码编辑器同一键表
     (第 266 轮 B 组 2;修前 Tab 把焦点移出编辑器);只读的左侧不处理 Tab(焦点照常移出)。
   - 拖放同代码编辑器(`codemirror-media-drop`;第 266 轮 B 组 3,修前资源管理器拖来的文件插入绝对路径、Finder 拖来的文件把内容
     插到文首):拖来的文件不改两侧文档,由 dockview 在差异 tab 所在 dock 组里的编辑器组打开;差异 tab 单独成组时在该 dock 组里
     新建编辑器组打开(第 267 轮 A1,修前没有任何反应;见 `explorer-drag-out` 行为 2、`os-file-drop`);⇧ 放到右侧插入路径
     (Markdown:链接);同一编辑器内拖动选中文字照常。e2e「差异 tab 单独成组:从资源管理器 / Finder 拖文件…」。
   - `editor.scrollBeyondLastLine`(默认开,VSCode 差异编辑器两侧沿用 editor.*):最后一行可滚到顶部。内联 = 自己滚动的编辑器,
     挂 scrollPastEnd;并排两侧随内容撑高、同在 `.cm-mergeView` 里滚动(scrollPastEnd 按编辑器自身高度留白会越撑越高)→ 在公共
     容器 `.cm-mergeViewEditors` 底部留白 = 滚动容器可视高 − 一行 − 文档上下内边距(`applyMergeScrollPastEnd`,随滚动容器尺寸 /
     字体 / 行高 / 设置重算)。e2e `editor-save-conflict-compare`「并排跟随 editor.scrollBeyondLastLine」。
   - 并排两侧文本区等宽,自动换行时未改动的长行两侧折行一致、逐行顶端对齐(第 155 轮 A1:@codemirror/merge 只在差异块边界 /
     文档末尾插垫高块,不逐行对齐;此前左侧编辑器里 1px 分隔线、两侧行号位数不同使文本区宽度不同,折行数不同的高度差一路累积到
     下一处差异):两侧行号 gutter 末尾放同一个不可见占位(两侧较长文档行数的位数个「9」,`lineNumberSpacerFor`,任一侧行数
     跨位数即更新)→ gutter 等宽;分隔线画在左栏外层 `.cm-mergeViewEditor`(两栏 flex-basis 0 按外框分配剩余空间,边框不占
     文本区)。同宽、同字体、同文本 ⇒ 同折行。(偏离:VSCode `diffEditorViewZones` 在差异外按逐行高度差插对齐块;这里让两侧
     折行本身一致,不另插块。)
   - 大跨度滚动(拖滚动条 / 跳转)后仍逐行对齐:@codemirror/merge 6.13.0 在视口顶另插「同步占位」(上方未渲染行按估算高度,
     两侧估算可差上千像素),须按两侧新视口重算;它在一侧行高 / 视口变化时同步重算,但已排着一帧测量(它派发占位自己也会排一帧,
     且不要求必测)时直接跳过,那一帧到了也不测 → 留下按另一侧旧视口算的占位,两侧错开约千像素直到下一次行高变化(第 156 轮,
     负载下 e2e 偶发)。现两侧行高 / 视口变化后都让它下一帧必测(`remeasureMergeOnLayoutChange`,调私有 `scheduleMeasure(true)`)。
     守护(第 157 轮):面板单测用非文档事务把两侧视口滚进 3000 行未改动大段,断言下一帧 MergeView 重算占位(去掉调用即失败);
     模型单测用真实 MergeView 核对上游行为 —— 已排着一帧时视口变化不重算、`scheduleMeasure(true)` 后那一帧补上视口顶同步占位
    (升级 @codemirror/merge 时若上游修了或私有方法变了,此处先失败)。已知:同步占位按高度表对齐,两侧 DOM 可余下不到 1px 的差
    (上游行为,未处理)。
   - 两侧合计超过 `CONFLICT_DIFF_MAX_CHARS` → 不计算差异,显示提示;接受 / 使用磁盘版本仍可用。差异计算另有单次超时上限。
4. 动作(工具栏按钮 + 命令面板命令 `workbench.files.action.acceptLocalChanges` / `workbench.files.action.revertLocalChanges`,
   「文件」分类、无默认键、三语标题;命令作用于触发窗口的活动差异 tab,活动面板不是差异 tab → 什么也不做):
   - 接受我的版本 → 强制写盘(不再比较磁盘)、tab 干净;关闭差异 tab,原 tab 在其编辑器组激活并聚焦。
   - 使用磁盘版本 → 重读磁盘替换 tab 内容、tab 干净、不写盘;同样关闭差异 tab、回到原 tab。
   - 失败 → 按 code 提示,差异 tab 保留。
5. 原 tab 关闭(含改名:tab id 随路径变)→ 差异 tab 自动关闭。
6. 不持久化:写盘的 dock 布局剥离 `conflict-diff` 面板(同终端),重启不恢复(VSCode 的冲突比较内容来自一次性的冲突状态,
   这里不尝试恢复)。
7. 差异 tab 是触发窗口的活动面板时,保存类命令作用于它比较的文档(VSCode 差异编辑器就是编辑器,保存修改侧),不作用于被它挡住的
   编辑器组的活动文件(第 129 轮 B 组:此前 ⌘S 写了组里另一个活动文件 / 把冲突确认框弹在看不见的组里,切回时才冒出来):
   - 保存(⌘S、菜单「保存」、命令面板;popout 子窗里同样分发 `workbench.action.files.save`)→ 保存该文档。磁盘仍是外部版本 →
     不写盘、不弹覆盖确认框,error toast「保存失败 {name}：文件已在磁盘上被修改。请使用上方工具栏中的操作…」(三语,
     `panels.editor.conflict_diff.save_help`;VSCode textFileSaveErrorHandler 从冲突编辑器保存时再次显示 conflictEditorHelp),
     按文件只留一条、保存成功 / 还原 / tab 关闭后关掉;磁盘已不冲突 → 照常写入,差异 tab 保留;其它失败按 code 提示。
   - 另存为 → 经原编辑器组面板另存该文档;存到了别的文件 → 差异 tab 关闭,新文件在差异 tab 所在编辑器组显示并获焦(VSCode
     editorService.save:另存为结果是另一个编辑器 → 在本组替换原编辑器;第 267 轮 B 组:原文件还开在别的组时 tab id 不变,
     此前差异 tab 不关、右侧变成还原后的磁盘内容,新文件换进被挡住的组看不见);取消 / 存回原路径 → 差异 tab 保留。
     全部保存 → 该文档同上处理,其余脏文件照常保存;还原 → 同「使用磁盘版本」。
8. 未保存标记(VSCode DiffEditorInput.isDirty 取修改侧):差异 tab 比较的文档有未保存修改 → 差异 dock tab 显示 ●(同编辑器 tab:
   画在关闭按钮里、悬停换 ✕、非活动也常显;读屏经 aria-describedby 报「未保存的更改」三语);差异 tab 活动时标题栏 / 窗口标题
  (主窗与 popout 子窗)同样带 ●。保存后消失。其它非编辑器 dock 面板(终端等)不带。
   - 编辑器组被差异 tab / 设置页等编辑器区面板挡住时,作用于活动文件的命令(保存 / 另存为 / 还原 / 组内关闭 / 关闭编辑器组 /
     复制路径 / 在资源管理器中显示 / 编码 / 缩进 / Markdown 模式切换)不动被挡住组里的文件(no-op,同 visibleCommandEditorGroupId);
     全部保存仍保存所有脏文件,但被挡住的组不弹确认框(确认类失败只提示)。
   - 差异 tab 活动时(VSCode `getCodeEditor` 对差异编辑器取修改侧;第 284 轮 B 组,此前当作终端一类面板全部清掉):状态栏照常
     显示光标位置项「行 X，列 Y」,取「你的版本」(ConflictDiffPanel 按差异 tab 面板 id 登记;左侧获焦 / 移动光标不改变),点击 =
     转到行,焦点不在两侧正文时作用于「你的版本」(`gotoLineTextTarget`;⌃G 在左侧获焦时仍作用于左侧,见契约 3;差异 tab 被同组
     终端挡住 / 终端在别的组获焦时同样作用于「你的版本」并先露出差异 tab,第 285 轮 A1,同被终端挡住的普通编辑器);文件名 / 统计 /
     编码 / 行尾 / 缩进项不显示。标题栏悬停提示、macOS 代理图标与 ⌘ 点击 / 右键标题的路径菜单取它比较的文件(主窗与 popout
     子窗;`conflictDiffFilePathOf`),标题文字仍是差异 tab 名。
   - 差异 tab 上 ⌃Tab / 后退(⌃-)的第一步露出被挡住组的活动 tab(冲突文件),之后照常沿组 MRU / 导航栈(VSCode 差异编辑器是组内
     编辑器、进导航栈;见 `editor-recent-cycle`、`editor-navigation-history`)。

- 差异先按行、再在改动块里按字符(`lineFirstDiff`,同 VSCode 差异编辑器的行级差异 + 块内细化):@codemirror/merge 默认整篇按字符比较,
  较短一侧超过 scanLimit 换算的长度就退回粗略匹配,此前几十 KB 的文件只改分散几行也并成横跨几百行的 1 处。不同行内容超过约 6.3 万种时
  退回整篇按字符。行级差异先整篇按行 Myers(两侧合计两万行以内、30 ms 内跑完就用,同 VSCode;更大的文件先量编辑距离，只改了几行(D × 行数 ≤ 400 万)照样整篇 Myers;超时后库的粗略匹配在重复行多的大文件上要 1 秒多;唯一行少且挪了位置时锚点会把中间的重复行判成整段改动),
  跑不完再以两侧各只出现一次的行作锚点(最长递增子序列,同 `git diff --patience`),只在锚点之间做 Myers:
  改动分散的大文件(两万行每隔一行改)也逐行分开、首次计算不到 1 秒、编辑后增量更新几毫秒(此前整篇 Myers 每次按键卡到 1 秒,
  按计时预算退回整篇按字符又把改动并成横跨全文的 1 块);锚点之间仍超过 100 ms 才退回整篇按字符。规范:`conflict-line-diff.spec.ts`。

## 与 VSCode 的差异

- VSCode 冲突提示是通知(Compare / Overwrite),Continuo 沿用模态确认框,多一个「比较」按钮;「放弃更改并重新加载」保留。
- VSCode 两个动作只在差异编辑器标题栏;这里另进命令面板。
- 差异 tab 是 dock 面板(与「编辑器」面板并列的 dock tab),不是编辑器组内的文件 tab。
- 差异 tab 里保存遇磁盘冲突:VSCode 是可「不再显示」的通知(附 Learn More),这里是 error toast、无按钮。差异 tab 里的还原同
  「使用磁盘版本」会关闭差异 tab(VSCode 还原后差异编辑器留着、两侧相同)。复制路径 / 编码等命令在差异 tab 里 no-op
  (VSCode 作用于修改侧)。状态栏在差异 tab 里只显示光标位置项(编码 / 行尾 / 缩进项不显示;VSCode 按修改侧显示)。
- 一侧末行无换行、另一侧在其后追加行:@codemirror/merge 的块以整行为单位、末行之后没有位置,追加的行与末行并成一块(VSCode 显示为末行
  之后的插入)。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/conflict-diff-constants.ts` | 面板 type / id / params |
| `src/panels/Editor/conflict-compare.ts` | 打开差异 tab、接受 / 放弃、原 tab 关闭时自动关闭、命令 |
| `src/panels/Editor/conflict-diff-model.ts` | 纯逻辑:大小上限、差异块定位、dir-changed 命中、宽度 → 布局 |
| `src/panels/Editor/conflict-line-diff.ts` | 先按行再按字符的差异(DiffConfig.override) |
| `src/panels/Editor/ConflictDiffPanel.tsx` | 差异视图(MergeView / unifiedMergeView)与工具栏 |
| `src/panels/Editor/conflict-diff-mine-view.ts` | 差异 tab 的「你的版本」视图登记(活动差异 tab 的撤销 / 重做作用于它) |
| `src/panels/Editor/EditorPanel.tsx` / `src/lib/ConfirmDialog.tsx` | 冲突确认框的「比较」按钮(extraActions) |
| `src/shell/dock/strip-terminal-layout.ts` | 布局持久化剥离 |
| `src/shell/dock/useDockLocaleSync.ts` | 标题 titleArgs |
| `conflict-dialog.spec.tsx` | 契约 1 |
| `conflict-compare.spec.ts` | 契约 2、4、5 |
| `conflict-diff-panel.spec.tsx` | 契约 3(含并排视口滚进未改动大段后下一帧重算对齐占位;行尾:无换行的文档选 CRLF 后「你的版本」回车回写 / 复制 CRLF、改选 LF 跟上、磁盘一侧复制按其内容行尾);契约 8 状态栏光标位置登记 |
| `conflict-diff-group-sync.spec.tsx` | 契约 3(右侧与编辑器组同一文档:各自只撤自己的输入、重载不进右侧撤销栈、多处编辑光标映射) |
| `conflict-diff-editor-settings.spec.tsx` | 契约 3(两侧跟随换行 / 行号 / 行高设置、文档缩进、缩进参考线与单词高亮,并排与内联) |
| `src/panels/Editor/editor-line-layout.ts` | 行高 / 行号主题片段(冲突比较、搜索编辑器共用) |
| `conflict-diff-persistence.spec.ts` | 契约 2(标题随语言)、6 |
| `conflict-diff-model.spec.ts` | 纯逻辑单元(TDD);行高 / 视口变化后 MergeView 必重算对齐占位(真实 MergeView:已排着一帧时跳过、`scheduleMeasure(true)` 补上视口顶同步占位) |
| `conflict-diff-save.spec.ts` | 契约 7 |
| `src/shell/motion/SharedTab.tsx` / `src/shell/TitleBar.tsx` / `src/shell/dock/popout-window-titles.ts` | 契约 8(dock tab / 标题栏 / 子窗标题的 ●) |
| `../shared-tab/shared-tab.spec.tsx`、`../chrome-active-panel/*.spec.tsx` | 契约 8(含状态栏位置项、标题悬停提示) |
| `../macos-native-integration/title-bar-represented.spec.tsx`、`../editor-goto-line/goto-line-quick-open.spec.tsx` | 契约 8(代理文件 / 位置项点击转到行) |
| `tests/e2e/editor-save-conflict-compare.spec.ts` | 真实 Electron:冲突 → 比较 → 内容正确 → 接受 / 使用磁盘;Markdown 比较;差异 tab 里 ⌘S(主窗 / popout,契约 7);两组时差异 tab 里另存为 → 差异 tab 换成新文件(契约 7);差异 tab 与窗口标题的 ●(契约 8);差异 tab 里状态栏「行 X，列 Y」随右侧光标变化、点击转到行作用于右侧、标题代理文件为 a.ts(契约 8);工具栏按钮获焦 ⌘Z / ⇧⌘Z 撤销 / 重做右侧、组 1 不动(两组 / 唯一组被盖住);并排两侧跟随行高 40 / 关行号 / ⌥Z 换行 / 字体缩放;并排 + 换行两侧逐行顶端对齐(滚到 1/4 与窗口变窄后仍对齐,容差 1.5px,失败时输出两侧宽度、视口、占位与逐行顶端差) |
| `tests/e2e/conflict-diff-narrow.spec.ts` | 真实 Electron:窄窗口两组 → 内联、工具栏不溢出;拉宽 → 并排,内容不丢;内联跟随行高 / 行号 / 换行 |

- 「使用磁盘版本」读盘在途时原文档又有输入(第 139 轮复审):还原不套用、文档仍脏 → 差异 tab 保留,不当成已解决。

- 冲突差异视图「你的版本」只换了行尾(原 tab 更改行尾序列,行内容不变):同步 effect 文本相同即返回、没有事务,状态栏「已选择 N」仍按旧行尾计(CRLF 换行算 2)。同 CodeEditor 显式按新行尾重算。(边界审计第 367 轮,`conflict-diff-eol-only-change-selection-chars`)
