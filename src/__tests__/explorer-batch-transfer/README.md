# explorer-batch-transfer(重构:Explorer 批量移动/复制的单一实现)

## 行为契约

FolderTree 有三个「把一批路径移动/复制进同一目录」的入口:拖到具体 row(onDropItems)、拖到空白
(root-drop)、粘贴(onPaste,cut=move / copy)。此前三处各自内联同一段循环 + try/catch/finally,
「部分成功刷新」(P2-BB)、「剪贴板 prune」(R7)、「IPC reject 须反馈」(A134/A135/A136)每次都要
逐处传播且每次都漏过一处。收口到 `src/panels/Explorer/batch-transfer.ts` 的 `transferEntriesInto`;
两处外部文件 drop(row / 空白)同理收口到 `dropForeignFilesInto`。行为与收口前一致。

### 规则(transferEntriesInto)

0. 只处理最外层路径:父目录与其子项同批时剔除子项(`outermostPaths`,见 `explorer-transfer-integrity/`)。
1. 目标名:整批只探测一次目标目录(`makeUniqueDestPicker(destDir)`),逐项 `pickDest(basename)`。
   **copy** 与已有项同名 → 自动改名 `a copy.ts`(VSCode 复制 / 粘贴副本同)。
1a. **move 不自动改名**(第一百零六轮 B 组:此前拖动 / 剪切粘贴到有同名项的目录悄悄得到 `a copy.ts`,移动确认框却写「将 a.ts 移到 src」)。
   对齐 VSCode `explorerViewer.doHandleExplorerDropOnMove`(FILE_MOVE_CONFLICT → `getMultipleFilesOverwriteConfirm` → 替换 = `overwrite: true` 重做 / 取消):
   - 与目标目录已有项同名(picker 判定,`sameNameKey` 大小写 + NFC 折叠)→ 整批定名后、任何写盘前 `confirmOverwrite(names, false)` **一次**列出全部冲突名
     (与外部文件拖入同一个三语确认框,不提供「跳过」);在「会顶掉未保存编辑器」确认(`explorer-move-over-unsaved/`)之前。
   - `replace` → 逐项:被替换的目标先 `fs.trash`(进废纸篓,可找回;VSCode 覆盖移动是永久删除),再按**原名** `fs.move`;
     进废纸篓失败(该卷无废纸篓等)→ `onItemFailed` 并中止其余项,**不改为永久删除**;目标已不存在(`FS_NOT_FOUND`)照常移动。
   - `cancel` → 整批不动(不进废纸篓、不移动、不刷新、不问未保存)。
   - 同批前面已有同名源要移入 → 后者仍取不重名名字(不顶掉同批刚移入的,不为它提问);命名同复制(`explorer-drag-copy` 规则 2a,
     文件夹不拆扩展名:两个 `pkg.v1/` → `pkg.v1`、`pkg.v1 copy`;只对这类要改名的项判断是不是文件夹)。
   - 同名的目标正是本项或**同批任一源**的上级(`/r/A/A` 移到 `/r`;`/r/0lib/A` 与 `/r/A/f.ts` 同移到 `/r`)→ 不提供替换(那个源会随它
     进废纸篓,随后移错 / 找不到;VSCode 同样拒绝「文件会替换包含它的文件夹」),按原名交给 `fs.move`,由其报已存在。
   - 判同名(`sameNameKey`)按运行平台:macOS / Windows 大小写不敏感;Linux 大小写敏感(同 `isCaseSensitiveFsRuntime`,VSCode 只认
     Linux 敏感)—— Linux 上 `A.ts` 移进有 `a.ts` 的目录是两个不同文件,不问替换。
   - 撤销(`file-undo.ts` `runMoves`)只把移入项移回原处,被替换的原项留在废纸篓(VSCode `RenameOperation` 撤销同样只做反向移动,被覆盖内容不恢复)。
   - 刻意差异:VSCode 剪切粘贴遇同名(默认 `incrementalNaming: simple`,`allowOverwrite` 不带 `overwrite`)直接报「已存在」错误;这里与拖动一致问是否替换。
     VSCode 新版对同名文件夹另有「合并」选项,未移植(只修缺陷)。
2. 逐项顺序执行;某项 `ok:false` → `onItemFailed(src, code, message)` 后**中止其余项**。
3. move 成功一项 → `onMoved(src, dest)`(调用方做「路径已移走」清理:editor tab / 展开集合 / 剪贴板,
   见 `explorer-expanded-state/path-gone-cleanup.spec.ts`)。部分成功也只对已移走项调,未移项留给调用方重试。
4. 无论中途失败 / 抛异常,结束时:有成功项 → 刷新目标目录 + (move)已成功项的源父目录(≠目标目录);
   copy 不动源,不调 `onMoved`。
   某项 `ok:false` 也刷新目标目录(move 另刷新该项源父目录):失败可能已部分落盘(跨盘 move 已复制
   但源未删净 / 递归 cp 中途失败);失败项不调 `onMoved`。
5. 目标名探测或 fs 调用 reject → `onException(err)`,不产生 unhandled rejection;规则 4 仍执行。
6. 目标与源的相对位置(漏斗内判定,不靠调用方传参;拖动与粘贴同一行为,`canDrop` 与漏斗共用
   `path-utils.isDestInsideSource`):
   (对齐 VSCode explorer 粘贴)
   - 目标就是源本身 → 实际目标改为源的父目录:copy 由 picker 生成 `A copy`;move 于是落回原父目录 → no-op。
   - move 且源已在(实际)目标目录(`dirname(src)` 与目标平台感知相等)→ 跳过(拖到原父目录 / 剪切后
     粘贴回原目录 / 剪切 A 后粘贴到 A 都是 no-op,不改名成 ` copy`、不提示、不刷新)。
   - 目标严格在源的子树内(move 或 copy)→ 整批不触发 fs,`onItemFailed(src, 'FS_MOVE_INTO_SELF', …)`
     (三语「不能把文件夹移动或粘贴到它自己的子文件夹中」;此前 rename EINVAL / fs.cp ERR_FS_CP_EINVAL →「文件 I/O 错误」)。

### 规则(dropForeignFilesInto)

7. 无文件且无被跳过目录 → 不做任何事;否则写入后刷新目标目录,被跳过目录 / 批量失败各提示一次;
   任何抛出 → `notify.error`(不产生 unhandled rejection)。
   批量失败提示正文 = `errors.folder.batch_failed` + 每项一行 `  名字: 本地化原因`(按行显示,见 unified-toast-notification T12b);
   错误码不进正文(T12),各项错误码去重后以「, 」相连经 `{ code }` 进 title / `data-code`(`drop-overwrite-confirm.spec.ts`)。
7a. 同名(误操作防护,对齐 VSCode ExternalFileImport;`drop-overwrite-confirm.spec.ts`):写入前 `listDir` 目标目录一次,
   按 `sameNameKey`(大小写 + NFC 折叠,与唯一名 picker 同口径)判重:
   - 与已有文件 / 符号链接同名 → `confirmOverwrite(names, canSkip)` 一次列出全部冲突名(同键只列一次);
     `replace` 全写、`skip` 只写不冲突项、`cancel` 一个都不写。`canSkip` = 还有不冲突的项。
   - 与已有文件夹同名 → 不提供替换(文件替换不了文件夹),该项直接归失败 `FS_EEXIST`,其余照写。
   - 目标目录读不到 → 无法判断是否覆盖,整批不写并提示(fail-closed);提示带目标文件夹名「无法读取「名称」：原因」。
   - 对话框接线见 `explorer-confirm-drag-and-drop/`。
7b. 自动打开(第 163 轮;VSCode `fileImportExport.ts` ExternalFileImport:`explorer.autoOpenDroppedFile` 默认开,
   `resourcesFiltered.length === 1` 且不是文件夹 → `openEditor({ pinned: true })`,不 preserveFocus;`drop-overwrite-confirm.spec.ts`):
   按同名选择过滤后只导入一项、是文件且写入成功(含「替换」)→ 常驻打开并聚焦编辑器;多项 / 含文件夹 / 取消 / 写入失败 → 不打开。
   FolderTree 两个外部 drop 入口传 `openDroppedFiles([path])`。刻意差异:无 `explorer.autoOpenDroppedFile` 设置项(恒按默认开)。

### 接线守卫

8. FolderTree 的三个移动入口都经组件内唯一包装 `runBatchTransfer` 调 `transferEntriesInto`,两个外部 drop 入口都调 `dropForeignFilesInto`,
   组件内不再内联 `coApi.fs.move` / `coApi.fs.copy` / `performDrop`。

### 进度、并发与失败文案(`transfer-progress.spec.tsx`)

9. 进行中的文件操作(`runBatchTransfer`:粘贴 / 拖放移动与复制;移到废纸篓;永久删除)计数 > 0 且持续满
   `EXPLORER_PROGRESS_DELAY_MS`(500ms,VSCode `ExplorerService.applyBulkEdit` 的 `withProgress({ location: Explorer, delay: 500 })`)
   → 资源管理器顶部(标题栏下、叠在树上不推动内容)出现 design `ProgressBar`(名称「正在执行文件操作…」,三语);全部结束即消失,
   很快完成的不出现。外部文件拖入(`dropForeignFilesInto`,可能停在同名确认框上)不计入。
   - `runBatchTransfer` 只计确认之后的写盘阶段(第 192 轮):`transferEntriesInto` 在「是否替换」与「顶掉未保存编辑器」两道确认都通过、
     开始写盘时调 `onWorkStart`,FolderTree 从这里起计数、批次结束时减回(VSCode `doHandleExplorerDropOnMove` 确认后才 `applyBulkEdit`
     → `withProgress`)。此前计数包住整个批次:确认框打开满 500ms 进度条就在走。取消 / 整批 no-op 不计数;排队等同目录上一批的时间
     不单独计数(上一批自己在计数)。删除的确认在 `runTrash` / `runPermanentDelete` 之外,不受影响。
10. `runBatchTransfer` 按目标目录逐批串行(`runSerialPerKey`,key = 目标目录):每批开始时才按目标目录列表挑名字,上一批还在写时
    再粘贴到同一目录,后一批等它写完、看得到它写出的文件 → `a copy 2.txt`(VSCode 重复粘贴同),不再两批都挑 `a copy.txt`、
    后一批报「已存在」。不同目标目录的批次互不等待(VSCode 文件操作经 BulkEditService 各自执行):慢的大目录复制进行中,
    往别的目录的移动 / 粘贴立即开始。
11. 某项失败的提示只写源的名字(`basenamePreserveTrailing`),不写绝对路径:「无法粘贴「a.txt」：{本地化原因}」/「无法移动…」/
    「无法复制…」(三语;VSCode 文件操作错误同样只给名字)。

### 粘贴后的定位与打开(`paste-select-open.spec.tsx`;e2e `tests/e2e/cut-copy-paste.spec.ts`)

12. 照 VSCode `fileActions.ts` `pasteFileHandler`(复制与剪切同):粘贴有成功项 → 逐级展开第一个结果的父目录,选中它、设为树焦点项并滚动入视野
    (`explorerService.select(firstTarget)`;同新建 / 撤销后的定位机制,DOM 焦点已在树外不拉回);只粘贴了一个文件(源不是文件夹)→
    以常驻方式打开,焦点留在树(`openEditor({ pinned: true, preserveFocus: true })`)。多项 / 文件夹只选中第一个结果、不打开;
    全部失败 / 剪切粘贴回原目录(no-op)/ 替换确认取消 → 不定位。
    - 是不是文件夹按**粘贴结果本身**判断(第 144 轮;VSCode `findClosest(firstTarget).isDirectory`):粘贴完成后读一次结果所在目录;
      找不到该项也不打开。此前按源在本树里已加载的项判断,而剪贴板换文件夹后保留(跨工作区粘贴),新树没有源项 → 文件夹被当文件
      打开,弹「打开失败 pkg:不是文件」。
    - 这次打开是隐式的:打不成文本(`FS_NOT_UTF8` 二进制 / `FS_UNKNOWN_ENCODING` 未知编码 / `FS_FILE_TOO_LARGE` 过大)→ 静默不打开、
      只留选中,不弹「打开失败」,也不弹编码选择器把焦点从树里抢走(第 144 轮;VSCode 此时打开二进制 / 过大占位编辑器,无错误)。
      其它失败(拒绝访问等)照常提示;用户主动打开(单击 / 回车)的提示与编码选择器不变。
    刻意差异:VSCode `explorer.autoReveal` 关闭时只选中不滚动;这里总是滚动入视野(与新建后定位同一机制)。Continuo 没有二进制占位
    编辑器(不是缺陷修复范围),打不成文本时不打开。

### 复制带上未保存修改(`copy-unsaved.spec.ts`、`paste-select-open.spec.tsx`;e2e `tests/e2e/copy-paste-unsaved.spec.ts`)

12a. 第 230 轮:照 VSCode `textFileEditorModelManager.ts` `onWillRunWorkingCopyFileOperation` / `onDidRunWorkingCopyFileOperation`(MOVE 与
    COPY 同一处理):复制(粘贴 / ⌥ 拖复制,含复制整个文件夹)成功一项时,对源本身及其下每个**有未保存修改**的已开 tab 记下内容快照与编码
    (`snapshotUnsavedCopies`,按 `rewriteMovedPath` 算出副本路径);整批写完后、粘贴后自动打开 / 拖放复制打开之前,按副本路径读盘(源
    选定过编码则按它解码,记为选定;源有待写编码则副本同样记下)建立 tab 并把内容换成快照 → 副本 tab 脏、含未保存内容(`restoreUnsavedCopies`)。
    源 tab 不动(仍脏)。此前复制只 `fs.copy`,副本只有磁盘旧内容(移动早已带走未保存内容,只有复制不一致)。
    - 建立的 tab 后台加入活动组(`activate: false`,不抢活动 tab / 焦点);单文件粘贴随后的自动打开 / 拖放复制的打开切到这个已有 tab。
    - 刻意差异:VSCode 复制文件夹时子文件只建后台模型、不打开编辑器;Continuo 没有无编辑器的文本模型,为不丢修改,这些副本以后台 tab
      出现在活动组(不激活)。副本路径上已有**脏** tab(副本名不重名,只可能是已删除未保存的 tab)→ 保留它、不覆盖;已有干净 tab → 按磁盘重载后换成快照。
      读不了副本(过大 / 二进制等)→ 跳过,副本保持磁盘内容。
    - 取快照前先回写源本身及其下 tab 编辑器里尚未上抛的输入(`flushEditorWriteBacks`,与移动 `renamePath` →
      `changeTabsWithWriteBack` 同一回写):Markdown 编辑模式输入后立即复制(Milkdown 上抛防抖 ≥200ms 未到、tab 尚未变脏)
      副本也含刚输入的内容且为脏(第 231 轮;e2e `copy-paste-unsaved.spec.ts`)。
    - 撤销复制(移到废纸篓)与撤销新建同一流程:副本有未保存修改时先确认(`countUnsavedUnder`)。

### 换文件夹后的剪切(`cut-root-switch.spec.ts`;e2e `tests/e2e/cut-root-switch-copy.spec.ts`)

12b. 第 293 轮 B 组:换文件夹(同窗切换 / 关闭文件夹,`workspace.store` `setRoot` 判定为切换时;同一文件夹重设不动)把资源管理器的
    剪切降级为复制:资源列表保留、`kind` 改为 `copy`,剪切样式随之消失;复制不变。VSCode 切换文件夹重载窗口,`explorerService` 的
    `cutItems` 与 `fileActions.ts` 的 `pasteShouldMove` 丢失,系统剪贴板里的资源列表仍在 → 在新文件夹粘贴为复制、原文件保留。
    此前剪切状态跨文件夹保留:A 里剪切、切到 B 粘贴会把文件从 A 移走;A → B → A 未粘贴时剪切样式仍在。

### 替换同名文件夹后的树刷新(`batch-transfer.spec.ts`、`paste-select-open.spec.tsx`;e2e `tests/e2e/explorer-move-conflict.spec.ts`)

13. 替换(规则 1a)后目标目录的列表不变(仍是 `lib`),只刷新目标目录看不出同一路径已换成另一个目录。被替换的目标进了废纸篓
    (或 `FS_NOT_FOUND`)后、**移入之前**交给 `refreshReplaced(path)`(第 145 轮改;移动随后失败也已交出)。FolderTree 照 VSCode
    `explorerService` MOVE(被替换的节点换成移入的节点,未解析)作废该路径的项:该路径及其下移出展开集合、读取失败记录清掉、同路径
    在途的旧刷新作废;已缓存的子项在下一次提交后(树已拿到新的展开集合)删掉并重建,只有仍展开的目录由 loader 重读。移入成功后
    `onMoved` 把移入项自己的展开状态带过来(规则 14):移入原本折叠的文件夹 → 替换后折叠;原本展开 → 仍展开并读移入的内容。
    - 第 145 轮(4d7d44e1 引入):此前作废后按旧展开集合立即重建 → 用文件替换已展开的同名文件夹时对已变成文件的路径 listDir,
      读屏 assertive 区播报假的「无法读取 x:不是目录」、`dirErrors` 留旧记录;移动失败、目标已不存在时同样误读。现不读。
    - 第 144 轮:此前只靠 watcher(见 explorer-watch「外部替换已加载的目录」)。VSCode 资源管理器同样按自身操作(`onDidRunOperation`)
      更新模型,不只等文件监视。

### 同一路径换成另一项(`paste-select-open.spec.tsx`;e2e `tests/e2e/explorer-same-path-replaced.spec.ts`)

14. 移动 / 改名 / 撤销重做移动成功后(都经 FolderTree `onPathMoved`;树内拖放移动同走 `transferEntriesInto`;外部 / 跨窗口拖入走 `dropForeignFilesInto`,只写文件、不替换文件夹):目标路径上曾有的项
    (先被移走 / 改名 / 替换掉的)的展开状态、已缓存子项与读取失败记录作废,旧路径下的缓存也作废,再把源的展开状态改写到目标
    (`renameInExpanded`)。只改大小写的改名(`pathEquals`)是同一项,不折叠。第 145 轮:此前只刷新父目录,父目录列表不变时同一路径
    换成另一个文件夹(展开 A、C,A 改名 B、C 改名 A)约 1/12 仍显示原 A 的子项,只能等 watcher;VSCode 节点随 MOVE 移动,结果确定。
- move 的目标文件夹就是源所在目录(指向它的符号链接，如 `current -> releases/v2`;按目录 dev + ino 判断，跟随链接):同名项即源自身，
  该项跳过，不问替换。此前当成冲突，替换时先把源自身移进废纸篓，随后移动报不存在。

- 粘贴(⌘V)时焦点在文件上、目标目录取自它所在的目录:该目录正是被复制 / 剪切的文件夹 → 「不能粘贴到自身内部」(`FS_MOVE_INTO_SELF`),不改投父目录生成 `A copy`(VSCode pasteFileHandler:焦点项在被粘贴项内部且不等于它 → fileIsAncestor;只有焦点正好是被粘贴的文件夹才改投)。第 100 轮。

- 「替换」确认框开着时源被外部删除(边界审计第 133 轮):动目标之前先确认源还在,不在 → 该项失败、中止其余项,**不动目标**(此前目标白白进废纸篓,随后移动报不存在)。

- 「替换」前对源的探测(第 134 轮):不跟随符号链接(悬空链接照常替换);探测失败(不只是「不存在」)都不动目标。目标已进废纸篓而随后移入失败(权限、跨盘中途失败等)时,失败提示追加「原有的「name」已移到废纸篓,可从那里找回」。
- `cut-paste-noop-clears-cut.spec.tsx`(边界审计第 236 轮):剪切后粘贴回原目录(不动,含混合批里的这一项)→ 同样剪出剪贴板
  (transferEntriesInto onStayed),不留着灰显、之后再粘贴到别处时被移走;拖放不碰剪贴板。
- `move-replace-case-variant-ancestor.spec.ts`(边界审计第 257 轮):大小写不敏感卷上,同名项与源 / 同批源的上级只差大小写(`/r/Button/button → /r`)
  → 同样不提供替换(上级判定与同名判定同一口径),不把装着源的文件夹送进废纸篓。
- `move-replace-normalization-twin-linux.spec.ts`(边界审计第 258 轮):Linux 上只差 Unicode 规范化的两个文件夹是不同项 → 上级判定按原串
  (只在 macOS 折叠大小写 / 规范化),同名项不是源的上级时仍提供替换(VSCode extUri)。
- `cut-paste-source-gone-no-replace-prompt.spec.ts`(边界审计第 258 轮):要替换同名项的源已不在(外部删除 / 改名、连按两次粘贴)→ 先报
  找不到,不弹替换确认框(VSCode 先 stat 源再问覆盖)。
- `cut-paste-other-source-gone-no-replace-prompt.spec.ts`(边界审计第 259 轮):要问替换时同批另一个(不需替换的)源已不在 → 同样先报找不到
  并中止,不弹替换确认框(VSCode 先 stat 全部源)。
- `cut-paste-source-gone-no-unsaved-prompt.spec.ts`(边界审计第 260 轮):移动前同批某个源已不在 → 先报找不到并中止,也不弹「会顶掉未保存的编辑器」
  确认框(VSCode 先 stat 全部源,之后才做任何确认)。

- 复制粘贴同样先探测全部源:剪贴板里某项在粘贴前已被删除时整批报找不到、什么都不粘贴(此前只对移动探测,复制先把前面的项复制完再报错,留下半截粘贴;VSCode pasteFileHandler 剪切与复制同一路径)。(边界审计第 381 轮,`copy-paste-source-gone-copies-nothing`)
