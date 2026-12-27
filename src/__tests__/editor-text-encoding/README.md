# editor-text-encoding

行为契约:**编辑器能打开、编辑、保存非 UTF-8 文本文件,且保存永不破坏原文件**;状态栏显示编码与行尾并可更改。
对照 VSCode `workbench/services/textfile/common/encoding.ts`(BOM 检测、0 字节启发式、SUPPORTED_ENCODINGS)、
`textFileEditorModel.setEncoding`、`browser/parts/editor/editorStatus.ts`(状态栏编码 / 行尾项、ChangeEncodingAction、ChangeEOLAction)。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/shared/text-encoding.ts` | 编码 id / 显示名 / 顺序(VSCode SUPPORTED_ENCODINGS 常用子集)、`encodingHasBom` |
| `electron/main/lib/text-codec.ts` | `decodeTextFile`(BOM → 0 字节启发式 → 严格 UTF-8;指定编码时可逆校验)、`encodeTextFile`(含 BOM;无损校验) |
| `electron/main/ipc/fs/read-file.ts`、`fs.ipc.ts` | `fs:read-file` 收 / 回 `encoding`;`fs:write-file` 按 `encoding` 编码后走同一原地写 |
| `src/stores/editor.store.ts` | tab `encoding` / `encodingPinned`;`createTab` / `reloadFromDisk` / `setEncoding` |
| `src/panels/Editor/editor-file-actions.ts` | 打开 / 保存 / 还原 / 保存前比对按编码;`reopenWithEncoding`;`saveFile({ encoding })` |
| `src/panels/Editor/editor-encoding.ts` | 读盘选项、行尾判定与转换 |
| `src/plugins/editor-encoding/` | 编码 / 行尾选择器与命令 `workbench.action.editor.changeEncoding` / `changeEOL` |
| `src/shell/StatusBar.tsx` | 状态栏编码 / 行尾项(点击打开选择器) |
| `electron/shared/explorer-persistence-schema.ts`、`src/lib/persist/explorer-persist.ts` | 会话快照 `editor.encodings`(跨重启 / 按文件夹快照) |
| `electron/main/search/text-search.ts` | 在文件中查找按 BOM 解码(见 workspace-search) |

## 关键行为

### 读取(`fs:read-file`)
- 有 BOM:`EF BB BF` → `utf8bom`,`FF FE` → `utf16le`,`FE FF` → `utf16be`;文本不含 BOM。
- 无 BOM / UTF-8 BOM:前 512 字节的 0 字节全在奇 / 偶数位 → 无 BOM 的 UTF-16 LE / BE;其它位置有 0 字节 → 二进制,
  `FS_NOT_UTF8`(提示不变)。只有 UTF-16 BOM 跳过 0 字节检测(VSCode detectEncodingFromBuffer 同):带 UTF-8 BOM 但前
  512 字节含 NUL 的按二进制处理。
- 自动判定(BOM / 0 字节规则)的编码解码不可逆(如 0 字节规则判为 UTF-16 而字节数为奇数、UTF-8 BOM 后非法序列)→ 不打开,
  同「不是 UTF-8」报 `FS_UNKNOWN_ENCODING`,弹编码选择器让用户选编码打开(VSCode 带替换字符打开;此处仍不做有损解码)。
  `FS_DECODE_FAILED` 只用于用户指定的编码。
- 否则必须是合法 UTF-8(`utf8`)。像文本但不是 UTF-8(GBK / Shift JIS / Latin-1 …)→ `FS_UNKNOWN_ENCODING`
  (不像改动前那样直接拒绝:资源管理器 / ⌘P / 拖入 / 编辑器内链接打开时改为弹编码选择器,选定后按该编码打开)。
- **打开并定位**(⌘P `文件:行`、搜索结果、搜索编辑器结果、终端文件链接、调试栈帧 / 断点、转到定义 / Markdown 文件引用,
  `open-at-line-encoding.spec.ts`)同一套处理:`FS_UNKNOWN_ENCODING` → 编码选择器,选定后按该编码打开**并定位到同一位置**;
  `FS_NOT_UTF8` / `FS_FILE_TOO_LARGE` → 「打开失败 <文件名>：<按界面语言的原因>」。宿主入口 `openFileInEditor` 保留宿主错误码
  (`HostEditorOpenResult`),用户入口经 `openFileInEditorOrNotify`(`src/plugins/open-file-in-editor-or-notify.ts`)。此前
  `openFileInEditor` 按插件 SDK 契约把这三个码都收窄成 `EXCEPTION`:不弹选择器,toast 露主进程英文原文(「file is binary: /…」)。
  插件 API `editor.openFile` 仍按 SDK 契约收窄(`mapFsCodeToEditorCode`,`INVALID_PATH` 原样)。
  按编码重开与这次打开**同一行列、同一组、同一焦点去向**(`preserveFocus`,或用户操作时记下的焦点意图),只多 `encoding`
  (`open-at-line-encoding-reopen.spec.ts`;终端链接 / 调试 / 搜索编辑器入口在各自目录的规范里各有一条,第一百五十五轮补)。搜索结果
  ⌘ / ⌃ / ⌥ 单击侧边打开(焦点留结果树,活动编辑器组不变)遇非 UTF-8:弹选择器时已把活动组还回;选定后按编码重开到侧边组会再激活它 →
  `openFileInEditorOrNotify` 的 `afterEncodingReopen` 在重开结束后再还一次(VSCode sideBySide + preserveFocus 不激活侧边组;
  此前选完编码后活动组变成侧边组)。⌃Enter 侧边常驻、搜索编辑器侧边打开、⌘P ⌥Enter 都是侧边组获焦,本就以侧边组为活动组(同 VSCode)。调试停下自动打开停止位置
  (`debug-auto-reveal`)失败仍静默(非用户主动打开)。
  `files.autoGuessEncoding`(VSCode 默认关)不实现:不猜编码。
- 指定编码(通过编码重新打开):按该编码解码;指定 UTF-8 而文件带 UTF-8 BOM → `utf8bom`(VSCode 同)。
  **解码须可逆**:再编码回去与原字节逐字节相同,否则 `FS_DECODE_FAILED`(不打开 —— VSCode 会带替换字符打开,保存即写坏)。

### 保存(`fs:write-file`)
- 按 tab 的磁盘编码写回;`utf16le` / `utf16be` / `utf8bom` 总带 BOM(VSCode 强制),其它不带。BOM 文件、GBK 文件保存后
  除编辑处外字节不变。
- 文本含该编码表示不了的字符(如以 GBK 保存 emoji)→ `FS_UNENCODABLE`,**不写**,原文件不变,提示(VSCode / iconv 会
  静默写成 `?`)。UTF-8 / UTF-8 with BOM 表示不了**孤立代理码元**(UTF-16 文件可含,打开后原样保留,UTF-16 保存也原样写回):
  通过编码保存为 UTF-8 / 以 UTF-8 保存含它的文本同样 `FS_UNENCODABLE`(此前 Buffer 静默写成 U+FFFD `EF BF BD`,第 290 轮 B 组;
  VSCode 同样写成 U+FFFD)。文件本是 UTF-8 时不受影响:打开要求合法 UTF-8,解出的文本不含孤立代理。提示写出实际尝试写入的编码(「包含 {encoding} 无法表示的字符」):⌘S / 全部保存 / 冲突覆盖 / 自动保存 / 另存为 /
  通过编码保存同一文案(保存结果的 `details.encoding`,`saveFailureReason` 统一处理)—— 待写编码丢弃后状态栏已回到磁盘编码,通用文案
  读起来像磁盘编码表示不了(第一百三十四轮)。
- 写入上限按**编码后**的字节(与读取上限同为 64 MiB 磁盘字节,能打开的都能原样保存):GBK / UTF-16 的中日韩文件此前按 UTF-8
  字节判(2 字节 → 3 字节),43–64 MiB 的这类文件能开不能存(第一百三十二轮 B 组)。超限 → `FS_FILE_TOO_LARGE`,不写,提示「文件过大，
  无法保存」。code unit 数超过 64 Mi(如纯 ASCII 超过 64 Mi 字符)同样是 `FS_FILE_TOO_LARGE`:IPC schema 不设长度上限(此前拦成
  `IPC_BAD_INPUT`、提示「请求无效」,第一百三十三轮),由 handler 按长度先挡(编码后必然超限,不编码整段);入参校验失败
  (`IPC_BAD_INPUT`)按 `errors.IPC_BAD_INPUT` 本地化,不显示 zod 原文。写入走原地写路径(硬链接 / 扩展属性 / 权限不变)。

### 编辑器
- tab 记住磁盘编码;用户「通过编码重新打开 / 保存」选定的编码记为 `encodingPinned`(VSCode preferredEncoding):之后外部
  同步、还原、保存前比对、冲突比较的读盘都按它解码;未选定 → 每次自动识别。会话内记住(含 ⇧⌘T 重新打开),并跨重启(见下)。
- 保存前比对(`checkDiskBeforeSave`,⌘S / 自动保存 / 关闭时保存 / Markdown 编辑模式写回同一入口)比**文字与编码**:外部只改编码 / BOM
  (加 / 去 UTF-8 BOM、转 UTF-16 LE 等,文字不变)同样报 `EDITOR_DISK_CHANGED`,不按 tab 原编码悄悄写回(第一百二十轮 B 组;
  VSCode `validateWriteFile` 比磁盘字节)。刻意差异 / 残留:用户选定了带 BOM 的编码(`encodingPinned`,如通过编码保存为 UTF-8 with BOM)
  时按该编码解码,外部去掉 BOM 读出的编码不变,不报冲突(保存按选定编码写回 BOM)。
- 更改文件编码:第一步「通过编码重新打开 / 通过编码保存」,第二步选编码(重新打开不列 UTF-8 with BOM)。
  - 重新打开:脏 tab 先确认「放弃更改并重新打开」;同编码且不脏 → 无操作。「同编码」与显示的编码比(含待写编码,VSCode
    `isNewEncoding` 比 `preferredEncoding`):有待写编码时选磁盘编码 → 按它重读并丢弃待写编码(此前判为无操作,第一百三十三轮)。
  - 保存:成功后 tab 改为该编码;写失败(写保护 `FS_READONLY` / 磁盘已被外部修改 `EDITOR_DISK_CHANGED` / 父路径不是目录(目录被删
    会照 VSCode `fileService.writeFile` → `mkdirp` 重建而不失败,见 editor-orphaned-tab)、无权限、IO 等,
    表示不了的字符除外)照 VSCode `setEncodingInternal(Encode)`(先 `updatePreferredEncoding` 并置脏再保存),所选编码记为 tab 的待写编码
    `pendingEncoding` 并置脏,交给所在编辑器组面板走与 ⌘S 相同的保存流程(写保护 / 冲突覆盖确认框;一般写入错误提示附「另存为… /
    重试」,重试按所选编码写 —— 此前只有只读 / 冲突记下所选编码,其它失败提示无按钮、编码丢弃、tab 不脏,第一百七十四轮 B 组);
    覆盖、之后的 ⌘S / 自动保存 / 另存为都按所选编码写,
    写成后成为 tab 的编码(选定)。状态栏 / 编码选择器显示待写编码(VSCode `getEncoding()`)。保存前比对仍按磁盘编码读。还原 / 通过编码
    重新打开丢弃待写编码;输入后撤销回原样不再脏(同 VSCode),待写编码保留到下次保存。此前只弹提示,之后 ⌘S 覆盖写回旧编码(第一百
    三十二轮 B 组)。待写编码不跨重启(runtime only)。表示不了的字符(`FS_UNENCODABLE`)仍只提示、编码不变(VSCode 静默写成 `?`):
    磁盘已被修改在渲染端比对阶段就返回,所选编码未经可编码检查就记成待写 —— 之后按待写编码写遇 `FS_UNENCODABLE`(覆盖确认、⌘S)→
    丢弃待写编码,脏态按内容重算,之后按磁盘编码保存(此前待写编码留着,⌘S / 自动保存反复失败,第一百三十三轮)。编码后超过写入
    上限(`FS_FILE_TOO_LARGE`,上限按编码后字节算,如 UTF-16 约翻倍)同样由所选编码决定,与 `FS_UNENCODABLE` 同样处理:通过编码保存
    遇它不记待写编码、不置脏,只提示「文件过大」;待写编码在覆盖确认 / ⌘S / 原路径另存为时遇它 → 丢弃(此前记下待写编码并置脏,之后
    每次保存都失败,第一百七十五轮;`failsForChosenEncoding`)。
- 更改行尾序列:LF / CRLF,整篇换行统一改写,tab 变脏,保存写回。
  - 进撤销栈、自成一步(VSCode `TextModel.pushEOL` → `EditStack.pushEOL`;`eol-undo.spec.tsx`,第九十八轮审计 B 组):CRLF 文件输入
    `Q` → 改 LF → ⌘Z 恢复 CRLF 且 `Q` 保留 → 再 ⌘Z 撤 `Q`(回到保存时的内容即不脏);⇧⌘Z 依次重做;改完紧接着输入不与之合并。
    实现:`src/panels/Editor/codemirror-line-ending.ts`(只带行尾效果的事务,`invertedEffects` 撤销 / 重做时反向,CodeEditor 切换
    行尾并写回全文)。
  - 多编辑器组:只记在一个组的撤销栈(同磁盘重载 `reloadUndoGroupOf`:显示它的组里活动组优先),别组的撤销不碰行尾、其视图随内容
    切换行尾(刻意差异:VSCode 撤销栈跨组共享;本项目各组撤销栈独立,见 `editor-groups/README.md`)。没有源码视图显示它(Markdown
    编辑模式等)→ 照旧直接改内容、不进撤销栈。
  - Markdown 预览模式(只读,不是文本编辑器)→ 更改行尾序列不执行(VSCode 行尾项 / `changeEOL` 只作用于文本编辑器;第二百六十轮
    B 组:此前预览里改行尾直接改写文档、变脏且无法撤销)。
- 状态栏:活动文本 tab 显示编码(UTF-8 / UTF-8 with BOM / UTF-16 LE / GBK …)与行尾(LF / CRLF),点击分别打开对应选择器;
  图片 tab 不显示;Markdown 预览模式不显示行尾项(编码项照常)。搜索编辑器两项都不显示,更改编码 / 行尾不执行(VSCode
  `SearchEditorInput` 不支持编码、结果区只读;存盘固定 `\n`;第二百六十一轮 B 组,见 `search-editor/README.md` 契约 7)。
- 焦点(第一百七十四轮 B 组;VSCode `ChangeEOLAction` / `ChangeEncodingAction` 末尾 `activeTextEditorControl.focus()`):选定行尾 /
  通过编码保存 / 通过编码重新打开(脏 tab 在确认后)→ 下一帧把焦点交回该 tab 的编辑器(`focusMountedEditor`;此前从状态栏点开时焦点
  停在状态栏按钮,打字不进编辑器、⌘Z 撤不掉)。行尾选择器取消(Esc / 点遮罩)同样交回编辑器(VSCode `ChangeEOLAction` 不论选没选都
  focus);编码选择器取消 / 「放弃更改并重新打开」取消 → 焦点还给打开前的元素(VSCode 直接返回)。干净 tab 通过编码重新打开选当前
  编码(不重读)同样交回编辑器(VSCode 末尾无条件 focus;此前提前返回漏了,第一百七十五轮)。
- 聚焦哪个组(第一百七十五轮):状态栏发起的选择在发起时记下(tab, 状态栏所显示的编辑器组 `useMainWindowEditorGroupId()`),聚焦该组里的
  编辑器;命令面板发起记下触发窗口的编辑器组(取 tab 的同一组)。此前缺省聚焦活动编辑器组:活动组在 popout 子窗时焦点留在状态栏,或跳到
  子窗里同一文件的另一份。

### 跨重启(`encoding-restart.spec.ts`;VSCode `FileEditorInputSerializer` 序列化 `encoding`,恢复时作 `preferredEncoding`)
- 会话快照(窗口段 `windows[].editor`、按文件夹快照 `workspaceSnapshots[].editor` 同一 schema)可选字段
  `encodings: Array<{ path; encoding }>`:每个打开中文件一条(文档跨编辑器组共享一个编码,多组同样只记一份),**只记用户选定的**
  (`encodingPinned`:通过编码重新打开 / 保存、打开非 UTF-8 时在选择器里选的;自动识别的 BOM / UTF-8 / 无 BOM UTF-16 重启后照样
  识别,不写)。插件打开的 / 无标题的 tab 不写(同 `openFilePaths`)。条数上限 = `EDITOR_VIEW_STATES_MAX`(256,= 恢复 tab 上限)。
  编码 id 按 `shared/text-encoding` 白名单(zod enum),条目 strict;未知 id → 整份快照按损坏处理(同其它字段)。没有选定的 → 不写
  该字段;旧数据无该字段 → 全部自动识别(与改动前一致)。编码变化(选定 / 通过编码保存)调度一次持久化写。
- 按文件夹快照只留 root 内文件的编码(同 `viewStates`);快照体积仍受每快照 256 KiB 上限(每条只多一个路径 + 编码 id)。
- 恢复(启动、同一窗口切回有快照的文件夹、新窗口按快照建段):有记录的文件按该编码读,恢复出的 tab 仍记为用户选定(之后的外部
  同步 / 保存 / ⇧⌘T 都按它,下次写快照照样带上);其余照常自动识别;多编辑器组按组分配同样生效。
- 按记录的编码**读不出**(文件已换成别的编码,解码不可逆 `FS_DECODE_FAILED`)/ 无记录且不是 UTF-8(`FS_UNKNOWN_ENCODING`,如旧
  数据里的 GBK tab):**不打开**(不静默改用别的编码 → 错码),提示「恢复失败 <文件名>：<原因>」并附「通过编码重新打开」→ 编码
  选择器,选定后按该编码打开(失败照常提示)。读盘期间用户已自己打开同一文件 → 不提示。其它失败(文件不存在等)照旧静默跳过。

## 与 VSCode 的差异
- 解码不可逆 / 编码有损一律拒绝(VSCode 允许并可能写坏文件)。
- 打开非 UTF-8 文件:VSCode 按 `files.encoding`(utf8)带替换字符打开;这里弹编码选择器。
- 会话快照只记用户选定的编码(VSCode 记 getEncoding(),自动识别的也记;但 BOM 优先于 preferredEncoding,效果相同);按记录的编码
  读不出时提示重新选择(VSCode 会按它带替换字符打开)。
- 在文件中搜索:带 BOM 的 UTF-8 / UTF-16 按 BOM 解码(同 ripgrep BOM 嗅探);无 BOM 的非 UTF-8 文件不搜(VSCode 的 files.encoding
  若设成别的编码会按它搜,这里不提供该设置)。

- UTF-8 tab 的文首是 U+FEFF(用户自己打的):写出的字节读回即「UTF-8 with BOM + 其后文字」,与 tab 是同一份字节 —— 保存前比对
  (`editor-encoding-flow.spec.ts`)、外部同步重读(`external-sync-leading-bom.spec.tsx`)都按没变处理;冲突比较的磁盘一侧补回 U+FEFF
  (`conflict-diff-panel.spec.tsx`,此前第 1 行多一处看不见的差异)。此前外部 touch / 写回同样字节
  时 U+FEFF 被去掉、编码变成「UTF-8 with BOM」、视图重挂丢撤销历史。

## 范围外
- 插件 `editor.openFile` 打开的 tab 仍只支持 UTF-8(主进程校验读取保持原契约)。

- 「恢复失败」提示是粘性的:换了文件夹之后再点「通过编码重新打开」(或编码选择器开着时换了文件夹再选)不再打开 —— 否则上一个工作区的文件开进新工作区(边界审计第 128 轮;VSCode 换文件夹重载窗口,通知不保留)。
  - 同样适用于打开非 UTF-8 文件时弹的编码选择器(选择器开着时换文件夹再选编码 → 不打开);同一文件夹换写法(Windows 大小写)不算换文件夹(第 129 轮复审)。

- 「通过编码重新打开」发起时是干净的 tab,读盘在途时才输入的内容(第 137 轮):读回后不套用这次重载(保留输入;VSCode 读盘期间模型变了同样放弃)。发起时已脏的(已确认放弃更改)照常重载。

- `reopen-encoding-during-inflight-save.spec.ts`(边界审计第 190 轮):「通过编码重新打开」先等该 tab 进行中的保存结束再读盘(同还原文件),
  否则留下「tab 干净、磁盘是刚写的未保存内容」。
- `reopen-dirty-typed-while-reading.spec.ts`(边界审计第 238 轮):脏 tab 确认「放弃更改并重新打开」后,读盘期间继续输入 → 内容不再是发起时的,
  不套用这次重载(同 revertFile;VSCode resolveFromFile 读盘期间模型变了就放弃),新输入不被静默丢弃。
