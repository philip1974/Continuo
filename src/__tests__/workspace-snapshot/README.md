# workspace-snapshot(按文件夹的会话快照)

行为契约(VSCode workspace storage:工作区状态按文件夹保存,重开 / 切回这个文件夹时恢复):

- 窗口段(`windows[]`)按 windowSeq 存,只记当前 root。此前:关掉 ws2 窗口再打开 ws2(open-file / 最近打开 / 在新窗口打开)→
  新窗口没有任何 tab、侧栏默认;同一窗口 ⌘O 切到 ws3 再切回 ws2 → 原来的 tab 没了。
- 现在 explorer.json 顶层另有 **`workspaceSnapshots`**:按 root 索引、最近使用在前,运行时最多 **20** 个文件夹(超出淘汰最旧)。
  快照 = 窗口段里与工作区相关的部分(复用窗口段 schema:`explorer` 展开 / 排序、`layoutUi` 侧栏、`editor` tab / 组 / 各组视图状态
  含折叠 / Markdown 模式 / MRU、`search` 搜索输入,外加 main-owned 的 dock `layout`),不含 windowSeq / 窗口几何 / lastClosedAt。
- main-owned:renderer 整份写回(`explorer:write`)保留盘上值;`explorer:read` 返回前剥离(renderer 不需要,且含布局)。
- **只含属于该文件夹的路径**(VSCode workspace storage 只记该工作区的编辑器):同一窗口切走时按设计保留的未保存 tab 是别的文件夹的
  文件,不能记进当前文件夹的快照(此前 ws1 的脏 tab 随 ws3 的快照进了「在新窗口打开 ws3」的窗口,同一文件两个窗口同时打开)。
  `scopeWorkspaceSnapshot` 剔除 root 外的 tab / 各组 tab / MRU / 固定 / 预览 / 视图状态 / 展开路径;活动文件被剔除 → MRU 中下一个仍在的,没有 MRU
  → 剩下的最后一个 tab(默认 MRU 顺序),一个不剩 → null;变空的组丢弃,活动组被丢弃 → 组 MRU 里最近的仍在的组(没有 MRU → 剩下的第一个组);只剩一个组 → 单组形态
  (该组的 MRU / 固定 / 预览归顶层)。多组时各组的预览 tab 保留(此前重建组对象漏掉 `previewPath`,切走再切回第二组的预览 tab 变常驻)。
  写入(窗口段转快照、同一窗口切换的 save,统一经 `upsertWorkspaceSnapshot`)与取出(旧版本写下的快照)都经过它。dock 布局不含
  文件路径,其中多出的编辑器组面板由恢复后的组 ↔ 面板对齐(`editor-groups-dock-sync`)收掉。
- root 比较:两侧先 realpath,再按平台语义比较(与同文件夹去重 `findWindowWithWorkspace` 同一判定)。
- **换写法打开同一文件夹**(软链 / 真实路径、`/var` ↔ `/private/var`、大小写不敏感卷上只差大小写):取出快照(`findWorkspaceSnapshot`,
  新窗口建段与同一窗口切换共用)时把快照里旧 root 写法下的路径(展开 / 活动项 / tab / 各组 tab、活动、MRU、固定、预览 / 视图状态 /
  编码)按路径段边界改写成这次打开的写法(Windows 大小写不敏感;不在旧 root 下的原样),盘上快照不变。此前恢复出的 tab 全是旧写法,
  资源管理器里双击同一文件又开第二个 tab、reveal / 展开对不上。刻意差异:VSCode 按 URI 区分工作区(换写法 = 另一份 workspace storage,
  不恢复);这里保留用户状态、改写路径。
  同一窗口切到同一文件夹的另一写法(如软链打开后「打开最近」选真实路径):`setRoot` 按字面判定范围,旧写法下的未保存 tab 被当作
  根外按设计保留,快照又按新写法恢复出同一文件 → 两个 tab。`explorer:switch-workspace` 的返回值在切走的与切到的是同一文件夹
  (同上 realpath 判定)时带 `sameFolder: true`,renderer 恢复前先把旧写法前缀下的 tab 改写为新写法(同改名 `renamePath`:id / 路径
  换掉,未保存内容、撤销栈、视图状态随 tab 走),恢复按 id 认出已打开的,不再建第二个;保存写入同一文件。`setRoot` 按字面也把它当
  换文件夹丢了各编辑器组记下的查找部件状态(面板开关 / 查找词 / 替换词,见 `editor-find-widget`),收到 `sameFolder` 时在恢复挂载视图前
  放回切换前的(第 238 轮前用另一种大小写重新打开同一文件夹,查找面板与查找词被清掉)。放回范围 = 回复到达时仍存在的组 + 快照中将按同 id
  重建的组(多组时 setRoot 关掉旧写法干净 tab 会把组删空,第 239 轮 A1-2:非活动组的查找状态因此丢失);切换前就不在的组不复活,快照组
  的文件都读不出、组没重建 → 放回的状态随即丢掉(组 id 按最小空号复用,不让之后的新组凭空弹出)。
- 单个快照序列化超过 256 KiB 不存(并移除该 root 的旧快照),避免 20 份撑爆 explorer.json 的 16 MiB 读上限。

## 何时写快照

| 时机 | 内容来源 |
|---|---|
| 同一窗口切换 root 之前(⌘O / 最近打开 / 拖入文件夹 / 关闭文件夹)| renderer `setRoot` 在关掉 root 外 tab **之前**取当前状态,经 `explorer:switch-workspace` 的 `save` 送 main;dock 布局取盘上本窗段 |
| 窗口关闭(主窗 `closed`)| 盘上本窗段(关窗 flush 之后);与 lastClosedAt / 移出 `openWindowSeqs` 在同一次锁内写盘,先存快照再移除 |
| 退出(`persistWindowStates`)| 盘上各开着窗口的段(退出 flush 之后) |
| 新窗口复用 seq 0 前(冷启动 dock 模式)| 盘上原 seq 0 段先存为它自己 root 的快照,再被覆盖 |

## 何时用快照

- **新窗口**(`openWorkspaceWindowWith`:在新窗口打开文件夹 / open-file / 命令行 / second-instance / 冷启动 dock 模式):
  同文件夹去重命中 → 聚焦那个窗口,什么都不做(不分配 seq、不读写快照)。否则分配 windowSeq 后,快照表有这个 root →
  main 在锁内把快照写成该 seq 的窗口段(root = 打开的路径,并把它置顶「最近打开」、广播),以**非 fresh** 打开:renderer 按段
  恢复(含 dock 布局与其中的 popout 子窗,VSCode 辅助窗口同样随工作区恢复)。没有快照 / explorer.json 不存在或损坏 / 读写失败 →
  照旧 `fresh: true`(`?fresh=1` 语义不变:丢弃该段旧状态、以 query 的 workspace 为 root)。
- **同一窗口切换 root**:`explorer:switch-workspace` 在保存旧 root 的同时返回新 root 的快照(不含 layout);renderer 确认 root
  仍是它、且期间没有更新的切换后,恢复展开 / 侧栏 / 搜索输入 / Markdown 模式与编辑器 tab(同启动恢复:读盘失败 = 文件已删除的跳过,
  组与 dock 现有编辑器面板对齐;切走时组变空、面板已收掉的组按快照的组顺序补建面板 —— 排在前面的组右侧、没有则排在后面的组
  左侧(快照不含网格布局,不还原原拆分方向 / 尺寸;VSCode 恢复目标工作区的编辑器网格),不并入活动组;启动恢复的对齐仍并入)。
  tab 顺序按快照:切走时按设计保留的未保存 tab 若在快照里,回到快照中的位置(此前单组恢复只往后补,已打开的不挪 → 保留 tab 排到最前,
  之后快照沿用错误顺序;多组按各组 tabIds 本来就对);不在快照里的已开 tab(别的文件夹保留下来的未保存 tab、读盘期间用户打开的)保持
  原有位置与相对顺序,仍在恢复出的 tab 之前(同修复前;多组时布局外 tab 追加在组末尾,未改);已固定的 tab 仍在最左。VSCode 切换文件夹重载窗口,按工作区存储恢复的顺序同切走前。快照省略的 Markdown 模式 / 搜索输入(写出端只写非默认值)= 默认值:模式回源码、搜索输入与
  历史清空 —— 不把上一个文件夹的搜索词 / 历史 / 模式带进来并写进这个文件夹的快照(侧栏 `layoutUi` 缺省同样回默认)。
  换根时已按旧查询在新根重搜的,恢复的查询不同 → 按它重搜,恢复为空 → 取消在途搜索并清空结果(输入框与结果一致)。
  例外:从「无文件夹」打开文件夹(关闭文件夹后从「最近打开」打开等)不应用快照的查询与选项,保留当前查询并在新根重搜
  (workspace-search 5;最简口径:无文件夹时输入的查询是用户此刻的意图,快照里的旧查询不覆盖它);搜索历史是工作区作用域
  (VSCode 存在 workspace storage),仍按快照恢复(省略 = 清空)—— 关闭文件夹 A 再打开 B,不把 A 的历史带进 B 并写进 B 的快照。dock 布局不切换(与 `dock-layout-preserved-on-root-switch` 一致:终端等面板留在窗口里)。
  没有快照 → 保持原有行为(只关掉 root 外的干净 tab),例外是搜索历史清空(工作区作用域,VSCode 首次打开文件夹为空;⌘O 切换与
  从「无文件夹」打开同此,查询保留)—— 不把上一个文件夹的历史带进来并写进这个文件夹的快照。
- 重启按窗口段恢复(`restore-windows-on-launch/`)不经快照,行为不变。

## 规范

- `snapshot-store.spec.ts`:快照表纯函数(写入置顶 / 上限淘汰 / realpath 与平台比较 / 超大不存)、合并保留、读时剥离、schema
- `snapshot-lifecycle.spec.ts`:新窗口按快照建段(非 fresh)/ 无快照 fresh / 去重命中不动 / 损坏当空;切换 IPC(存旧、取新、布局取盘上段)
- `in-window-switch.spec.ts`:renderer 切换 root 前送出旧状态、按返回快照恢复、无快照保持原行为、迟到的回复作废、`sameFolder` 放回查找部件状态
- 关窗写快照在移出 `openWindowSeqs` 之前:`dock-layout-per-window-seq/close-flush.spec.ts` ›「关窗存文件夹快照」
- 真机:`tests/e2e/workspace-snapshot.spec.ts`(复现 a:关窗后再打开该文件夹;复现 b:同窗口切走再切回;软链 → 真实路径时
  未保存 tab 不重复;两组时第二组预览 tab 切回仍是预览;切走 / 关闭文件夹再回来,保留的未保存 tab 回到原位置)
- 切到某文件夹后它的快照还没恢复完(回复未到 / 还在读盘)就又切走 → 不存这个文件夹的快照(`save: null`),main 上原有的快照保留。
  此前 store 里还是上一个文件夹的状态(剔除后为空的编辑器、旧侧栏 / 搜索词),被存成它的快照，覆盖掉原来的 tab / 展开 / 侧栏。
- `startup-restore-switch.spec.ts`(边界审计第 199 轮):启动恢复的编辑器 tab 还在读盘(Splash 已放行)时切换文件夹 → 原文件夹的会话(盘上本窗段的编辑器)
  照常存为快照,目标文件夹的快照照常恢复。此前切换钩子等读盘结束才接上,两边会话都丢。
- `startup-switch-back.spec.ts`(边界审计第 200 轮):启动读盘在途时切走又切回 → 启动那一轮作废,会话只由切回时的快照恢复一轮(否则用户关掉的 tab 被迟到的一轮重新打开);
  同理,连续切换时被更新的切换取代的那一轮恢复读完后作废。盘上本窗段的根带尾分隔符时照常认作同一文件夹。
- `startup-switch-back-unrestored.spec.ts`(边界审计第 201 轮):一轮恢复只在「更新的一轮真的开始读盘」时作废。切回的请求失败 / main 上没有快照 → 没有新的一轮,
  启动那一轮照常落地;文件夹暂时不可用 → 启动那一轮照常把整份会话保留到它回来(不因作废而被空会话覆盖)。
- `startup-switch-back-other-folder-restored.spec.ts`(边界审计第 202 轮):作废只发生在同一个根的两轮之间 —— 别的文件夹的恢复开始读盘不会让本文件夹
  在途的那一轮作废(否则切回失败 / 没有快照时会话没人恢复)。
- `switch-back-root-unavailable.spec.ts`(边界审计第 202 轮):切换恢复与启动恢复一样判定根是否可用 —— 切回时文件夹已掉线 → 整份会话保留,
  写盘与 main 上的快照都不变空。
- `held-late-round.spec.ts`(边界审计第 203 轮):「根不可用 → 保留整份会话」只由仍作数的一轮记 —— 根已换走或已被同根新一轮取代的迟到一轮不记
  (否则顶掉当前文件夹保留的会话,或让用户关掉的 tab 复活)。
- `switch-reply-failed-keeps-snapshot.spec.ts`(边界审计第 217 轮):切到有快照的文件夹时切换请求失败(main 读写快照出错)→ 没恢复出它的会话,
  之后切走同「快照还没恢复完就切走」不存 —— 不把空会话覆盖成它的快照,再切回来按原快照恢复(VSCode 工作区存储打开失败时退到内存、不写回)。
- `snapshot-active-group-dropped-follows-group-mru.spec.ts`(边界审计第 267 轮):按文件夹快照剔除后活动组被丢弃 → 落到组 MRU 里最近的
  仍在的组(与重启恢复同口径),不是第一个组。
- `flush-during-switch-restore-keeps-retained-tab.spec.ts`(边界审计第 276 轮):切到有快照的文件夹、快照 tab 还在读盘时关窗 →
  写出的会话含快照的 tab 与留在窗口里的上一文件夹未保存 tab。
- `startup-switch-keeps-user-opened-tab.spec.ts`(边界审计第 277 轮):启动恢复还在读盘时用户新开了 tab 再切换文件夹 → 原文件夹快照的
  编辑器段同关窗落盘(盘上上次的会话为底 + 用户此间新开的 tab),不再整份用盘上那份(切回后新开的 tab 不见)。
