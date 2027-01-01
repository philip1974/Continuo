# editor-save-as(另存为 + 新建无标题文件 + 保存失败提示带「另存为… / 重试」)

## 背景

保存失败(父目录被移走、文件换成目录、磁盘满、无权限)此前只弹「保存失败 …」,没有出路;命令面板 / 菜单没有「另存为」
「新建无标题文件」。对照 VSCode `workbench.action.files.saveAs`(⇧⌘S)、`newUntitledFile`(⌘N)、`textFileSaveErrorHandler`。

## 行为

### 另存为(⇧⌘S / Ctrl+Shift+S,菜单 文件 → 另存为…,命令面板 File: Save As…)

- 主进程 `fs:show-save-dialog`(`electron/main/ipc/fs/save-dialog.ts`)弹原生保存对话框,**只返回路径**:zod strict 校验
  `{ defaultPath }`;只接受主窗主 webContents 的调用(可信 frame + sender 即该窗口主 webContents),否则 `NO_WINDOW`;
  对话框挂在获焦的、属于该主窗的窗口(popout 子窗)上,否则挂主窗;覆盖已有文件由系统对话框确认(Linux 传
  `showOverwriteConfirmation`);选定的路径须为绝对路径且不超长,否则当作取消;选定的 Markdown 路径登记为本窗口打开过的文档
  (同目录图片可显示,同 `fs:read-file`)。
- 写盘仍走 `fs:write-file`(原地写 / 符号链接写穿 / 插件打开路径守卫与普通保存相同;不另开写入通道,不能借另存为绕过任何
  路径边界)。另存为不做磁盘比对(覆盖已在对话框确认)。
- 编码沿用 tab 当前的(BDD: `editor-text-encoding`):UTF-16 LE / BE / UTF-8 with BOM 带 BOM、GBK 等按该编码写;行尾就在内容里
  原样写 —— 另存后的新文件与原文件字节一致(未编辑时);新路径的 tab 保留编码与「用户选定」标记。编码表示不了内容 →
  `FS_UNENCODABLE`,不写、tab 不变,提示写出所尝试的编码;选的是原路径(= 普通保存)且用的是「通过编码保存」待写的编码 → 同 ⌘S 丢弃
  待写编码(第一百三十四轮)。
- 默认位置:已有文件 = 它自己的路径;无标题文件 = 最近活动(有路径的)文件所在目录 → 工作区根 → 主目录下按首行推断的名字
  (VSCode `textFileService.suggestSavePath` → `fileDialogService.defaultFilePath()`;与「打开文件…」共用 `src/lib/dialog-default-path.ts`;
  第 215 轮,此前只看工作区根。规范 `save-as-default-dir.spec.ts`)。
- 成功:原 tab **换到新路径**(不留两个;同位置,组内最近使用顺序、视图状态 / 撤销历史随迁)。多编辑器组时**只换发起另存为的组**:
  原文件还在别的组打开 → 那些组照旧显示原文件,内容还原成磁盘版本、干净(另存的内容已在新文件里,不丢);无标题文件各组都换
  (第 262 轮核实 VSCode `editorService.ts` `save`:`targetGroups` 对无标题文件是所有组、否则 `[groupId]`;`textFileService.ts`
  `doSaveAs` 成功后 `revert(source)`;此前各组都换到新路径)。还原读盘失败(原文件已不在等)→ 原 tab 保持原样(仍脏);刻意差异:
  VSCode 原文件不存在时把它标成干净、内容不变,这里留脏以免关闭时不提示。发起组(无标题文件:含它的各组)里已开着的目标路径
  tab 并入(内容被这次写入取代;别的组里已开着的目标文件 tab 留下,位置 / 活动 / 组内最近使用不变,显示另存的内容、干净 —— 第 265 轮,
  此前只换发起组时它被关掉;同一文档共享,即 VSCode 目标模型 `updateModel` 后各组的目标编辑器都显示新内容;覆盖在那个组自成一步撤销:
  ⌘Z 回到被覆盖前的内容(变脏),再 ⌘Z 撤更早的编辑,目标在后台 tab 时切回后同样 —— 第 266 轮,此前目标原有的撤销历史被映射到新内容上,
  ⌘Z 得到从未存在过的内容 / 后台时无操作;VSCode `modelService.updateModel` 前后 `pushStackElement`、整篇替换进目标模型的撤销栈;
  CodeMirror 视图按磁盘重载口径处理,见 editor-groups「磁盘重载 / 还原只进一个组的撤销栈」;它有未保存修改也一样,不另行提示 —— 第 166 轮核实 VSCode
  `textfile/browser/textFileService.ts` `doSaveAsTextFile`:已解析的目标模型直接 `modelService.updateModel` 换成源内容再保存,只有
  「无标题文件关联的路径恰好就是目标」才 `confirmOverwrite`;覆盖已由系统保存对话框确认);tab 变干净(写盘期间继续输入仍脏);保存即常驻(预览 tab 转常驻;覆盖本组开着的预览 tab 时结果同样常驻，图片另存为也是，VSCode replaceEditors pinned);导航历史(后退 / 前进)
  里指向原文件的条目不改(各组都不改;发起组换到新文件 = 换编辑器,新记一条,后退回到原文件;图片 tab 同 —— 第 263 轮,此前各组
  指向原文件的条目都改指新路径,别的组后退开出新文件;核实 VSCode `historyService.ts` `EditorNavigationStack`:文件条目是资源输入,
  只在 `FileOperation.MOVE` / 删除时改写 / 剔除);无标题文件的条目改指新路径(刻意差异:VSCode 无标题输入释放即剔除其条目,这里
  保留在这个编辑器停留过的位置);git 装饰 / 标题 / 语言模式按新路径。原文件不动,不发「已移动 / 已删除」路径通知(搜索结果、最近打开不改写)。
  选同一路径 = 普通保存。Markdown 内容原样写入,编辑 / 源码 / 预览模式是窗口级设置,另存后不变。
- 目标与原文件只差大小写、且磁盘上是同一个文件(dev + ino 相同;大小写不敏感的卷,macOS / Windows 默认)→ 写原文件,写好后
  改文件名到目标(VSCode `textFileService.saveAs` 同一身份改名到目标),tab 在所有组换到新名;只有目录段不同 → 原地保存、不换名;
  改名失败 → 内容已存进原文件、tab 不换名;写盘失败 → 不改名。图片 tab 同样只改名、不复制。此前原地写不改名,磁盘仍是 `foo.txt`、
  tab 却叫 `Foo.txt`。大小写敏感的卷(Linux、大小写敏感的 APFS)上是两个文件(inode 不同 / 目标不存在),照常另存为。按 inode
  判、不按平台猜;目标拼写原样在磁盘上(大小写敏感的卷上互为硬链接的 `foo.txt` / `Foo.txt`)是两个资源、照常另存为
  (与打开文件合并已开标签同一判定 `same-file-on-disk.ts`)。
- 取消:什么都不改。写盘失败:tab 不变,「保存失败 <名字>:<原因>」附「另存为…」。
- 同一 tab 的另存为单飞:对话框开着时再按 ⇧⌘S 不叠第二个。
- **图片 tab**(位图只读视图,tab 内容只是 stat 指纹,见 `editor-image-preview`;第 165 轮,此前把指纹当文件内容写出,已有图片被覆盖成
  33 字节文本):照 VSCode `saveMediaFileAs`(`mediaPreview/browser/mediaPreviewSaveAs.ts`)按字节复制原文件 —— `fs:copy` 带
  `overwrite`(主进程 `copyFile`,覆盖已由保存对话框确认;目标是符号链接写穿到链接目标,同编辑器保存;目标经链接 / 大小写就是原文件
  → 不动;覆盖写入的目标同样经插件打开路径守卫)。选的是原路径 → 什么都不做。成功后 tab 换到目标路径,并按目标路径重新读盘
  (VSCode 打开目标):位图 → 新文件的指纹;扩展名不是位图 → 按文本读,读不成(二进制)→ 视图显示「二进制或非 UTF-8 编码,无法在
  文本编辑器中打开」(`contentKind`,见 `editor-image-preview`;第 166 轮,此前显示「拒绝访问」)。目标只读(目录可写)→ 先删目标
  再复制,成功(VSCode `fileService.doMoveCopy` 覆盖即先 `del(target)`;第 166 轮,此前「拒绝访问」)。刻意差异:VSCode 一律先删
  目标(目标是链接则链接被替换);这里先原地复制、写穿链接,只在普通文件原地写不进时才删 —— 链接目标只读照常报错,链接不删。
  删目标前确认原文件可读:原文件读不了 → 报拒绝访问,目标不删、内容不变(第 167 轮,此前拒绝访问出在读原文件时也删了可写的
  目标,再复制仍失败,目标丢失)。原文件读得了、复制以拒绝访问失败、目标是普通文件就删后再复制,不再另判目标可写(第 168 轮:Windows
  上 `access(W_OK)` 只看只读属性,隐藏属性 / ACL 拒写的目标被判可写,此前报拒绝访问)。
  目标已在另一个 tab 打开且**有未保存修改** → 那个 tab 不关、修改保留(仍脏),由它替换图片 tab 的位置(各组同位置、活动跟随),
  之后保存按「磁盘已变」确认(VSCode 复制只改磁盘,目标的脏文本模型不被替换;第 166 轮,此前该 tab 被直接关掉、修改丢失)。磁盘
  此时是二进制,保存前比对解不了码也按「磁盘已变」确认,选覆盖写入文本(第 167 轮,此前报读错误、不弹确认、存不了;见
  `49-polish-bugfixes` P2-BL)。目标 tab 在其它组的固定、「按源文本显示」与组内最近使用记录保留,只改图片 tab 所在组
  (VSCode `replaceEditors` 只替换源编辑器所在组;第 167 轮,此前当作被顶掉在所有组删掉)。图片 tab 所在组里目标占图片 tab 的位置
  并继承它的固定状态,目标原位置固定、新位置不固定即解除固定 —— 固定区仍是 tab 列表的前缀(VSCode 在原 index 打开替换者:
  `makeSticky = isSticky(index)`,已打开的编辑器移出固定区即解除;第 168 轮,此前只删图片 tab 的固定记录,`[q.png 固定, s.ts 固定,
  d.txt]` 变成 `[d.txt, s.ts]` 只有 s.ts 固定,`[d.txt 固定, s.ts, q.png]` 变成 `[s.ts, d.txt]` 仍是 d.txt 固定)。
  干净的已开目标同文本另存为:关闭,图片 tab 换到目标并重新读盘。资源管理器复制不带 `overwrite`,已存在仍报
  FS_EEXIST(`save-as-image-copy.spec.ts`)。保存 / 全部保存 / 关闭时保存 / 自动保存对图片 tab 都是 no-op(`saveFile` 按
  `holdsImageFingerprint` 排除,图片 tab 永不脏);热退出不保留未保存内容(功能缺口,已登记)。

### 新建无标题文本文件(⌘N / Ctrl+N,菜单 文件 → 新建文本文件,命令面板 File: New Untitled Text File)

- 在触发窗口的编辑器组打开 `Untitled-N`(编号取未被占用的最小正整数;tab 名三语:Untitled-N / 无标题-N / 제목 없음-N),
  常驻、语言模式纯文本,内容为空时不脏。标识 `untitled:Untitled-N` 不是磁盘路径(`electron/shared/untitled.ts`)。
- ⌘S / 全部保存 → 另存为(全部保存先存有路径的文件,再为每个有内容的无标题文件依次先切到该 tab、再弹对话框,取消 / 失败即
  中止其余无标题文件 —— 同 VSCode `editorService.save`,见 `workbench-missing-commands` §2;第 327 轮 B 组,此前取消后仍逐个弹框、
  不切 tab;有路径文件弹了覆盖确认框 → 等该框结束再处理无标题文件,第 328 轮 A1,`save-failure-actions.spec.tsx`);
- 还原文件 → 清空内容、不再脏,tab 保留,不读盘(VSCode `UntitledTextEditorModel.revert`;见 `editor-revert-file`;第 327 轮 B 组,
  此前按标识读盘报「"untitled:Untitled-1" 还原失败」);关闭有内容的无标题 tab → 「保存 /
  不保存 / 取消」,保存 = 另存为,保存成功才关闭。
- 自动保存跳过(VSCode `editorAutoSave`:never auto save untitled);不进会话快照与最近关闭(不做热退出 —— 与 VSCode 不同,
  关闭 / 关窗时有内容按脏文件确认);不参与外部文件同步;复制路径 / 在 Finder 中显示不可用;后退到已关闭的无标题文件的条目不报错。
- 关窗 / 退出确认框里显示「Untitled-N」(按界面语言)。确认框选「保存」时:关窗握手有 10s 超时,不在其中弹保存对话框 →
  无标题文件计入保存失败、中止关窗,提示追加「其中 N 个文件从未保存过,请在编辑器中按 <保存键> 命名保存,或选择『不保存』」
  (VSCode 退出时逐个弹保存对话框;此处差异)。

### 焦点

- ⌘N 新建后新编辑器立即获焦(VSCode 同),可直接打字:从编辑器 / 终端 / 资源管理器 / 命令面板 / 菜单触发都一样,子窗里落在子窗的
  编辑器组并在子窗获焦。聚焦在下一帧兑现,晚于命令面板关闭时把焦点还给打开前元素的那一步(不被抢回)。
- 另存为成功(⇧⌘S、无标题文件 ⌘S、保存失败通知里的「另存为…」)→ 换到新路径的编辑器获焦(换 id 后视图重挂载,光标 / 选区 / 滚动
  随视图状态迁移;获焦后画出光标处单词高亮也不把光标挪到开头,第 328 轮,见 `editor-occurrences-highlight`);取消 → 焦点回原编辑器。只聚焦本组仍在显示的那个 tab(全部保存另存后台 tab 不抢焦点);对话框期间焦点已被移到
  面板外 → 不抢。关闭 tab 时选「保存」触发的另存为不聚焦(tab 随后关闭,由关闭流程交接焦点)。

### 无标题文件的显示名

- 编辑区 / 预览的可访问名称、tab、标题栏、状态栏、确认框、保存失败 / 编码相关通知、编码选择器都显示「Untitled-N」(按界面语言),
  不显示内部标识 `untitled:Untitled-N`。
- 更改文件编码:无标题文件没有磁盘内容可重新读 → 跳过「通过编码重新打开 / 通过编码保存」这一步,直接选编码(VSCode 同);
  选定只改 tab 的编码(不写盘、不弹另存为),之后另存为按该编码写。

### 保存失败提示的按钮

- 通知(`notify`)新增 `actions`(最多 3 个):按钮在正文下方(design `Button`),点击先关闭通知再执行;带按钮的 error 不自动
  消失(VSCode `NotificationViewItem.sticky`:带操作的错误通知常驻;warning / info 带按钮仍按时消失,见 unified-toast-notification
  T21e);同内容合并时按钮换成最新一次的。
- 显式保存 / 全部保存 / 关闭时保存 / 覆盖确认后的重试遇写入类错误(`FS_NOT_FOUND` / `FS_NOT_FILE` / `FS_NOT_DIRECTORY` /
  `FS_DENIED` / `FS_READONLY_FS` / `FS_NO_SPACE` / `FS_IO`)→ 「保存失败 <名字>:<原因>」附「另存为…」「重试」(VSCode 一般写入错误
  给 Retry / Save As… / Revert;此处不给 Revert —— 已有 workbench.action.files.revert)。重试 = 同一 tab 再保存一次(带上已确认的
  「仍然覆盖」),结果处理同显式保存。外部修改 / 写保护仍走各自的确认框。

### 快捷键与菜单

- ⌘N 此前未绑定(⇧⌘N = 新建窗口,与 VSCode 默认一致),直接采用 VSCode 默认。终端获焦时 ⇧⌘S / ⌘N 带 Meta 才让出(Win/Linux
  Ctrl+N 是 readline 下一条历史,照常进 shell)。编辑器面板内(含 popout 子窗)就地处理 ⇧⌘S。
- 文件菜单:新建文本文件 / 新建窗口 / … / 保存 / 另存为… / 全部保存(键位随生效绑定显示)。

## 规范

- `save-as.spec.ts`:另存为流程(换路径、取消、失败、目标已开、多组只换发起组 / 原文件还原 / 别的组里已开的目标 tab 留下 / 无标题各组都换、导航历史、无标题建议名 /
  默认位置、Markdown)。
- `untitled.spec.ts`:新建 / 编号 / 三语 tab 名 / ⌘S 走另存为 / 自动保存与持久化 / 最近关闭跳过 / 关窗名字与提示。
- `save-dialog-ipc.spec.ts`:主进程 `fs:show-save-dialog` 的校验、发送方限制、默认位置、结果过滤。
- `save-as-default-dir.spec.ts`:无标题文件另存为 / 打开文件… / 打开文件夹… 的默认目录(最近活动文件、工作区根、主目录)。
- `save-failure-actions.spec.tsx`:通知按钮;EditorPanel 保存失败附「另存为… / 重试」;无标题 ⌘S / 关闭保存走另存为。
- `save-as-commands.spec.ts`:命令 / 默认键 / 菜单项 / 终端让键。
- `untitled-focus-and-name.spec.tsx`:⌘N / 另存为后的焦点(成功 / 取消 / 通知按钮 / 关闭时保存 / 不抢);无标题文件的可访问名称与更改编码。

## 多组下另存为 × 自动保存(`saveas-other-group-autosave-flush.spec.tsx`,边界审计第 180 轮)

- 原文件还开在别的组、发起组另存为到新路径:从换路径到原文件还原结束,暂停原文件的自动保存(`holdAutoSave`);scheduler 执行保存时再判一次暂停。
  此前发起组旧 scheduler 的「切走 flush」会对原文件再发起一次保存,与还原的读盘竞态 —— 未保存内容被写进原文件(回执乱序),
  或对已还原的干净 tab 多写一次盘。afterDelay / onFocusChange 两种模式、两种回执顺序下原文件都不被写盘、还原为磁盘内容。
- `save-as-same-path-after-inflight-save.spec.ts`(边界审计第 237 轮):另存为选原路径 = 普通保存,写盘进同一 tab 的保存串行链(save-chain.ts,
  VSCode saveAs 源与目标相同走 save 的 saveSequentializer)→ 此前在途的 ⌘S / 自动保存先落盘,另存为的内容最后落盘;别的组的还原在链外等。
- `save-as-case-rename-then-save.spec.ts`(边界审计第 238 轮):另存为只改文件名大小写在保存串行链里换了 tab id → 链里排在它后面、按旧 id
  发起的 ⌘S 轮到时按新 id 保存(不报找不到标签页),新 id 的保存排进旧 id 未排空的链(save-chain recordChainRename)。
- `save-as-case-rename-then-save-as-same-path.spec.ts` / `save-as-case-rename-back-then-save.spec.ts`(边界审计第 239 轮):另存为原路径同样按
  saveChainKeyOf 排进旧 id 未排空的链;改名映射按改名实际所在的链排空才作废(改回原大小写时不提前作废,排队的 ⌘S 不报找不到标签页)。
- `save-as-case-rename-twice-then-save.spec.ts`(边界审计第 240 轮):连续两次只改大小写 → 映射记下改名所在的链,saveChainKeyOf 按它判断,
  新 id 的保存与关 tab 前的 pendingSavesOf 仍排进 / 等到最早那条链。
- `save-as-elsewhere-with-queued-save.spec.ts` / `save-as-onto-open-file-write-inflight.spec.ts`(边界审计第 241 轮):另存为到别的路径前排队的 ⌘S
  轮到时 tab 已换走 → 无事可做、返回成功(不报找不到标签页);另存为的目标是另一个已打开的文件 → 写盘排进它的保存串行链
  (VSCode doSaveAsTextFile 走 targetModel.save()),它在途的保存先落盘。
- `save-as-onto-open-file-source-closed-while-queued.spec.ts`(边界审计第 242 轮):另存为排在已打开目标的链里等它在途的保存期间源 tab 被关 /
  改名 → 仍按发起时的内容写目标(VSCode 先把源内容交给目标 model 再 save),不报找不到标签页、不丢另存为的内容。
- `save-as-onto-open-file-source-closed-updates-target-tab.spec.ts`(边界审计第 243 轮):另存为写目标时源 tab 已不在、目标 tab 开着 → 目标 tab
  换成写入的内容并同步基线(VSCode 把源内容交给目标 model 再保存),不显示旧内容却是干净的。
  同轮重构:保存串行链改按「文档」分(save-chain.ts runInSaveChain / moveSaveChain / pendingSaveChainOf,对应 VSCode 每个工作副本
  一个 saveSequentializer,换名不断链),取代第 238–240 轮按 tab id 分链再补改名映射的做法。
- `save-as-onto-open-file-renamed-in-chain.spec.ts`(边界审计第 244 轮):另存为覆盖一个已打开的文件、排队期间它在链里只改了文件名大小写 →
  轮到时写它此刻的路径、换它此刻的 tab,同一文件不开出两个 tab。
- `save-as-onto-open-file-different-case-spelling.spec.ts`(边界审计第 245 轮):另存为时输入的名字与一个已打开的文件只差大小写、磁盘上是同一文件
  (按 dev + ino 认)→ 当作目标已打开:排在它在途的保存之后写,同一文件只留一个 tab。
- `save-as-image-onto-open-file-different-case-spelling.spec.ts`(边界审计第 246 轮):图片 tab 另存为到与已打开文件只差大小写的名字(同一文件)
  → 同文本 tab:按 dev + ino 认目标已打开,复制到它那里,同一文件不开出两个 tab。
- `save-as-image-onto-open-file-being-case-renamed.spec.ts`(边界审计第 250 轮):图片 tab 另存为同文本走保存串行链 —— 只改大小写的改名排进自己的链
  并随之移链,复制到已打开目标排进目标的链、轮到时用它此刻的路径;目标正在改大小写时同一文件不开出两个 tab。
- `save-image-as-open-target-source-renamed-while-queued.spec.ts`(边界审计第 251 轮):图片另存为到已打开的目标立即复制(VSCode mediaPreview
  直接复制、不排队),复制期间目标在保存链里改了大小写 → 换到它的新名字;源随后被改名不影响。
- `save-as-case-variant-of-deleted-open-file.spec.ts`(边界审计第 251 轮):另存为写出的文件与一个已被外部删除、只差大小写的已打开 tab
  是同一文件(写盘后按 dev + ino 认)→ 关掉被取代的那个 tab,同一文件只留一个(VSCode 按忽略大小写的身份换掉目标 model 的内容)。
- `save-as-case-variant-of-deleted-file-open-in-other-group.spec.ts`(边界审计第 252 轮):被取代的已删除大小写变体 tab 不再关掉,而是换到写出
  的文件、显示写入内容(各组同位置,同 Win32 走目标已打开的结果;VSCode 只在发起组替换编辑器)。
- `save-as-image-onto-case-renamed-target-deleted-mid-copy.spec.ts`(边界审计第 252 轮):图片复制期间跟随到的目标新名字须与写出的仍是
  同一文件(期间被删、复制按原拼写新建)→ 否则用写出的路径,tab 名与磁盘一致。
- `save-as-case-variant-of-deleted-tab-while-typing-in-written.spec.ts`(边界审计第 253 轮):写出的 tab 在核对同一文件期间又被输入 → 仍由它
  (连同未保存的输入)替换被取代的已删除 tab,同一文件只留一个 tab。
- `save-as-case-variant-of-deleted-tab-keeps-saved-tab-pin.spec.ts`(边界审计第 254 轮):被取代的已删除大小写变体 tab 与写出的 tab 同组 → 关掉
  被取代的,写出的留在原位、保持自己的固定(VSCode replaceEditors 按源编辑器的位置与固定状态);只在别的组里的才换到写出的文件。
- `save-as-superseded-deleted-tab-not-in-reopen-history.spec.ts`(边界审计第 255 轮):另存为关掉被取代的已删除大小写变体 tab 不记入最近关闭
  (被替换而非用户关闭),之后 ⇧⌘T 不按旧拼写复活出同一文件的第二个 tab。
- `save-as-onto-unopened-file-opened-and-saved-mid-write.spec.ts`(边界审计第 277 轮):另存为到磁盘上已有、但没打开的文件,写盘途中用户
  打开该文件改一笔再 ⌘S → 那次保存排在另存为之后(写盘按目标路径排进保存链,VSCode 经目标工作副本的 saveSequentializer),
  同一文件不并发写两次。
- `save-as-onto-unopened-file-opened-in-other-case-mid-write.spec.ts`(边界审计第 278 轮):上一条在 Windows 上换一种大小写(对话框键入
  `P.ts`、随后按磁盘拼写打开 `p.ts`)仍并发写 → 保存链按平台文件身份分(Windows 大小写不敏感、macOS NFC),拼写不同的同一文件
  排进同一条链;链里没换过 id 时各任务拿各自发起时的 id。
- `save-as-case-rename-with-other-spelling-tab-open-then-save-other.spec.ts`(边界审计第 279 轮,上一条的回归):同一文件两个拼写的 tab
  共用一条链时,其中一个在链里只改大小写换了 id,另一个拼写 tab 之后的保存仍按它自己的 id 写(换名按 from → to 逐个任务沿链取,
  不按文档整体换)。
- `save-as-both-spellings-case-renamed-in-chain-then-save.spec.ts` / `save-chain-nfd-spelling-after-other-spelling-case-rename.spec.ts`
  (边界审计第 280 轮):链里每个保存任务记它此刻的 tab id,换名只改被换名那个 tab 的任务(两个拼写都在链里各自换名也各拿各的);
  旧名的键只在没有任务还用它时才去掉(macOS 上 NFD 拼写的 tab 在另一个拼写改大小写后仍在同一条链里,关闭时等它在途的保存)。
- `save-as-untitled-closed-mid-write-number-reused.spec.ts`(边界审计第 285 轮):无标题文件另存为写盘期间被关闭、随后 ⌘N 新建复用
  同一编号 → 写盘回来不把新建的无标题 tab 换成目标文件(另存为期间源无标题 tab 关过即算已关,不再按 id 认它;VSCode 按编辑器
  输入对象替换)。
