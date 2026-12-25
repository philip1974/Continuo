# explorer-file-undo(资源管理器文件操作撤销 / 重做)

## 背景

对齐 VSCode:资源管理器里的文件操作(改名 / 移动 / 新建 / 粘贴复制 / 从外部拖入)经 `IUndoRedoService`
的资源管理器来源(`explorerService.UNDO_REDO_SOURCE`)入栈,资源管理器树聚焦时 ⌘Z / ⇧⌘Z
(Win / Linux Ctrl+Z / Ctrl+Y、Ctrl+Shift+Z)撤销 / 重做;撤销「新建」= 删除新建项。
Continuo 用一个轻量撤销栈实现同一语义(`src/panels/Explorer/file-undo.ts`)。删除同 VSCode `bulkFileEdits.ts` 的
`DeleteOperation`:删除前读回每个文件的内容(单个文件上限 5MB,同 VSCode `fileActions.ts` 的 `MAX_UNDO_FILE_SIZE = 5000000`),
⌘Z 在原位置按读回的内容重建;文件夹只记「是文件夹」,撤销重建**空**文件夹(VSCode 同);废纸篓里那份不动(VSCode 同)。
移到废纸篓与永久删除都可撤销(VSCode 跳过废纸篓的删除同样带 `maxSize` 入栈)。
(第四十一轮审计曾把删除做成「屏障」:删除不可撤销且挡住更早的操作;第五十五轮审计 B 组 #3 改为照 VSCode 可撤销。)

## 行为契约

### 入栈

1. 每个工作区根一份栈(renderer 进程即窗口,故为「每窗口 × 每工作区」),上限 `FILE_UNDO_LIMIT = 50`,超出丢最旧。
   切换工作区根(含关闭文件夹)时作废其它根的撤销 / 重做栈(`dropFileUndoOutsideRoot`,在 `workspace.store` `setRoot`
   里与 editor.store `closeTabsOutsideRoot` 同一触发点;同一根重设不作废):VSCode 打开另一文件夹会重载窗口,`UndoRedoService`
   随之清空;否则切到别的文件夹再切回,⌘Z 会撤销上次打开时的文件操作(同 `editor-reopen-closed` 第 7 条切根作废关闭文件的撤销历史)。
   进行中的操作(粘贴 / 拖放 / 删除 / 改名 / 新建等 await 期间)切根后才完成 → 记录时根已不是当前根,不入栈(切回旧根也没有)。
2. 入栈的操作:
   - 改名、移动(拖动移动、剪切粘贴)→ `move`,记录实际成功的 `from → to`(部分成功只记成功项)。
   - 新建文件 / 文件夹、粘贴复制、从 Finder 等外部拖入写成的**新**文件 → `create`。
   - 外部拖入里选了「替换」同名文件 → **不入栈**(被替换的原文件无法恢复,撤销只会删掉新文件、造成误解);
     选「跳过」时写入的都是新文件,照常入栈。
3. 新操作入栈清空重做栈。删除(移到废纸篓 / 永久删除,至少删掉一项)入栈 `delete`,只含实际删掉的项:
   - 删除前(暂停自动保存之后)经 main `fs:read-for-undo` 读回每一项(lstat,不跟随符号链接):文件 ≤ 5MB → 内容;文件夹 →
     只标记;超过 5MB、符号链接(`symlink`)、其它类型(FIFO / socket 等)、读回失败 → 不重建(`skipped`)。一次删除读回总量超过 50MB(`MAX_UNDO_DELETE_TOTAL_BYTES`,
     撤销栈的内存兜底;VSCode 不限总量)的文件同样不重建。选中项嵌套时并入上级。
   - 撤销 `delete`:不确认(不是破坏性操作,VSCode `explorer.confirmUndo` 默认只对破坏性撤销确认);先校验全部要重建的原位置空闲、
     父目录存在(任一不满足 → 一项都不重建,失败同规则 4,位置被占提示「此位置已存在」),然后文件按原字节写回(`fs:write-binary`)、
     文件夹建空文件夹;定位到重建的第一项。没能重建的项与重建成空文件夹的项各提示一次(`panels.explorer.undo_delete_not_restored`
     「文件过大或无法读取」/ 符号链接单独 `panels.explorer.undo_delete_link_not_restored`「符号链接不能重建」/
     `panels.explorer.undo_delete_empty_folder`,三语:「…可从废纸篓找回」;VSCode 静默,这里明说)。
   - 重做 `delete`:撤销时重建的项须仍在;重新读回(按最新内容)再移到废纸篓(同删除流程的清理),作为新的 `delete` 回到撤销栈。
   - 删除不再挡住更早的操作:撤销删除之后,下一次 ⌘Z 撤销更早的操作。

### 撤销 / 重做

4. 执行前先校验**全部**目标处于预期状态,任一不满足 → 不动磁盘、返回失败(调用方提示),该操作出栈作废:
   - move:源(撤销时为 `to`)存在;目标位置(撤销时为 `from`)空闲(同目录只差大小写、同 inode 视为同一项,允许);
     目标父目录存在。
   - 撤销 create:新建项仍存在。
   - 重做 create:目标位置空闲、父目录存在;粘贴复制的源仍存在。
   - 目标位置被占(`FS_EEXIST`)→ 失败归到**本次撤销 / 重做的项**(撤销 move 为 `to`),占位路径记在 `existing`;
     提示写「无法撤销对「five.ts」的文件操作:此位置已存在「file-5.ts」」(`panels.explorer.file_undo_target_exists`)。
5. 撤销 create = 移到废纸篓(经调用方的删除流程,editor tab 等清理同删除)。**一律先确认**(新建 / 粘贴复制 / 外部拖入都是;
   对齐 VSCode `explorer.confirmUndo` 默认 "default":新建的撤销 `confirmBeforeUndo: true`、复制的撤销在 default 下确认),
   不因「看起来没改过」就静默删除;取消 → 什么都不做,操作留在撤销栈。确认框标题按来历区分(VSCode 确认框写
   「是否要撤消“{undoLabel}”?」,undoLabel 新建 "Create {0}"、粘贴 "Paste {0}"、树内拖放复制 "Copy {0}"、外部拖入
   "Import {0}"):新建 →「撤销新建「x」」(`panels.explorer.undo_create_confirm.*`),复制后粘贴 →「撤销粘贴「x」」
   (`undo_paste_confirm.*`),树内拖放复制 →「撤销复制「x」」(`undo_copy_confirm.*`),外部拖入 →「撤销导入「x」」
   (`undo_import_confirm.*`);三语。来历由记录推得(复制的 `redo` 为 copy,粘贴另带 `paste`;外部拖入为 null)。确认框同删除确认:初始焦点在「移到废纸篓」
   (可恢复,回车即执行,`ConfirmDialog defaultAction='confirm'`)。
   确认框拿到其下未保存的编辑器数,> 0 时同删除确认给出未保存警告(「该文件有未保存的更改。删除后其编辑器保留并
   标记为「已删除」…」,单 / 复数句式同删除确认);框开着期间暂停这些文件的自动保存。
   一次输入嵌套路径新建(`a/b/c.ts`,见 `explorer-create-nested`)时记录的也只是新建的那一项(c.ts):撤销只把它移到废纸篓,
   顺带建出的中间目录(及之后放进去的其它文件)不动,确认框写的是它的名字;重做在原处重建它(VSCode `CreateOperation`
   的撤销只 `DeleteEdit(newUri)`)。
6. 撤销 move 逆序执行;同目录走改名、跨目录走移动;每成功一项通知调用方「路径已移走」(editor tab / 展开集合 / 剪贴板跟随,
   复用改名 / 移动的清理);刷新涉及的目录。
7. 成功后操作进入另一栈(撤销 → 重做栈,重做 → 撤销栈);外部拖入的 create 无法重做(内容未保留)→ 撤销后清空重做栈。
8. 撤销 / 重做成功返回要定位的项:move → 恢复后的第一项;重做 create → 重建的第一项;撤销 create → 其父目录(根则不定位)。
9. 同一栈上撤销 / 重做执行中再触发 → 忽略(`busy`)。栈空 → `empty`,无提示。`hasFileOp(root, isUndo)` 报告有没有可撤销 / 重做的操作
   (执行中算有):文件树获焦时 ⌘Z / ⇧⌘Z 与菜单「编辑 → 撤销 / 重做」只在有时撤销 / 重做文件操作,没有 → 交给活动编辑器撤销 / 重做
   (VSCode `files.contribution.ts` 资源管理器 undo 实现只在 `canUndo(UNDO_REDO_SOURCE)` 时处理,否则交给下一个实现;此前树内 ⌘Z 栈空时也被吞掉)。

13. 磁盘原名为 NFD(Finder / HFS+ 拷来的名字)时:撤销 / 重做要把原名作为**新叶名**交给 main 的地方——同目录改名(`fs:rename`)、
    撤销删除重建文件夹(`fs:createDir`)、重做新建文件 / 文件夹(`fs:createFile` / `fs:createDir`)——叶名规整为 NFC(main 按 E274 只收
    NFC,fail-closed 不变;此前撤销 NFD 名的改名 / 删除报「文件名无效」)。只换最后一段、不 trim;恢复后的路径(定位、tab 跟随、入另一栈的
    记录)一律用 NFC 写法。macOS(APFS 不区分规范化形式)上 NFC 与原 NFD 名指同一文件,恢复后磁盘上的名字是 **NFC**(不是原来的 NFD
    字节,VSCode 不规整、按原名恢复);「NFD 改成同形 NFC 名」的撤销因此等于原地不动。Linux 上 NFD 与 NFC 是不同名,恢复出的是 NFC 名
    (行为差异)。跨目录移动(`fs:move`)、复制(`fs:copy`)与撤销删除写回文件(`fs:write-binary`)不经叶名校验,原样恢复原名。

### 键位与命令

10. 树内键位(`tree-keyboard.ts`,只在树聚焦时生效,编辑器 / 输入框里的 ⌘Z 不受影响):mod+Z 撤销;
    mac ⌘⇧Z、其它 Ctrl+Y / Ctrl+Shift+Z 重做。无焦点项时也生效。没有可撤销 / 重做的文件操作 → 不处理该键(规则 9),由
    `app-menu-bar` 第 6 条的按键分派转给活动编辑器。
11. 命令 `explorer.undo` / `explorer.redo`(「撤销文件操作」/「重做文件操作」,三语),无默认键;有工作区时打开侧栏并请求文件树执行。
12. 应用菜单「编辑 → 撤销 / 重做」:文件树聚焦且有文件操作时同样撤销 / 重做文件操作,没有则撤销 / 重做活动编辑器(VSCode undo 多实现命令,
    见 `app-menu-bar` 第 6 条)。
14. 撤销 / 重做改名时，原名不满足新建名的可移植规则(`a:b`、`readme.`、`con.txt`,磁盘上本就存在)→ 改走 move 恢复原名
    (main rename 只收合法新叶名;move 不校验叶名、同样拒覆盖已有目标)。VSCode 撤销改名可恢复任意原名。
15. 撤销删除时文件夹原名同样不满足新建名规则(`a:b`、`readme.`、`con`)→ 先用合规的临时名建空文件夹再 move 到原名
    (main createDir 会拒 FS_BAD_NAME,此前撤销失败且这一步出栈丢失);move 失败把临时文件夹移走。

## 规范

- `file-undo.spec.ts`:栈与撤销 / 重做语义(规则 1-9,含 `hasFileOp`;NFD 原名规则 13)。
- `record-sources.spec.ts`:入栈来源(规则 2:粘贴复制回报、外部拖入「替换」不入栈)。
- `delete-undo.spec.tsx`:文件树里复制 → 删除 → ⌘Z 按删除前读回的内容原位重建(不确认),再 ⌘Z 才撤销粘贴(规则 3);撤销粘贴先确认
  (标题写「撤销粘贴」)、焦点在「移到废纸篓」(规则 5)。
- `read-for-undo.spec.ts`:main `fs:read-for-undo`(文件字节 / 文件夹 / 符号链接不跟随 / 不存在)。
- `tree-keys.spec.ts`:键位(规则 10)与命令(规则 11)。
- e2e:`tests/e2e/explorer-file-undo.spec.ts`(改名 / 移动 / 新建撤销重做、编辑器 tab 跟随、复制粘贴 → 删除 → ⌘Z 原位重建被删文件、再 ⌘Z 撤销粘贴,确认框写「撤销粘贴」);
  `tests/e2e/explorer-file-undo-root-switch.spec.ts`(A 改名 → 切 B → 切回 A,⌘Z 不撤销,规则 1);
  `tests/e2e/explorer-nfd-name-ops.spec.ts`(macOS:NFD 名改名后 ⌘Z、删除 NFD 名文件夹后 ⌘Z 均恢复,磁盘名为 NFC,规则 13)。
- 撤销 / 重做前探测源与目标在不在按 lstat(`fs:stat` 的 noFollow):悬空符号链接(资源管理器按普通文件列出，改名 / 移动 / 复制按链接本身做)
  改名、移动、粘贴复制后都能撤销。此前跟随链接 → 报不存在，撤销失败且记录出栈。

- 撤销 / 重做在途(等文件系统)时有新操作入栈:撤销的那一步不再进重做栈(规则 3 已由新操作清空);重做的那一步排在这些新操作之下,撤销顺序与发生顺序一致(边界审计第 115 轮)。

- 树已卸载后才走到「顶掉未保存编辑器」确认(撤销的前置校验在途时卸载;第 137 轮复审):按取消返回,不留下永不结束的确认把该工作区的撤销栈锁在 busy。

## 删除时目标已不在:不入撤销栈(`delete-gone-not-recorded.spec.ts`,边界审计第 182 轮)

- 删除先读回内容供 ⌘Z 重建,再移到废纸篓 / 永久删除。两步之间该项不在了(在途的重命名先完成、被外部移走)→ 删除结果里它仍算 `removed`
  (关 tab 等清理照旧),但不在 `deleted` 里;撤销记录只按 `deleted` 建。此前带着读回的内容入栈,⌘Z 会在已改名的文件旁凭空建出旧名文件。
- 「重做删除」同一口径(`redo-delete-gone-not-recorded.spec.tsx`,第 183 轮):重做时读回内容之后目标已不在 → 不带内容回撤销栈;一项都没删掉 → 不留记录。
- 「撤销新建」同一口径(`undo-create-gone-not-recorded.spec.tsx`,第 184 轮):确认框开着时目标被改名 / 移走 → 重做记录只含真正移进废纸篓的项,一项都没有就不留记录
  (此前重做会在已改名的文件旁凭空建出旧名的空文件)。
- 取舍(第 185 轮记):撤销 / 重做**执行到一半失败**(多项里某一项移不进废纸篓、移动中途源消失)→ 整条记录出栈作废,已执行的那部分不另留记录
  (同规则 4 的「失败即出栈」;VSCode UndoRedoService 出错时同样丢弃该资源的撤销记录)。文件都还在(废纸篓 / 原位),只是这一步不能再 ⌘Z。
