# 编辑器拆分(多编辑器组)

对齐 VSCode editor groups:编辑区可以有多个**编辑器组**,每组有自己的打开文件列表与活动文件;同一文件在多组打开时
共享同一文档(内容、脏状态、保存),一处编辑另一处实时同步。

## 参考:VSCode 的做法

| VSCode | 行为 |
|---|---|
| `workbench.action.splitEditor`(⌘\ / Ctrl+\) | 在活动组右侧新建组,把当前编辑器复制过去(含视图状态),新组成为活动组并获焦 |
| `workbench.action.splitEditorDown`(⌘K ⌘\,本实现无默认键) | 同上,向下 |
| 编辑器 tab 右键「向右拆分」 | 以该 tab 的文件拆分 |
| `workbench.action.focusFirst…EighthEditorGroup`(⌘1 … ⌘8) | 聚焦第 N 个组(激活其面板、聚焦其活动编辑器;组被同 dock 组的设置页等编辑器区面板挡住 → 聚焦该面板,不露出编辑器组,见 `open-panel-focus`);N 恰为「组数 + 1」时在最后一组右侧新建**空**组。只按**触发窗口自己的**编辑器组编号(多窗口时各窗口各自编号) |
| `workbench.editor.closeEmptyGroups`(默认 true) | 关掉组内最后一个编辑器 → 关闭该组;最后一个组保留为空编辑区 |
| 打开文件(Explorer / Quick Open / 链接) | 落到**活动组**(最近活动的组);文件已在别的组打开也在活动组再开一个编辑器 |
| 同一文件多组打开 | 共享 text model:编辑实时同步、脏状态共享;关闭其中一个编辑器不提示保存(文档仍在别的组打开) |

## 组模型(`src/stores/editor.store.ts`)

- **文档** = `tabs`(每个文件一份 `EditorTab`:内容 / 基线 / 脏态 / 外部同步状态)。所有「按文件」的操作
  (编辑、保存、外部重载、改名、删除、切 root)只改这一份,天然在所有组间共享。
- **组** = `groups: EditorGroup[]`(`{ id, tabIds, activeTabId }`)+ `activeGroupId`。组 id = dock 面板 id
  (`editor`、`editor:2`…,见 `electron/shared/editor-group-id.ts`)。
- **单组模式(只有一个组)与历史完全一致**:组的 tab 列表就是 `tabs`、活动 tab 就是 `activeTabId`(`groups[0]` 只记 id)。
  既有代码 / 测试直接读写 `tabs` / `activeTabId` 的语义不变。
- **多组模式**:`groups[i].tabIds` 是各组 tab 顺序;`activeTabId` 始终镜像**活动组**的活动 tab —— 标题栏、状态栏、
  Explorer autoReveal、Quick Open 最近文件、SDK、关窗脏确认等读 `activeTabId` 的地方自动获得「活动编辑器组」语义。
  每个文档至少在一个组里;组里只放存在的文档。
- 关闭组内 tab:只从该组移除;文档不在其它组时才从 `tabs` 移除。组因此变空且不是唯一的组 → 删除该组
  (closeEmptyGroups),活动组落到**最近使用的组**(`groupMru`,VSCode mostRecentActiveGroups;无记录才落到左邻,见
  `src/__tests__/editor-tab-management/`)。只剩一个组 → 回到单组模式(`tabs` 按该组顺序排列)。
  唯一的组变空时组保留(主窗空编辑区);但它的面板在 **popout 子窗**里 → 关闭该面板,子窗随之关闭(关掉最后一个编辑器、关闭文件夹
  同此;VSCode `AuxiliaryEditorPart.removeGroup`:辅助窗口最后一个组被移除即关窗,主窗编辑区总保留一个组)。主窗随后没有编辑器组
  面板 → 同既有 dock 空态,下次打开文件在主窗补建该组面板(第 285 轮 B 组:此前子窗留成空「编辑器」窗口,之后主窗打开文件另建
  `editor:2`;`trackEditorGroups`,e2e `popout-last-editor-group-close.spec.ts`)。
- 删除路径 / 改名 / 切 root 对每个组按同一规则重算其列表与活动 tab(脏 tab 保留、活动 tab 落到相邻项),变空的组同样关闭。
- dock 面板(组)被用户关掉(dock tab × / 中键 / ⌘W 关空组等所有 `api.close` 入口)且不是唯一组:**照 VSCode 先确认**只在该组
  打开的脏文档(关闭守卫 `editorGroupCloseGuard`,确认框在该组面板里):一个文件「保存 / 不保存 / 取消」,多个文件合并一个框
  「全部保存 / 不保存 / 取消」(与关闭脏 tab 同一套文案);取消 / 保存失败 → 组不关;保存 / 不保存 → 组关闭、其文档全部关闭。选「保存」时逐个保存、一个失败不停(无标题的等另存为,另存成的照常关;VSCode `AbstractCloseAllAction`):全部关闭只留下没保存成的,关组时有没保存成的则组不关(`close-all-save-partial.spec.tsx`)
  (「不保存」的修改在重新打开后可 ⌘Z 找回,同关闭脏 tab)。关闭时自动保存的文档直接保存、不进框。仍在别的组打开的文档不算
  随之关闭、不确认。命令面板「关闭编辑器组」(closeEditorsAndGroup)同一确认。未经守卫的移除(防御)仍把脏文档移到最近使用的组。
  唯一组的面板被关 → 文档保留(与历史一致,下次打开文件时面板补建)。popout 子窗关窗时面板回到主窗,不是关闭,不确认。

## 共享文档方案

- **CodeMirror**:各组各自一个 `EditorView`,文本源是 store 里同一份 `content`。A 组的每次修改(输入 / 撤销 / 重做 / 命令)
  以 A 那次事务的**原始修改**(ChangeSet)套进同一文档的其它视图,以及别组**缓存着的状态**(该组此刻切到了别的 tab;
  `applyChangesToCachedCodeEditorStates`),再 `updateContent` 写进 store —— 接收端不按文本重新求差异(VSCode 各编辑器共享一个
  text model,一处编辑就是对 model 的那次编辑)。按内容版本对齐:接收方的文档正是 A 修改前的内容才套;对不上的(如 Markdown 编辑
  模式改的)由 value 同步 effect 以细粒度差异套用。B 的光标 / 选区随变化映射、恰在边上的插入并入(见 `editor-external-append-cursor`);
  B 自己的 `onChange` 被抑制,不回写。该事务**不进 B 的撤销栈**,B 已有的撤销历史按原始修改精确映射,与 Milkdown 一侧一致:在 B 撤销
  只撤 B 自己的输入,不会把 A 刚撤掉的修改加回来(否则撤销 = 别组的重做,重做失效)。此前按文本差异(公共前后缀单段)重建别组的修改,
  差异分不清「A 插在这里的新行」与「B 刚插的那行」,B 撤销时把行拼坏(第 91 轮审计:两组在同一行尾各加一行,⌘Z 后 `L2foo\n\nL3`)。
  外部进程改盘 / 还原文件(`reloadEpoch` 递增,作为 prop 传给 CodeEditor)以**细粒度差异**(`documentChanges`;整行增删写成「上一行
  行尾的换行 + 该行」)套用但**进撤销栈**、自成一组(见 `editor-revert-file`):只替换真正改了的区段,别组之后的输入在撤重载时留在
  原处。VSCode `ModelService._computeEdits` 取单段(按行去公共前后缀)—— 它的撤销栈共享,单段不影响别的编辑器;这里单段会把别组的
  输入卷进重载区段,撤重载时被搬走 / 重复(第 91 轮审计),故取细粒度(刻意差异)。差异算法同 VSCode 差异编辑器
  (`defaultLinesDiffComputer`:先按行求差异,再只在改动的行内细化到字符,限定工作量):行级取两边各只出现一次的行作锚点、锚点之间
  用 Myers,行数相同的改动块逐行配对细化;总工作量有上限,超出的区段退回单段;同一次重载各视图 / 缓存状态求的是同一对内容,只算一次
  (第 92 轮审计:原先整篇按字符求差异,1 万行每 10 行改一处 19s、10 万行 > 12 分钟)。落点有歧义(重复内容)时取最靠后的,与最长公共
  前缀单段替换的选法一致(`ab` → `abab` 在后面插 `ab`)。已知限制:差异里共用的换行归属有歧义,别组整行删掉了重载改过的那一行、再撤
  这次重载时,恢复的旧行可能少一个换行(不丢字、不重复)。
  保存冲突比较的「你的版本」一侧(`ConflictDiffPanel`,不属于任何组)同样登记为接收方、经同一入口发出(`registerDocChangeReceiver` /
  `shareDocChange`),对不上时细粒度差异、不进它的撤销栈,重载时清空它的撤销历史(第 262 轮 B 组:此前它按单段差异把组里的修改记进
  自己的撤销栈,撤销 / 重做后同一修改被应用两次;见 `editor-save-conflict-compare`)。
- **Milkdown**:各组各自一个 Crepe 视图。B 组发现 store 内容被**别处**改了(不是自己最近上抛 / 回写的)→ 把新内容解析成
  ProseMirror 文档,只替换与当前文档不同的那一段(`findDiffStart` / `findDiffEnd`,不重挂载):B 的光标 / 选区随事务映射
  (VSCode 各编辑器保留自己的光标);该事务不进撤销栈,B 已有的撤销历史被映射过去 —— 在 B 撤销只撤 B 自己的输入
  (VSCode 撤销栈属于 text model、跨组共享,这里按视图独立);套用的内容即 B 的新基线,不再上抛。只读预览同样增量套用。
  外部进程改盘 / 还原文件(reloadEpoch 递增)同样就地套用但**进撤销栈**、自成一组(⌘Z 找回重载前的内容,见 `editor-revert-file`)。已知限制:两组几乎同时在同一 Markdown 里输入(防抖窗口内切组继续打)时,后上抛者覆盖
  (B 尚未上抛的输入被套用覆盖)。`editor-groups-milkdown-sync.spec.tsx` 用真实 Crepe 钉住。
- 视图状态缓存(撤销历史 / 光标 / 滚动)按「组 + 文档」保存;拆分时先把源视图的当前状态存入缓存,新组的视图挂载时取用(VSCode
  拆分复制视图状态:光标 / 滚动 / 折叠)。**撤销历史不复制**,留在源组;文档新挂进一个组、取用别的组的状态时同样不带撤销历史 ——
  各组撤销栈独立,同一步留在两个组的栈里会被撤 / 重做两次(源组删掉一段后拆分,两组各 ⌘Z 把那段插回两遍)。文档在本组关掉 / 移到
  别的组 / 组被关闭后视图卸载,不再存入本组缓存(否则之后再进本组时取回带撤销历史的旧状态)。**移动**(移动编辑器命令、合并组、
  `moveTab`、关组时把只开在该组的 tab 移到别的组;目标组原先没有它)不是拆分:源组的状态(挂着的视图的当前状态或缓存的)连同撤销历史、
  光标整体交到目标组名下(`handOverEditorViewState`,VSCode moveEditor 同;第 92 轮审计:移过去后 ⌘Z 与光标丢失);目标组已有该文件
  → 用目标组自己的那个。popout 弹出 / 收回只移 DOM,视图不重建。之后两个视图各自的撤销历史独立,每组只撤 /
  重做本组的输入(残余差异:VSCode 的撤销栈属于 text model、跨组共享,在任一组 ⌘Z 都按时间倒序撤两组的输入,拆分后新组也能撤拆分前
  的输入;这里在 B 撤不到 A 的输入,要回 A 组撤)。
- **磁盘重载 / 还原只进一个组的撤销栈**(`reloadUndoGroupOf`:显示着该文档的组里最近使用的那个 —— 活动组优先,还原由活动组发起;
  CodeMirror / Milkdown 同口径,两组一个源码一个编辑模式也只记一处)。其余显示它的组以不进撤销栈的方式套用,并**清空本组撤销 /
  重做历史**。文件在各组都在后台 tab 时,store 把重载就地套进各组缓存着的状态(`reloadCachedCodeEditorStates`,不等重挂时重建),
  最近使用的那个组的进撤销栈(切回后 ⌘Z 找回重载前的内容,更早的历史保留),其余组的同样清空。理由:同一次重载进了两组的栈,一组
  撤掉后另一组栈里那一步被映射成「再插一遍原文」(`alpha` → `alphalpha`、还原后 `XXalpha`);别组在重载之前的输入(如删掉的一段,
  撤销 = 插回)已被重载盖过,留着再撤同样会把重载恢复的内容再插一遍。VSCode 共享撤销栈里这些输入在重载之下,不先撤重载够不着 ——
  各组独立的撤销栈排不出这个先后,只能清空:撤重载要回记下它的组,其余组重载前的输入不再可撤(刻意差异)。即使改为细粒度差异 +
  原始修改映射,这一条仍必要(重载插回的内容与别组栈里「插回」的旧步骤是同一段文本,映射无从区分)。
  另存为覆盖了别的组里开着的目标文件(那些组的目标 tab 留下,见 editor-save-as)同此口径:`retargetTab` 递增目标的 `reloadEpoch`,
  记入哪组跳过被换掉的组(`reloadUndoSkipGroups`:发起组的视图已是新内容、撤销历史是原文件的),由显示 / 缓存着目标的别的组记下 ——
  ⌘Z 回到被覆盖前的内容,再 ⌘Z 撤更早的编辑(VSCode `modelService.updateModel` 把整篇替换作为一步推入目标的撤销栈;第 266 轮,此前
  当作别处的修改套进来,目标原有的历史被映射到新内容上)。Milkdown 编辑模式的目标视图同此口径(此前没跳过发起组：显示目标的组被清空撤销历史，覆盖不可撤销)。
- 记下重载的组自己也有问题,只在**文档还开在别的组**时出现:重载是按内容差异算出的修改,重复内容里落点有歧义(`ab` → `abab` 插的是
  哪一个 `ab`,`[a][b]` → `[a][c][b]` 插的是 `[c]` 还是 `c][`)。别组之后删掉 / 改动了紧挨着或压着重载改动处的文字,本组的重载这一步
  按位置映射,撤 / 重做时删掉用户原有的文字、拆开别的内容(第 92 轮审计:`ab` → `abab`,别组删掉第二个 `ab`,本组 ⌘Z 得 `\n`;
  `- item` 复制一行同理拼坏行);重载插回了本组先前删掉的内容、别组删掉又撤回那段时,重载这一步被映射成空、提前出栈,本组再 ⌘Z 插第二遍。
  归一化落点挡不住所有写法,故:记下重载的组记住重载改动的区段(`reloadRanges`,随之后的修改映射;被删掉的收成一点),**别组的修改
  碰到这些区段**(原始修改套进来、按差异同步、套进缓存状态都算)→ 该组清空撤销历史(撤不了这次重载,刻意差异:VSCode 共享撤销栈,
  撤重载前必先撤别的编辑器之后的修改);别组改的是别处 → 撤重载照常只撤它改的那几处、更早的历史照常保留(VSCode 同)。
- 不变量:任意组的任意撤销 / 重做序列都不把同一次修改应用两次、不拆开 / 删掉别的内容、不把行拼坏(`editor-groups-undo-fuzz*.spec.tsx`
  随机操作 fuzz,公共部分 `../_helpers/editor-undo-fuzz.tsx`:2–3 组 × 50 种子 × 120 步,打字(单 / 多光标)/ 删除 / 换行插行 / 撤销 /
  重做 / 外部重载 / 还原 / 保存 / 切换活动组 / 切到别的 tab 再切回(后台 tab 被外部修改)/ 把 tab 移到别的组 / 关组 / 重开;token 全局
  唯一,三种写法各一个文件:两个 CJK 字符(差异撕不开)、共用分隔符的 `[0a3]`、共用长前缀的「重复单词」`item0a3;`(后两种让重载差异的
  落点有歧义;原先只用 CJK 恰好不产生歧义,掩盖了第 92 轮的问题)。每步断言只含发出过的完整 token、不重复,新行 token 仍在行首,每次撤销 /
  重做只增删该组(含随移动交过来的)某一次输入或某一次重载的 token,各视图与 store 一致)。
- `viewRefs`(SDK 跳行、会话视图状态等用)每个文档指向最近登记的视图;该视图卸载时回指同一文档在别组仍挂着的视图。
- 聚焦句柄(打开文件后聚焦编辑器)按「组 + 文档」登记,`requestEditorFocus` 缺省聚焦活动组里的视图。

## 持久化(`editor` 会话段,向后兼容)

- 旧字段不变:`openFilePaths` = 全部打开的文档(各组并集,旧版本可照常恢复成单组)、`activePath` = 活动组的活动文件。
- 只有多组时追加 `groups: [{ id, openFilePaths, activePath }]` 与 `activeGroup`;单组时写出的形态与旧版逐字节一致。
- 读旧格式(无 `groups`)= 单组。读到 `groups`:先按并集恢复文档,再按组分配;读盘失败的文件跳过,变空的组丢弃。
- dock 布局里的多个 `editor*` 面板随 dock 布局恢复;组与面板在启动恢复结束后对齐:没有面板的组并入有面板的组(文档不丢),
  没有文档的多余组面板关闭。同一窗口切回文件夹的快照恢复(dock 布局不随之切换)改为给没有面板的组按组顺序补建面板(见
  `workspace-snapshot/`),不并入;切走时变空的组面板仍在关闭动画(`EXIT_DURATION_MS`)中就切回 → 撤销该面板的关闭并复用它
  (否则动画结束移除面板时 `removeGroup` 把组并进别的组;第 231 轮)。
- 编辑器段与 dock 布局分别防抖写盘:kill -9 落在两次写盘之间时,编辑器段可能已有 ⌘\ 拆出的(活动)组、布局里还没有它的面板。
  恢复时为活动组补建的面板拆分在主窗已有编辑器组(空间顺序最后一个)的右侧,不叠成同一 dock 组里的标签(否则随后的布局写盘
  把叠放固定下来,之后每次重启都如此);补建后的布局照常写盘,再重启保持左右拆分(e2e `editor-groups-restore-inconsistent.spec.ts`)。
  反过来布局里有组面板而编辑器段没有该组 → 按上一条作为多余面板关闭。

## 组的空间顺序(`src/shell/dock/editor-group-order.ts`)

对齐 VSCode `GroupsOrder.GRID_APPEARANCE`:用户可感知的「第 N 组」一律按位置 —— dock 标题「编辑器 N」、⌘1/⌘2/⌘3(及「组数 + 1」
新建组时以空间上最后一组为参照)、重置布局的分栏次序、读屏名称里的组号。

- 主窗:dockview 序列化网格树(`toJSON().grid.root`)深度优先 —— 横向分支从左到右、纵向分支从上到下;同一 dock 组里叠放的
  多个编辑器组按 tab 顺序;浮动组排在网格之后;网格里找不到位置的(瞬时状态)按 store 组顺序兜底。不看 DOM 坐标。
- popout 子窗:各子窗按其 dock 组的 tab 顺序各自从 1 编号,不计入主窗。
- **store 的组顺序不随拖动改写**:`groups` 仍按创建 / 插入顺序(拆分插在源组之后),只用于持久化与内部查找;位置相关的
  功能都从 dock 现场求,dock 布局本身随会话持久化,重启后编号与位置仍一致。不同步 store 顺序 → 拖动换位不触发编辑器会话写盘,
  也不会与 popout 子窗各自编号的口径冲突。

## 适配点(按「活动编辑器组」语义)

| 功能 | 处理 |
|---|---|
| 打开文件(Explorer / Quick Open / 终端链接 / SDK openFile) | `openTab` / `switchTab` 缺省落到活动组 |
| 标题栏 / 状态栏 / autoReveal | 读镜像的 `activeTabId`;非编辑器面板判定按「组 id 形态」而非固定 `'editor'` |
| dock 面板激活 / 编辑区获焦 | 设为活动组(`setActiveGroup`);激活冲突比较差异 tab → 其来源组(仍在时)设为活动组(VSCode 差异编辑器在组内,点它激活该组;第 268 轮:此前点差异 tab 不改活动组,⌃Tab / ⌃- 改的是另一个可见组) |
| DockShell 打开文件激活编辑器 | 激活 / 补建**活动组**的面板(主窗已有别的编辑器组面板 → 补建在其右侧) |
| ⌘W / ⌘S / 下一个·上一个编辑器 | 作用于活动 dock 面板所在组 / 活动组(EditorPanel 动作按组登记) |
| Markdown 自动保存 | 每个组面板各自调度其活动文件;同一文档的保存按文档串行(saveChains),两组同时到点也只写一次盘 |
| 终端里的 ⌘\ / ⌘1–8 | 让出给命令(focus*EditorGroup 同 VSCode commandsToSkipShell;拆分只在带 ⌘ 时让出,Ctrl+\ 仍是 shell 的 SIGQUIT) |
| 组内批量关闭(右键关闭其他等) | 只关本组;仍在别组打开的脏文档不弹确认 |
| 关窗脏确认 / 外部文件同步 | 按文档(全部组)—— 未改 |
| F6 / 面板聚焦 | 每个组面板都有 `data-editor-panel-root`;e2e 定位多组时取活动组 |
| 启动后聚焦活动编辑器 | 活动面板是任一编辑器组即可 |
| popout | 编辑器组面板可弹出(面板 id 不变,组随之);在 popout 组里拆分 → 新组作为同一 dock 组里的另一个面板(popout 组不能再分栏);⌘1/⌘2/⌘3 只在主窗分发,只数主窗(grid / floating)里的组,不够时以主窗最后一组为参照新建 —— 子窗里的组既不计入也不作参照 |
| tab 栏样式 | 非活动组的活动 tab 用 design `TabNav` 的 `unfocused`:保留选中底色、去掉强调下划线、文字 fg-muted(VSCode `tab.unfocusedActive*`);活动组按**窗口**判定(见下「每窗口活动组」),下划线 / 文字变暗 / 关闭按钮透明度 / 高对比轮廓都随 `data-unfocused` 一起按窗口 |
| 每窗口活动组 | 主窗与各 popout 子窗各有自己的活动编辑器组 = 组 MRU(`[activeGroupId, ...groupMru]`)里属于该窗口的第一个(`windowActiveEditorGroupIdOf`,`shell/dock/editor-group-windows.ts`;组所在窗口取 dock 组的 `windowKeyOf`,弹出 / 收回 / 拖到子窗 / 恢复布局后重算)。只用于 tab 栏视觉:子窗获焦(全局活动组在子窗)时主窗自己的活动组仍不 unfocused,点回主窗子窗的组同样不变暗(VSCode 主窗与辅助窗口的 EditorPart 各自维护 `_activeGroup`,`.editor-group-container.active` 按窗口)。全局 `activeGroupId`(命令目标、打开落点等)语义不变;所有组同窗(或 dock 未就绪)时即全局活动组 |
| 单例面板去重 | `editor:N` 不当成旧版多开的重复编辑器面板关闭 |
| dock 面板标题 | 「编辑器 N」的 N = 该组在所在窗口里的**空间位置**(与 ⌘1/⌘2/⌘3、重置布局、读屏组号同一来源 `editorGroupNumbers`,见下「组的空间顺序」),第一位为「编辑器」不带号;**不是组 id 的号码**(`nextEditorGroupId` 复用最小空号)—— 对齐 VSCode EditorGroupView「Group N」按 GRID_APPEARANCE 位置、增删 / 换位后重新编号。主窗(grid / floating)一起编号;popout 子窗里的组按各自子窗的 tab 顺序编号(⌘N 不在子窗分发,VSCode 辅助窗口也各自从 Group 1 起)。组增删 / 拖动换位 / 移入移出 popout(含重启恢复的子窗挂上与关闭 —— dockview 此时不保证发布局事件,另订阅各编辑器组面板的 `onDidLocationChange`)/ 恢复布局 / 切 locale 时重算(`panels.editor.title_numbered`,`useDockLocaleSync`)。用途:popout / 浮动组里拆分、拖进同一 dock 组时多个编辑器组面板叠成同组 tab 可区分(`i18n-strings-r2/dock-locale-sync.spec.tsx`,e2e `editor-split.spec.ts`、`editor-group-order.spec.ts`) |
| 读屏名称 | 所在窗口有多个编辑器组时编辑区名称「<文件名>，编辑器组 N」(VSCode「<name>, Editor Group N」),N 同 dock 标题;单组不变(见 `src/__tests__/editor-accessible-name/`) |
| 视图:重置布局 | 编辑器组不合并,保持左右分栏(见 `src/__tests__/dock-reset-layout/`) |

## 未做

- 拖文件 tab 到另一组 / 组边缘拆分(编辑器内层 TabNav 无跨组拖拽;dock 层仍可拖动整个组面板)。
- ⌘\ 拆分空组(无活动文件时为 no-op;⌘N 聚焦尚不存在的下一组仍会新建空组)。
- 调试断点 / 执行行装饰按 `viewRefs`(每个文档指向最近登记的视图)同步:同一文件在两组打开时只有其中一个视图显示装饰。
- 编辑器组全部在 popout 子窗时主窗 ⌘1 为 no-op(VSCode 主窗总有编辑器组;这里不为此在主窗补建空组)。
- ⌘K ⌘\ 和弦(向下拆分在 VSCode 的默认键):命令分发不支持和弦,向下拆分无默认键(命令面板 / tab 右键 / 可自行绑定)。

## 规范

| 文件 | 覆盖 |
|---|---|
| `editor-groups-store.spec.ts` | 组模型:拆分、组内打开 / 切换 / 关闭、关空组、共享文档、删除 / 改名、移除组、恢复布局 |
| `editor-groups-persist.spec.ts` | 会话快照按组写出、旧格式读为单组、按组恢复 |
| `editor-groups-panel.spec.tsx` | 两个组面板各自渲染自己的 tab;一处编辑另一处同步;撤销按组独立(同步不进撤销栈、重载进);组内关闭;tab 右键向右拆分 |
| `window-active-group.spec.tsx` | 每窗口活动组:窗口内组 MRU 的第一个;组在子窗时两窗各自的活动组都不 unfocused;收回主窗 / 再弹出后重新判定;全在主窗时同全局活动组 |
| `tests/e2e/popout-editor-group-unfocused.spec.ts` | 真实应用:⌘\ 拆组 → 移到新窗口 → 点子窗 / 点回主窗,两窗的活动组 tab 栏都无 `data-unfocused`、活动 tab 关闭按钮不透明;高对比下两窗活动 tab 都 solid |
| `editor-groups-milkdown-sync.spec.tsx` | 真实 Crepe:另一组的编辑增量套进本组 Milkdown —— 不重挂载、光标映射、撤销只撤本组输入、不回抛;预览同样增量套用;重载只进活动组撤销栈、另一组历史清空 |
| `editor-groups-reload-undo.spec.tsx` | 重载 / 还原只进一个组的撤销栈(`reloadUndoGroupOf`)、其余组清空历史;两组各 ⌘Z 不重复插入;两组在同一行尾各加一行后 ⌘Z 不拼坏行;撤重载后别组的输入留在原处;后台 tab 被外部修改后切回可撤(只记一处);拆分 / 新进入别的组不带走撤销历史;重载插回删掉的内容后别组删了又撤回不重复插入;重载落点有歧义(`ab` → `abab`、复制一行、`[a][b]` → `[a][c][b]`)时别组删掉一份后撤重载不删原有文字,别组改别处时撤重载与更早历史照常;移动 tab(`moveTab` / 移动编辑器命令 / 后台 tab / 关组移过去)撤销历史与光标随之过去,拆分 / 目标组已有时不带;另存为覆盖别的组里开着(显示 / 后台)的目标文件,那个组 ⌘Z 回到被覆盖前的内容、再撤更早的输入 |
| `editor-groups-undo-fuzz.spec.tsx`、`editor-groups-undo-fuzz-ambiguous-delimiter.spec.tsx`、`editor-groups-undo-fuzz-ambiguous-word.spec.tsx` | 随机操作 fuzz(见上「不变量」;三种 token 写法各一个文件) |
| `editor-document-changes.spec.ts` | 单元:`documentChanges` 套用后恰为新内容(随机 fuzz,含代理对)、落点有歧义取最靠后、只替换改了的区段、同一对内容只算一次、1 万 / 10 万行多种改法限时 |
| `editor-groups-close-dirty.spec.tsx` | 关闭含脏文件的组:无脏放行、单个 / 合并确认框、取消不关、不保存后脏文档随组关闭、保存后放行、别组仍打开的不确认 |
| `editor-groups-commands.spec.ts` | ⌘\ 拆分 / 向下拆分 / ⌘1⌘2⌘3 聚焦、命令注册与默认键、dock ↔ 组同步(含唯一组在 popout 子窗变空 → 关闭其面板) |
| `tests/e2e/popout-last-editor-group-close.spec.ts` | 真实应用:唯一编辑器组弹出到子窗,子窗 ⌘W 关掉最后一个编辑器 / 主窗关闭文件夹 → 子窗关闭;之后主窗打开文件落在主窗「编辑器」组 |
| `editor-groups-order.spec.tsx` | 真实 dockview:空间顺序(左右 / 上下 / 叠放 / 浮动 / popout)、拖动换位后标题 / ⌘N / 重置布局 / 读屏组号跟位置走、重启恢复的 popout 子窗挂上与关闭后重新编号 |
| `tests/e2e/editor-group-order.spec.ts` | 真实应用:dock tab 拖到最左后标题 / ⌘1 跟位置、重启保留;重启恢复的 popout 子窗关掉后编号不重名;多组读屏名称带组号 |
| `tests/e2e/editor-split.spec.ts` | 真实应用:⌘\ 拆分后两组同一文件、一处编辑另一处同步、⌘1/⌘2 切组、Explorer 打开落到活动组、⌘W 关掉组内最后一个文件关闭该组、重启恢复两组 |

- 「全部关闭 / 关闭组」的确认框开着、或逐个保存期间才变脏的文档(开框时是干净的、没列进框:如另一个窗口的组里输入;边界审计第 135 轮):用户没同意丢弃它 → 留下不关。
  - 第 137 轮复审:迟到变脏的文档不再「只留下」,而是按这些再问一次(第二个框取消 → 整个关闭不执行)—— 否则关闭编辑器组时点了「不保存」毫无反应。
  - 第 138 轮复审:再问的框开着时又有别的文档变脏 → 继续问到稳定;这次关闭里已弹过覆盖 / 写保护确认框时不再叠「是否保存」,迟到变脏的只留下。
  - 第 141 轮复审:关闭组 / 跨组全部关闭的确认框因文档在别处存好而自动收起,同样不算「同意丢弃」—— 同批自动保存写盘期间它又变脏的,关闭前再问。
