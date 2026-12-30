# user-settings-main-store(设置值与快捷键覆盖存在主进程文件)

此前设置值(`continuo.settings.values`)与快捷键覆盖(`continuo.keybindings.overrides`)存在 renderer localStorage。Chromium 延迟数秒
才把 localStorage 刷到磁盘:改完设置后数秒内主进程崩溃 / 被强杀 / 断电,刚改的设置丢失(实测改后 1.3s / 3.5s 强杀均丢,8s 后保留)。

对齐 VSCode:设置与快捷键存在 userData 下的文件(`User/settings.json` / `User/keybindings.json`),每次修改立即写盘
(`src/vs/workbench/services/configuration/common/configurationEditing.ts`、`.../keybinding/common/keybindingEditing.ts` 经 `Queue` 串行编辑并
`textFileService.save`;`src/vs/platform/files/node/diskFileSystemProvider.ts` 关闭写句柄前 `fdatasync`);多窗口各自监听文件变化
(`.../configuration/browser/configuration.ts` 的 `FileServiceBasedConfiguration` + 50ms `RunOnceScheduler`)。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/shared/user-settings.ts` | 通道、快照 / 广播形态与守卫、限幅常量(main / preload / renderer 共用) |
| `electron/main/services/user-settings.service.ts` | 权威存储:`userData/user-settings.json`、`userData/user-keybindings.json`;串行读-改-写、原子写盘、损坏隔离、迁入 |
| `electron/main/ipc/user-settings.ipc.ts` | 同步快照(只给受信 frame)、UPDATE / IMPORT(safe-handle + zod)、提交后广播 |
| `electron/preload/index.ts` `userSettings` | `snapshot()`(sendSync)/ `update` / `importLegacy` / `onChanged` |
| `src/plugins/storage/user-settings-record.ts` | renderer 侧:首帧初值、乐观写 + 增量发送、按版本收敛、一次性迁移 |
| `src/plugins/settings/values-store.ts` / `src/plugins/keybindings/keybindings-store.ts` | 两个 store(API 不变) |
| `src/theme/initial-theme.ts` | 首帧主题与 values-store 同一来源 |

## 行为

### 存储(`user-settings-service.spec.ts`)

- 文件名不与 main 自己的 `settings.json`(`{version, locale}` 严格 schema)冲突;两类记录各一个文件,格式为扁平 JSON 对象(同 values 结构)。
  不做设置 JSON 编辑器。
- 每次修改立即原子写盘(临时文件 + fsync + rename),**写调用回复之前文件已是新内容**:回复之后主进程被 kill -9 / 崩溃 / 断电都不丢;
  丢失窗口只剩「renderer 发起 → main rename 完成」这几毫秒(此前是 Chromium 刷 localStorage 的数秒)。不做延时合并。
- 读-改-写在 main 串行队列内,renderer 只发增量(设哪些 key、删哪些 key):多窗口同时改不同 key 都保留(顺带消除此前 localStorage 上
  跨窗 lost update,race R113)。无变化不写盘、不升版本、不广播。
- 缺文件 → 空记录,`needsImport`(待迁移)。
- 文件是符号链接(链接到 dotfiles 仓库)时写穿到目标文件，链接本身保持不变(VSCode 同),目标文件原来的权限不变;目标损坏时复制一份留证(不挪走链接)。
- 开头的 UTF-8 BOM(记事本等编辑器手改后保存)先去掉再解析，不算损坏(`electron/shared/parse-json-text.ts`,读 userData 里各 JSON 文件共用)。
- 按 JSONC 读(同 VSCode settings.json / keybindings.json):手改时加的 `//` / `/* */` 注释与尾逗号照常读入，不算损坏(`parseJsoncText`)。之后的写入仍按 JSON 整体重写(注释不保留)。
- 空文件、只有空白 / 注释的文件 = 空记录(VSCode 同),不算损坏、不改动文件(此前移成 `.corrupt` 并写回 `{}`);未闭合的块注释(`/* x`)不算,按语法错误处理(见下)。
- **语法错误**(手改到一半、少括号 / 引号等,JSONC 解析不出来):文件原样留着 —— 不隔离、不重写;修好之前任何修改都被拒(`SETTINGS_FILE_INVALID`,renderer 回滚并提示「设置文件有语法错误，请先修正」)。启动时就坏 → 本次按空记录(默认值)运行;运行中被改坏 → 内存沿用改坏之前的值。修好后下一次修改按磁盘内容重读。VSCode `configurationEditing`:`hasParseErrors` → `ERROR_INVALID_CONFIGURATION`,不写文件。此前按损坏隔离并写回 `{}`,全部设置被重置(第 100 轮)。
- 损坏(非对象 / 有非法条目 / 超大 2 MiB;语法错误不在此列):原文件隔离为 `.corrupt`(已有则 `.corrupt.<时间戳>`)留证,合法条目抢救出来立即写回
  (空也写:文件存在即「已迁移」,不会再从旧 localStorage 迁入陈旧值),之后照常写盘。
- 读不出来(权限 / IO,内容未知)→ 本次运行按空记录,`persistBlocked`:修改只留在内存(各窗口照常同步),**不写盘**、不接受迁入;renderer 在
  第一次修改后提示一次「本次修改不会保存」(同受信任的域 / 工作区信任的处理)。
- 超条目(10000)/ 超文件字节上限 → 拒写(`PAYLOAD_TOO_LARGE`),记录与文件不变;写盘失败同样不提交。

### IPC 边界(`user-settings-ipc.spec.ts`)

- 同步快照只给受信 renderer frame,不受信 → `null`;UPDATE / IMPORT 不受信 → `IPC_DENIED`。
- zod 限幅:scope 枚举;值只能是字符串(≤64 KiB)/ 有限数 / 布尔;key ≤256;单次 set / remove ≤1000 条;迁入 ≤10000 条;多余字段拒。
- 每次提交向所有窗口广播 `{scope, version, record}`,回复带同一状态。

### renderer ↔ main(`renderer-main-roundtrip.spec.ts`)

- 首帧:store 创建时(及入口模块定首帧主题时)经同步快照拿到当前值 —— 主题 / 语言 / 字号等首帧即正确,不闪默认值。
- 写:先乐观更新本窗内存,再发增量;main 拒写 / 写盘失败 → 回滚到上次有效状态(超限 warn,写盘失败通知)。
- 收敛:只接受比已知更新的版本(乱序到达的旧广播被忽略);本窗有未回复的写时不让别窗广播把乐观值改回去,全部回复后收敛到最新权威状态。
  快照与广播都经 store 原有的读端守卫(设置值原语 / 快捷键形态,E22 / E240)。
- 首次迁移:main 文件原本不存在、从未镜像过(见下)而旧 localStorage 有值 → 首帧即旧值,迁入文件(旧设置 id 一并改名);多个窗口同时迁入只生效一次;
  从未镜像过而文件已存在(含损坏后写回的)→ 以文件为准,不从旧 localStorage 猜改动。

### 旧版本兼容:降级 / 再升级(`renderer-main-roundtrip.spec.ts`「旧版本兼容」、`user-settings-service.spec.ts`「语言」)

0.2.15 只读写 localStorage 的 `continuo.settings.values` / `continuo.keybindings.overrides`。权威始终是 main 的文件,旧键只是给降级后的旧版本看的镜像:

- 镜像:每次拿到权威新状态(写回复 / 广播 / 启动时无待发改动)就把记录写回旧键 —— 改过名的设置写旧 id(`terminal.integrated.fontSize` →
  `terminal.fontSize`、`terminal.integrated.cursorStyle` → `terminal.cursorStyle`),快捷键键名 / 值格式与旧版相同 —— 并在 `<旧键>.mirror`
  记下写进去的原文。降级后旧版本看到的就是新版最后的设置。
- 再升级:旧键与 `.mirror` 不同 = 降级期间旧版本改过 → 把它相对镜像的改动(设 / 重置,旧 id 落到新 id)并进文件,新版独有的设置不丢;相同 =
  旧版本没动过,以文件为准。旧键整个不见了(旧版本当损坏清掉)不当成「全部重置」。
- 删除 `user-settings.json` / `user-keybindings.json` 后重启 = 恢复默认(VSCode 删 settings.json 同):镜像过且旧键未被改过 → 不回灌旧值,
  旧键随即镜像成空(降级后旧版本也是默认)。
- 权威仍是文件,镜像不会重新引入「强杀丢失」:镜像没落盘只让旧版本看到稍旧的值;旧键与 `.mirror` 在同一任务里写、同批落盘,不会被误判为旧版本改动。
- 读盘失败(`persistBlocked`)的运行不镜像、不并入。
- 语言:界面语言的权威在 main `settings.json`(`locale`),设置项 `general.language` 在 `user-settings.json`,平时两边一起改。启动建窗前若两者
  不一致,按文件修改时间较新者胜:`settings.json` 较新(降级期间旧版本改了语言,而它的 localStorage 没来得及落盘)→ 写进 `general.language`
  (等于系统默认则删掉);`user-settings.json` 较新 → 不动,renderer 照常把 `general.language` 推给 main。
- 无 main(单测 / 无 preload):按旧 localStorage 记录只读初始化,修改只留在内存。

### 端到端(`tests/e2e/settings-crash-durability.spec.ts`)

- 改设置 / 快捷键后立即 kill -9 自己的主进程,重启后保留;两个窗口经 main 同步;预置旧 localStorage 后首次启动迁入;语法错误的文件原样留着、修好后照常写;非法条目隔离并抢救。

## 刻意差异

- VSCode 各窗口监听 `settings.json` 文件变化重载;这里由 main 串行写并直接广播，不监听文件。运行中被外部改过(按 inode / 大小 /
  修改时间判断)→ 下一次修改前先按磁盘内容重读，在它之上增量写并广播(此前按启动时读入的内存整份重写，外部改动悄悄丢失);重读失败(权限被改、文件被占用)→ 这次修改按写盘失败处理(renderer 回滚并提示),内存记录不变，下次修改再试着重读。
- VSCode 保存设置文件走普通写(`diskFileSystemProvider.writeFile` 只在调用方传 `atomic` 选项时才走临时文件 + rename);这里一律原子写
  (临时文件 + fsync + rename),写到一半崩溃也不会留下截断的文件。
- 不做 JSON 编辑器 / 不支持注释(用户已明确不做设置 JSON 编辑)。

- 重读(`loadScope`)的结果在所有等待结束后一次性提交(边界审计第 119 轮):同步快照不排队,此前运行中被改出语法错误时重读途中内存短暂是空记录(版本号不变),此刻加载的窗口拿到全默认设置且不会被广播纠正。

- 带注释 JSON 的尾逗号处理是线性的(第 150 轮;此前每个尾逗号重建整串,2MiB 上限内的病态文件可阻塞主进程一分钟以上)。
- `jsonc-unicode-whitespace.spec.ts`(边界审计第 264 轮):手改的设置文件在值之间有全角空格 / 不换行空格等 Unicode 空白 → 照常解析,
  不当成语法错误(VSCode jsonc 扫描器把它们算空白;行注释在 U+2028 / U+2029 处结束)。
- `legacy-id-external-edit-reset.spec.ts`(边界审计第 264 轮):运行中外部手改设置文件写入旧 id → 读到后同启动时一样把迁移发给 main
  (删旧 id、写新 id),之后「恢复默认」生效(VSCode 在配置变化时迁移弃用 id)。
- `legacy-id-migration-lagging-window.spec.ts`(边界审计第 265 轮):运行中读到旧 id 的迁移只由收到回复的那个窗口发;别的窗口处理广播
  滞后时不按旧记录迟到地迁移,不把此后已恢复默认的值写回。
- `jsonc-zero-width-space-trailing-comma.spec.ts`(边界审计第 265 轮):尾逗号与 `}` / `]` 之间夹着 U+200B 时照常去掉尾逗号、正常解析
  (U+200B 不在 JS `\s` 里,VSCode jsonc 算空白)。
- `legacy-id-migration-after-failed-write.spec.ts`(边界审计第 266 轮):写入失败(超出条目上限)时 main 仍广播重读到的旧 id 记录 → 由在途
  写入的本窗迁移(同一版本只发一次),之后恢复默认生效。
- `legacy-id-migration-lagging-window-pending-write.spec.ts`(边界审计第 267 轮):滞后窗口自己有在途写入时,按序处理到的旧广播
  (带旧 id)不触发迁移;写入失败时才按回复到达时的最新状态迁移,不把此后已恢复默认的值写回。
- `legacy-id-migration-lagging-failed-write-stale.spec.ts` / `legacy-id-migration-writer-reply-lag-reset.spec.ts`(边界审计第 268 轮):运行中
  旧 id 的迁移带前置条件(UPDATE 的 `expect`:这些 key 在 main 的当前值仍是算迁移时那份记录里的值,对齐 VSCode 按迁移那一刻的
  当前配置判断)—— 滞后窗口按过时记录、或触发重读的窗口回复滞后时迟到的迁移,main 都不执行;写值 / 恢复默认一并删掉改名前的
  旧 id。不再靠「哪个窗口在什么时候发」的时序规则(此前三轮的修法各漏一种滞后时序)。
- `legacy-id-migration-stale-broadcast-new-id-precondition.spec.ts`(边界审计第 269 轮):迁移的前置条件也核对它所依据的新 id(新旧 id
  都在时只删旧 id;此刻新 id 已被删 → 不执行),滞后窗口不会删掉此刻唯一的旧 id 值。
- `legacy-id-migration-new-window-stale-snapshot.spec.ts`(边界审计第 273 轮):启动迁移同运行中迁移带前置条件 —— 新开窗口的快照
  可能落后于磁盘(main 要等下一次请求才重读手改过的文件),按过时快照算出的「旧 id → 新 id」不覆盖此刻文件里用户写的新 id;
  降级期间旧版本的改动仍原样并入,回复后再按 main 的新状态迁移。
- `language-adopt-settings-unreadable-keeps-override.spec.ts` / `language-adopt-restore-default-follows-system.spec.ts`(边界审计第 280 轮):
  启动对齐语言(adoptNewerLocale)在 settings.json 读不出时不动(main 的 locale 只是默认兜底,不当「较新的选择」写进 general.language);
  general.language 没有覆盖 = 跟随系统语言,不论哪边较新(恢复默认后系统语言变了,下次启动跟随新系统语言,不被钉成旧的系统语言)。

- 设置文件只读(chmod 444 锁住设置):原子写的 rename 只看目录权限,会绕过只读位换掉文件并放开权限。写穿模式下目标文件无写位即以 EACCES 失败,文件与内存不变(VSCode:只读文件写入报错)。(边界审计第 369 轮,`settings-file-readonly-not-overwritten`)
- 设置文件是悬空链接(dotfiles 里暂无目标):realpath ENOENT 后按原路径写,把链接换成普通文件。改为沿链接在目标处创建,链接保留。(边界审计第 369 轮,`settings-dangling-symlink-kept`)

- 只读判断按当前用户能否写(access W_OK):属主无写位而组 / 其他人有写位(0464)时同样只读(此前看「任一写位」,仍被 rename 换掉)。(边界审计第 370 轮,`settings-file-owner-readonly-group-writable`)
- 悬空链接是相对链接、所在目录经目录链接访问(~/.config/continuo → ~/dotfiles/continuo):`..` 按链接所在的真实目录解析(同系统),不再按字面路径跨过目录链接把文件建到别处。(边界审计第 370 轮,`settings-dangling-symlink-relative-in-linked-dir`)
- 只读又损坏的设置文件:启动时不隔离、不写回(rename 不看只读位会把只读锁换成可写新文件),内存用抢救出的合法条目。(边界审计第 370 轮,`settings-corrupt-readonly-not-rewritten`)

- 只读损坏文件解锁后第一次写回:先补留 .corrupt 再写(chmod 不改签名,不会触发重读;此前直接写回,非法条目原文被抹掉)。(边界审计第 371 轮,`settings-corrupt-readonly-unlocked-keeps-corrupt-copy`)

- 只读损坏文件运行中被用户在外部修好(解锁 + 改成合法):重读时清掉推迟的隔离标记,不再把修好的文件隔离成 .corrupt。(边界审计第 372 轮,`settings-corrupt-readonly-fixed-externally-not-quarantined`)
