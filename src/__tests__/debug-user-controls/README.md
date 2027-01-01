# debug-user-controls · 用户接管调试会话 / 调试控制台 / 停下时自动定位

对照 VSCode 运行和调试(`debugToolBar.ts` / `debugCommands.ts` / `breakpointEditorContribution.ts` / `repl.ts` /
`debugSession.ts` 的 stopped 处理与 `debugService.focusStackFrame`)。调试会话仍由 agent 经 MCP `debug.launch` 启动;
本主题让用户在自己的窗口里看到、接管它。

## 1. 调试工具栏 + 按键 + gutter 断点

- 调试视图顶部(会话标题行,VSCode `debug.toolBarLocation: docked` 的位置)有工具栏:继续 / 暂停(同一位置按状态切换)、
  单步跳过、单步调试、单步跳出、停止。按钮按会话状态启用:停住时 继续 / 单步 可用;运行中只有 暂停 / 停止 可用。
  tooltip 为「名称 (键位)」(键位取当前生效绑定),`aria-label` 为名称。点击作用于面板显示的会话(已停住的优先)。
- 命令(命令面板「调试: 继续」等,三语)与默认键照 VSCode(各平台相同):
  `workbench.action.debug.continue` F5(when 已停住)、`.pause` F6(when 运行中)、`.stepOver` F10(when 已停住)、
  `.stepInto` F11(when 有调试会话)、`.stepOut` ⇧F11(when 已停住)、`.stop` ⇧F5(when 有调试会话)。
  when 条件(`inDebugMode` / `debugStopped` / `debugRunning`)与焦点无关、只看本窗口显示的会话;不成立时同键让给后面的绑定
  (无会话时 F5 不做调试动作;不在运行中时 F6 仍是「聚焦下一部分」)。命令面板只列当前会话状态下可用的命令(VSCode
  `registerDebugCommandPaletteItem`:when `inDebugMode` + precondition 调试状态):无会话一条都不列;运行中只列 暂停 / 停止;停住时列
  继续 / 单步跳过 / 单步调试 / 单步跳出 / 停止(单步调试按键运行中也响应、命令面板只在停住时列,同 VSCode)。执行时仍按会话状态再判一次
  (列出后状态变了 → 无操作)。刻意差异:单步跳出不看「线程有多个栈帧」、暂停不看 noDebug 会话(VSCode 另有这两条 precondition)。
- 刻意不做:重启(⇧⌘F5)—— 会话由 agent 启动并归它控制,重新 launch 会换会话 id、脱离 agent。调试键在 popout 子窗同样分发
  (F5 / ⇧F5 也是:主进程不在键盘层拦截子窗按键,第 285 轮 B 组;此前为防子窗刷新吞掉带任何修饰键的 F5,子窗里继续 / 停止失效。
  e2e `debug-user-controls.spec.ts`「子窗里原生 F10 / F5 / ⇧F5」用 `sendInputEvent` 发原生键)。
- 编辑器断点 gutter(行号左侧红点列)左键单击切换该行断点(VSCode 单击 glyph margin):已有红点 → 删除(含 adapter 校正到该行的
  断点),否则新增。macOS 上 ⌃+单击是右键(弹菜单),不切换(VSCode `rightButton || (isMacintosh && leftButton && ctrlKey)`
  交给 gutter 右键菜单;其它平台 ⌃+单击照常切换)。只有能设断点的文件(JS / TS:`.js .mjs .cjs .jsx .ts .mts .cts .tsx`,不分大小写;`canSetBreakpointsIn`)
  gutter 才显示手形指针、点击才切换 —— VSCode `debug.allowBreakpointsEverywhere` 默认 false,只有调试器声明了 breakpoints 的语言
  能设(js-debug 声明 javascript / typescript / javascriptreact / typescriptreact,另有 html / wat / c / cpp / rust / zig / fsharp
  属浏览器 / wasm 调试,Continuo 不启动,刻意不收)。Markdown / JSON / CSS 等点空行无操作;已有的红点(agent 经 MCP 设在
  无扩展名的 Node 脚本 `bin/www` 等文件上的)照样点掉、随编辑移动(此前红点停在别的代码上、点不掉)。main 同一判定:别的文件
  `setUserBreakpoint(enabled)` 报 `BAD_INPUT`(删除照常);launch 下发用户断点时也只发这些文件的。
  切换时读屏播报「已添加断点，行 N，文件 路径」/「已删除断点，行 N，文件 路径」(VSCode debugService addBreakpoints /
  removeBreakpoints aria.status `breakpointAdded` / `breakpointRemoved`,zh / ko 取语言包;删除报显示的行,即 adapter 校正后的行;
  发给 main 之前播,同 VSCode)(`breakpoint-gutter.spec.tsx`)。只播真实改变了用户断点的点击(VSCode 播报跟随 model 真实增删):
  有会话时该行的用户断点被 adapter 校正到别的行(红点不在请求行)再点请求行 → 该行已是用户断点,不改变,不播(仍发给 main,
  照常重新同步到会话;不当作删除 —— VSCode 按显示行找断点,该行没有断点即新增,不会删掉校正走的那条);用户断点已达
  `DEBUG_USER_BREAKPOINTS_MAX`(1000)时新增被 main 拒绝(错误提示),不播「已添加」。「该行已是用户断点」与 main 去重同一口径:
  按规范化后的同一路径比较(main / renderer 共用 `electron/shared/normalize-source-path.ts`),不认 tab 的真实路径 —— 符号链接
  tab 与真实路径 tab 的用户断点各记各的,另一侧已有该行用户断点时点击仍是新增、照常播「已添加」(第 182 轮 A1)。
- 断点 gutter 标记:断点红点、当前执行行黄箭头;**同一行两者都有 → 组合标记**(箭头里嵌红点,VSCode
  `codicon-debug-breakpoint.codicon-debug-stackframe` 的箭头 + 内嵌圆点),红点不被箭头盖住。各标记带 `title` / `aria-label`
  (断点 / 当前执行行 / 断点，当前执行行;三语)。颜色取 `--color-debug-breakpoint` / `--color-debug-exec-marker`(light / dark 都有值)。
  - 断点记为**窗口级用户断点**(VSCode 断点不属于某个会话):main 存在内存里(关窗清掉),推 `user-breakpoints-changed`
    (完整列表)给本窗口;subscribe 快照带 `userBreakpoints`。新会话 launch 时在程序起跑前下发;已有会话时同步到本窗口在当前
    工作区根下启动的存活会话(含 agent 启动的;见下条),单个会话失败不影响其它。
  - 用户断点按**窗口 × 工作区根**分组(VSCode `debugStorage.ts` 存在 `StorageScope.WORKSPACE`;第 293 轮 B 组):窗口只显示 /
    下发 / 计上限(`DEBUG_USER_BREAKPOINTS_MAX` 按根计)当前根那一组;换 / 关文件夹(无工作区单独一组)时 main 推新根那一组的
    `user-breakpoints-changed`(renderer 整表替换),旧根那组暂存、切回恢复。只在会话内内存里(不跨重启,关窗清掉);暂存组里
    文件被删同样删除,不推送。切换不结束已有调试会话(VSCode 换文件夹会重载窗口,属会话处理,不在此处);会话记录 launch 时的根,
    只跟随那一组:换文件夹后 gutter 的增删不下发给旧根下启动的会话(第 294 轮 A1 复审:此前下发给本窗口全部会话,旧会话里
    的断点被新文件夹的删除删掉,切回后红点在、会话已不会停),切回旧根时该组与仍存活的会话一致;根按字面区分(同一文件夹
    换写法另算一组)。仍在运行的旧根会话随 `user-breakpoints-changed` / subscribe 快照以 `otherRootSessionIds` 告知 renderer
    (无则省略;launch 期间换了文件夹时 launch 完成补推)。
  - 红点:有**当前根下启动的**会话时显示这些会话的断点(adapter 校正后的行,含未验证的灰色空心),没有时显示用户断点 ——
    只剩旧根会话(`otherRootSessionIds`)也按用户断点显示、判断点击增删(第 295 轮 A1 复审:此前只要有会话就只画会话断点,
    新文件夹里点 gutter 不出红点、再点仍是「新增」删不掉,断开旧会话后红点才冒出来)。用户断点只显示在记录路径(规范化后)完全
    相同的 tab 上(`isUserBreakpointOf`,与点击判断、main 增删 / 随编辑移动同一口径;VSCode 断点按 URI 精确匹配,不解析符号链接):
    符号链接 tab 不显示真实路径上的用户断点,点该行是新增;编辑符号链接 tab 只移动链接拼写的用户断点(第 183 轮;此前按 realPath
    显示,点它播「已删除」而 main 什么也不删)。会话断点按真实文件分组(js-debug 按真实路径匹配脚本),推送的 `file` 是该组首次
    登记的拼写,以符号链接拼写登记时同时带 `realFile`(真实路径);登记拼写 / 真实路径与 tab 的 filePath / realPath 任一命中都显示
    (显示、点击判断、随编辑移动同一口径),点它删除整组里该行的会话断点(此前组以链接拼写登记时真实路径 tab 不显示,点击新增后
    红点也不出现、再点删不掉);另一拼写记下的用户断点不随之删除,下次 launch 仍下发(刻意保留:两种拼写各记各的)。
- 新增 renderer IPC(`debug:control` / `debug:setUserBreakpoint` / `debug:evaluate`)都经 safe-handle + zod 校验,
  只作用于发送方窗口拥有的会话(别的窗口的会话与不存在的同一 `DEBUG_SESSION_NOT_FOUND`);用户在自己的窗口操作,不经 agent
  授权弹窗。
- 用户与 agent 同时操作时状态一致:界面只按 main 推的事件刷新(`started` / `stopped` / `continued` / `breakpoints-changed` /
  `terminated`),工具栏动作不做乐观更新。会话 launch 完成即推 `started`,面板与工具栏立刻显示运行中的会话。
- DebugService 新增:`pause`(DAP pause;已停住为无操作,程序未起跑报错)、`removeBreakpoint`(按请求行或校正后行删除,
  下发该 source 剩余集合)、`setUserBreakpoint`。

## 2. 调试控制台

- main 订阅 DAP `output` 事件(telemetry 不收,category 缺省 console),去 ANSI(CSI、OSC / DCS / APC 等字符串序列连同载荷、`ESC ( B` / `ESC 7` 这类带中间字节的序列都整段去掉)、单条超过 16 KiB 按行截断
  (`electron/shared/debug-output-truncate.ts`:每行结尾换行都保留;末行(含整条只有一行,如无换行的 `\r` 进度条)被截短时
  留结尾、行首加 `…`(最新进度在结尾,与 renderer 64K 单行保留尾部同向;第 162 轮 A2 #2:此前留开头,看不到最新进度),
  其余被截短的行留开头、换行前加 `…`;先从尾部收行、再从头部收,
  中间放不下的行以一行 `…` 标出,不静默丢行;VSCode 不设单条上限,刻意差异),按会话写入环形缓冲
  (10000 条 / 2 MiB,丢最旧;seq 从 0 递增不回退),每 50ms 合批推 `output` 事件(会话结束 / 拆除前先推完)。
  agent 的 `debug.read_output` 看到同样的截断结果(工具说明写明标记)。第 161 轮 A1:此前只留开头 16 KiB —— 结尾换行丢失,
  下一条被控制台拼进同一行(`…BBBTHIRD`),同一条里后面的行整行丢失(e2e:真实 js-debug `console.log('B'.repeat(20000))`
  后 `THIRD` 另起一行,`'A'.repeat(20000) + '\nSECOND'` 的 `SECOND` 照样显示)。与 renderer 的 64K 单行保留尾部互不冲突:
  main 单条 ≤ 16 KiB 且保留换行,64K 只在多条未换行输出拼接时起作用。
- 调试视图「调试控制台」页:显示最近 1000 行(更早的提示未显示),stdout 常规色、stderr / 求值失败错误色、console 类别警告色,
  且不只靠颜色:每行左侧 2px 竖条位,stderr / error 实线、console / important 虚线、stdout 透明占位(色觉差异 / 强制颜色下可辨;
  VSCode REPL 只靠颜色,刻意增强);
  新输出到达时若已在底部则跟随;是否跟随只按用户滚动改(同输出面板,见 plugin-output-channel):弹出到 popout 子窗 / 收回主窗时
  scrollTop 归零的 scroll 事件不算,跟随中 → 回到底部(e2e:弹出 / 收回后仍在底部,继续运行后的输出照常跟随)。底部输入框 Enter 求值(DAP evaluate context=repl,停住时在聚焦帧求值,见下「聚焦帧」),输入与结果追加到控制台。
  - 不完整行拼接(VSCode `replModel.ts` `appendOutputToRepl`):上一行同类别且不以换行结尾(求值的输入 / 结果 / 失败行除外)→
    新输出接在它后面,跨 output 事件同样(`process.stdout.write('AA')` 再 `'BB\n'` 显示为一行 `AABB`);拼好后按换行拆成一行一条,
    一次多行的输出照样分行、计入 1000 行上限。空行(`console.log('')`)占一行高(放 `<br>`,复制跨空行保留换行)。只在 renderer 的
    store 拼接:main 环形缓冲与 agent 的 `debug.read_output` 仍是逐个原始事件。刻意差异:不移植 VSCode 的 `collapseIdenticalLines`
    (相同行合并计数);拼接后单行超过 64K 字符只保留尾部、行首加 `…`(VSCode 不设单行上限;`\r` 进度条 / 打点输出永不换行时
    单行不无限变长,界面不卡),截断后的行照样接上后续输出,拼接代价与行长无关(只拆新到的输出)。
  - 输出区不是 live region(`role="log"` 显式 `aria-live="off"`):VSCode 调试控制台的程序输出 / 求值结果都不由读屏自动播报(只在翻
    输入历史时 `aria.status`,同上)。
  - 焦点在输出区时 ⌘A(其它平台 Ctrl+A)只选中输出区内容(不选中整个页面,VSCode 同);求值输入框里照常只全选输入框文本。
  - REPL(VSCode Debug Console):输入框 ↑ / ↓ 翻输入历史(VSCode `navigateHistory`:↑ 上一条、到最早一条停住;↓ 下一条、过了最新
    一条清空;本次启动内各会话共用、最近 100 条、不重复 —— 再次输入已有的条目即移到最新(VSCode `HistoryNavigator(Set)`:
    a、b、a → 历史 [b, a]);读屏播报取出的内容)。只有输入框为空、或内容是刚翻出未改动时 ↑ / ↓ 才翻历史;用户输入 / 改动后
    不翻(草稿不被覆盖,↑ / ↓ 照常移动光标;VSCode `repl.ts` `onDidChangeModelContent` → `setHistoryNavigationEnablement(值为空)`,
    `navigateHistory` 后置 true)。
  - 切到调用栈等其它页签再切回控制台:同一会话保留切走前的滚动位置与是否跟随(原在底部 → 切回在底部并继续跟随;上翻过 → 停在
    原位置、新输出不拽到底;VSCode REPL 是独立视图,`refreshReplElements` 只在原本位于底部时滚到底)。这份状态记在面板外
    (`DebugPanel.tsx` 的 `debugViewMemory`),调试视图收起 / 重开后同样恢复;同一停内求值结果树的展开状态同变量树一样保留
    (见 51-debug-breakpoint-ui「切页签 / 面板重开」;第 301 轮 B 组)。
  - 滚回底部恢复跟随按用户滚动输入(滚轮 / 按键)时的内容高度判断:滚到那时的底部即算在底部、恢复跟随并滚到新底部
    (VSCode `repl.ts` `onDidChangeContentHeight` 按内容变化前的高度 `previousTreeScrollHeight` 判断最后一行是否可见)。持续有输出时
    键盘 End / PageDown 是平滑滚动、目标是按键时的底部,途中新行加入,停下时离新底部还差几行,也恢复跟随(e2e:每秒 20 行时上滚
    再按 End,三次都恢复跟随;第 318 轮 B 组)。
  - 显示的会话变了(新会话开始 / 切到另一会话)→ 跟随并滚到末尾,不沿用上一会话的「已停止跟随」与滚动位置(VSCode `repl.ts`
    `selectSession` 后 `revealLastElement`);会话结束后仍显示其控制台不算换会话(e2e:A 上滚停止跟随、切页签再切回仍保留 →
    断开 A 启动 B → B 的输出跟随到末尾;第 318 轮 B 组)。
  - 只有此前没显示过的会话才跟随到末尾;切回显示过的会话恢复它的滚动位置与跟随状态(按会话记在 `debugViewMemory`,留最近
    16 个)。显示的会话按「已停下优先」自动选:两个会话时对较早的会话 A 单步,A 先 continued(临时显示最近的会话 B)再停下切回
    A —— VSCode 单步期间焦点会话不变、不 reveal,这里切回 A 保持原位不拉到末尾(e2e:A 停在断点、B 每秒 20 行输出,A 的控制台
    滚到顶 → 对 A 单步三次仍在顶部、不跟随;第 319 轮 A1)。
  - 指针按下(拖滚动条)不记内容高度,只按当前底部判断(同输出面板):按住期间输出增长,随后小幅上移不恢复跟随(第 319 轮 A1)。
  - 往上滚的输入(输出区本身聚焦时按 ↑ / PageUp / Home、向上滚轮)立即停止跟随、不记内容高度(同输出面板 `lockOrRelease`):
    键盘平滑滚动尚未出 scroll 事件时新行就到了,不再被拉回底部;程序滚到底的 scroll 回声也不据此恢复跟随。结果树节点上的
    ↑ / Home 只移动焦点,reveal 真的滚动时才按位置判定(e2e:每 5ms 一行时 PageUp 五次都停止跟随;第 322 轮 A1)。
  - 不跟随时参照行上方的布局变化由控制台自己保持正在看的内容(代替关掉的滚动锚定,见下条):参照行在每次可量的提交、滚动、
    尺寸变化后重记(连同输出区宽度);宽度变了(拖分隔条调宽窄致折行变化,尺寸观察者当下处理,scroll 事件 / 新输出先量到新布局
    时同样先补偿)、停止序号变了(继续运行后结果树收成纯文本)才按参照行位移补偿。新输出只在顶部确实丢了行(首行变了)时补偿
    —— 1000 行以内没丢行时不按过时的参照行「补偿」(e2e:300 行长行、上滚停止跟随、拖分隔条调窄 100px 视口顶部那行不变,
    再上滚 300px 后下一行输出视口不动;修复前跳约 2 万 px;第 323 轮 A1)。
  - 视口高度变了同样按参照行保持:界面缩放(⌘- / ⌘=)时视口高度变、宽度几乎不变,关掉滚动锚定后浏览器会自行改 scrollTop,
    参照行连同当时的 scrollTop 记下,恢复到「当时的 scrollTop + 参照行位移」。宽高都没变的内容高度变化(结果树展开)仍不补偿。
    焦点在输出区时带 ⌘ / ⌃ 的非导航键(⌘- / ⌘= / ⌘A 等)不算用户滚动输入(否则缩放后的保持被当成用户正在滚动而跳过)
    (e2e:300 行长行、上滚停止跟随,焦点在输出区按 ⌘- / ⌘= / ⌘= 视口顶部那行不变;修复前跳约 60 行;第 324 轮 A1)。
  - 切页签 / 收起再展开调试视图(控制台重挂)、切回显示过的会话时,按记下的参照行恢复,而不是同一像素 scrollTop:隐藏期间满
    1000 行后顶部丢了行,同一像素位置已是别的内容;参照行都已被丢弃才退回像素位置;跟随时仍滚到底。视图状态在每次重记参照行时
    一并更新(按当前显示的会话记,尺寸观察者回调不按建立时的会话记)(e2e:满 1000 行后每 50ms 一行,上滚停止跟随,收起「运行和
    调试」1.5 秒再展开,视口顶部那行不变;修复前错开约 40 行;第 324 轮 A1)。同组切到别的面板再切回(dockview 只卸下内容 DOM、
    控制台不重挂)同样:隐藏期间(量不到布局)不补偿、不重记参照行,重新可量后第一次(keepScrollWhileHidden 按像素写回引起的
    scroll 事件或下一次提交)按隐藏前的参照行校正,不按错开后的像素位置重记(同输出面板 wasHidden)(e2e:同上,点活动栏「搜索」
    1.5 秒再切回「运行和调试」,视口顶部那行不变;修复前错开约 29 行且不恢复;第 325 轮 A1)。
  - 满 `DEBUG_VIEW_OUTPUT_ENTRIES_MAX` 行后每来一行从顶部丢一行:关掉浏览器滚动锚定(`overflow-anchor: none`,否则它在 End 平滑
    滚动途中不断回调 scrollTop,停下时到不了底部),由控制台按参照行(视口顶部那行 / 最后一行)的位移自己补偿 —— 不跟随且用户
    没在滚动时正在看的内容不动,用户正在滚动时不补偿,End 能滚到底部恢复跟随(同输出面板;e2e:满 1000 行后每 50ms 一行,上滚
    400px 不被拉远、内容不动,按 End 五次都恢复跟随;第 322 轮 A1)。
  - 求值结果是对象(evaluate 回 `variables_reference > 0`)→ 结果行是可展开的树节点(同变量树:点击 / Enter / → 展开,子变量经
    `debug:getVariables` 懒加载,同一停内缓存)。reference 只在求值时的那一停有效:继续运行 / 下一停后该行退回纯文本。
    结果树里只有可展开项是手形光标,叶子行是箭头(VSCode REPL 树 `mouseSupport: false`,`repl.css` 只给
    `.monaco-tl-twistie.collapsible + .monaco-tl-contents` `cursor: pointer`;变量视图每行手形)。键盘移动焦点后的最小 reveal 同变量树
    与横向裁切同变量树(见 51-debug-breakpoint-ui);控制台跟随底部时这一滚动算用户滚动(按键在输出区捕获阶段记下),不被拉回底部。
  - 求值之后重新取变量(VSCode `debugSession.addReplExpression` 求值后(成败都)`viewModel.updateViews()`,变量视图重新取;第 281 轮
    B 组:此前 `o.n = 42` 后变量页仍显示旧值):仍停在发起求值的那一停时,已加载的作用域重新取首页、取回后整体替换缓存(变量页显示新值,
    不闪「加载」);作用域下对象子变量的缓存丢弃,仍展开着的对象变量(含求值返回前才展开的)随即重新取子变量首页(VSCode
    `updateViews` 保留展开状态并重取已展开节点的子项;第 282 轮 A1:此前一直停在「Loading」);重取后变成基本类型(reference 0)的
    不再展开、不取子变量,之后又变回对象也不自动展开(VSCode 不保留不可展开节点的展开状态;第 283 轮 A1);变量树记住的焦点节点重取后不存在了 → 回退到
    最近仍存在的祖先(都不在则第一个节点),树仍可 Tab 进入(第 284 轮 A1);重取期间子变量暂时卸载、取回后仍在 → Tab 仍回到该子变量(第 285 轮 A1);「加载更多」取过的后续页重取后只剩首页
    (刻意简化,可再点「加载更多」);控制台求值结果树及其已展开子孙的缓存保留(VSCode REPL 已有的结果
    不重新求值)。求值返回前已继续运行 / 进入下一停 → 不重取(`debug-console.spec.tsx`;e2e「控制台 o.n = 42 后变量页显示新值」
    「求值返回前展开的对象变量,返回后显示子变量」)。
  - 展开对象变量时取子变量失败(已提示)→ 节点收起,不一直停在「Loading」(VSCode `ExpressionContainer.fetchVariables` 失败时子项位置
    显示错误、不转圈);再展开即重试(`debug-console.spec.tsx`)。
    刻意差异:作用域列表本身不重取(VSCode `forgetScopes`;js-debug 同一停内作用域 reference 不变)。注:V8 暂停时局部作用域里
    栈分配的基本类型(如参数 `x`)是快照,`x = 42` 后重新取仍报旧值(VSCode 发同样的 DAP 请求,同样如此);对象属性 / 闭包捕获的变量
    重新取即见新值。
  - 控制台工具栏「清除控制台」按钮(清当前会话的控制台,会话已结束时清保留的那份);mac 上焦点在控制台里时 ⌘K 同样清除
    (VSCode `workbench.debug.panel.action.clearReplAction`:mac ⌘K when focusedView=REPL,其它平台无默认键)—— 就地处理并拦下,
    不落到全局分发表里的终端 ⌘K「清除终端」。刻意简化:该键不进命令注册表(不可改绑)。清除后焦点交给求值输入框(VSCode
    `repl.ts` clearRepl 最后 `replInput.focus()`;按钮随清除禁用,焦点不能留在它上面落到 body);会话已结束、没有输入框 → 输出区。
  会话结束后保留该会话的控制台(标「已结束」),直到下一个会话开始;运行中已有的「更早的输出未显示」提示随之保留(结束后才到达的
  输出使其超出上限同样提示),清除后去掉。重载后 subscribe 快照带最近的输出。
  - 结束后才到达的输出照样显示(VSCode `raw.onDidOutput` 不看会话状态):js-debug 程序抛错崩溃时 child 先 `terminated`,
    父连接随后才发崩溃的 stderr(`Error: …` 与栈)。main 在会话拆除(disconnect / 关窗 / teardown)前继续推 `output`,
    renderer 追加到保留的控制台;结束前没有任何输出的会话,迟到的输出同样建立保留的控制台。新会话开始后旧会话的输出不再收。
  - 求值 / 其它 DAP 请求失败的文案照 VSCode `RawDebugSession.handleErrorResponse`:优先响应 `body.error.format`(按
    `variables` 代入 `{name}`),没有再用 `message`,都没有才是「DAP request N failed」—— js-debug 求值失败只回 `body.error`,
    如 `nonexistent_var` → `Uncaught ReferenceError: nonexistent_var is not defined`。MCP 工具的错误文案同一来源。
- MCP 工具 `debug.read_output`(同其它 `debug.*`:须本调用方创建的会话、debug 授权域):`since_seq`(默认 0)起读,
  `max_bytes`(默认 64 KiB,上限 1 MiB;至少返回一条)。返回 `entries[{seq, category, output}]`、`next_seq`、
  `truncated`(since_seq 之后有输出已被丢弃)、`has_more`。首条单独超过 `max_bytes` 且调用方传了 `since_offset`(首次传 0)时
  只返回它的前 `max_bytes` 字节(不切开字符,至少一个字符),没读完时 `next_seq` 留在这一条、另给 `next_offset`(UTF-8 字节)、
  `has_more=true`;下次把 `next_offset` 作为 `since_offset` 传回,从剩余处接着读,各段拼回原条内容;恰好读到该条末尾时不再给
  `next_offset`、`next_seq` 前进到下一条、`has_more` 按缓冲实际(第 163 轮 A1 #3:此前兜底取一个字符恰好取完时仍给指向末尾的
  `next_offset` 与 `has_more=true`)。第 162 轮 A2 #1:此前截短后直接越过该条,剩余部分永远读不到、`has_more` 可能为 false。
  `since_offset` 没有缺省值:不传(不认识分段续读的旧调用方)时,超限的首条截短到 `max_bytes` 并以 `…` 结尾、`next_seq` 越过该条
  (第 163 轮 A1 #4:此前 `next_seq` 停在同一条,只按 `next_seq` 续读的旧调用方原地死循环);`…` 前至少留一个完整字符,`max_bytes`
  容不下「一个字符 + `…`」时略超(第 164 轮 A2 #4:此前 `max_bytes ≤ 3` 时只返回 `…`、该条内容一个字也没有就被越过)。
  `max_bytes` 的工具说明按传 / 不传 `since_offset` 两种情况分别描述。`since_offset` 只作用于 `since_seq`
  那一条;已读完该条的偏移跳过该条。程序结束后、disconnect 之前仍可读。

## 3. 停下时自动定位

- 每一停(经 `stopped` 事件实时到达的;subscribe 快照恢复的不算)等首帧位置到达后按**来源**处理:
  - **用户自己的调试操作**引起的(`lastLiveStop.byUser`,取自 `stopped` 事件的 `byUser`):归因在 main —— `debug:control`
    带来源(`byUser`:本窗口调试工具栏 / F5 F6 F10 F11 ⇧F11 为 true,插件执行的为 false;agent 经 MCP 的不带),DebugService
    按发给 adapter 的顺序记下上一停之后发出的 继续 / 暂停 / 单步(发送前同步登记,失败的移除),呈现下一停时由**最后一次**定来源并清空,
    会话结束随会话丢弃。由此:连按两次 F10 第二次失败 → 第一次的停下仍算用户的;用户 F5 后插件 / agent 再单步或暂停成功 →
    这一停算它们的(插件这次失败则仍算用户的);停下先于失败应答 → 迟到的失败不改已发出的归因;第一停在渲染端处理前第二次 F10
    已发出(按住自动重复 / 界面线程忙)→ main 在第一停之后才收到它,只归给第二停,两停都算用户的。照 VSCode(`debug.focusEditorOnBreak` 默认 true,
    `StackFrame.openInEditor` 在活动组打开)以预览方式在活动编辑器组打开该文件、该行滚到中间,**焦点进编辑器**;编辑器在另一窗口
    (调试视图在 popout 子窗时按 F10)→ 激活编辑器所在窗口;本应用没有任何窗口获焦(用户在别的应用里)→ 抢到前台激活主窗
    (VSCode `debug.focusWindowOnBreak` 默认 true,`FocusMode.Force`)。详见 `popout-picker` README 第 5 条。
  - 第三方插件执行的调试命令(`app.commands.execute('workbench.action.debug.stepOver')` 等,程序来源、在 `withoutWindowActivation`
    里)不算用户操作,按下面「其它」处理
  - **其它**(agent 经 MCP 驱动、插件执行调试命令、程序自己撞上断点):不抢焦点、不激活任何窗口(刻意差异:VSCode `focusWindowOnBreak` 不分来源),
    且**不换下 / 盖住焦点所在的面板或编辑器**(刻意差异:VSCode 的终端
    在独立面板区,打开停止位置盖不住它;这里终端与编辑器可在同一 dock 组):
    - 在活动编辑器组打开不会盖住焦点所在面板(焦点不在 dock 面板里,或焦点面板在另一个 dock 组)→ 照旧在活动组打开(不抢焦点);
    - 会盖住(焦点就在活动编辑器组里 —— 换 tab 会换下正在打的文件、同文件会挪光标;或焦点面板与活动编辑器组同在一个 dock 组 ——
      激活编辑器面板会盖住终端;或编辑器面板已被关掉)→ 改投另一个**正在显示、且不与焦点面板同组**的编辑器组,后台打开
      (`OpenFileOptions.requestFocus:false`:不换活动编辑器组、不激活 dock 面板、不计入用户激活代际)并把该行滚到中间;
      没有这样的组 → **不打开**(执行行装饰在已打开的视图里照常更新,调试视图照常显示调用栈)。
    - 打开期间焦点被挪到 body / 编辑器 → 还给原来的元素;原元素已被卸载、焦点落在 body → 交给活动编辑器,按键不落空。
    - 「焦点」取**获焦窗口**(主窗或 popout 子窗,VSCode `dom.getActiveDocument`;都不获焦 → 主窗)的焦点元素,下面调试视图的
      `keepFocusedVisible` 同。用户在子窗编辑器里打字时主窗 `activeElement` 只是残留(常为 body),按它判断会把停止位置打开进子窗
      正在打字的组并把焦点交给它(e2e:子窗 lib.js 打字中 agent 单步停下 → lib.js 不被换下、继续打字进 lib.js)。
  - 已知局限:adapter 收到请求与发出停下的先后以 main 发送请求 / 收到停下的先后近似(请求已写出、adapter 却先停下再处理它时,
    这次请求归给这一停;它若随后成功引起下一停,下一停不算用户的)。
- 因断点停下(reason=breakpoint)时显示调试视图(VSCode `debug.openDebug` 默认 `openOnDebugBreak`):没有 → 在侧栏新建
  (不换活动组),有但被同组别的 tab 盖住 → 切到它(不激活该组)。非用户引起的停下:要切到 / 新建进的组正是焦点所在面板的组
  (如用户正在侧栏资源管理器里操作)→ 不做(`keepFocusedVisible`)。
- 调试视图是侧栏型面板(同搜索,VSCode 调试视图在侧栏):⇧⌘D / 自动打开都落在侧栏组(已有侧栏组 → 作为 tab 加进去,否则主窗
  网格最左侧),不和编辑器在同一组 —— 点调用栈帧打开文件时调试视图不会被盖住。
- 多次快速停下只定位最新一停:旧停的栈帧到达时已不是当前停点即跳过;继续运行后到达的不定位。

## 4. 断点随文本移动 / 文件删除(`breakpoint-tracking.spec.tsx`、`debug-service-user-controls.spec.ts`、`file-changes-wiring.spec.ts`)

对照 VSCode `breakpointEditorContribution.ts`(`createBreakpointDecorations` / `onModelDecorationsChanged`)与 `debugService.ts`
(`updateBreakpoints(uri, data, sendOnResourceSaved=true)` / `onFileChanges`)。

- 编辑时断点随文本移动:断点的位置是该行首个非空白字符(空白行为行首),`NeverGrowsWhenTypingAtEdges` —— 在它前面插入(含在行首、
  缩进之前回车)把断点推后;它所在的内容被删(删掉整行)→ 落到删除处所在的行;两个断点落到同一行只留一个(`sortAndDeDup`)。
  替换(粘贴盖住选中的几行、全选粘贴)里的断点：距替换段首不超过「删除与插入长度较小者」的保持原偏移(VSCode intervalTree
  nodeAcceptEdit commonLength),其余落到插入末尾 —— 全选粘贴改过一处的同一份代码，断点都留在原行(此前全挤到末行、去重后只剩一个)。
  例:在第 5 行 `add(2, 3);` 设断点,文首插入 3 行 → 断点在第 8 行(仍是 `add(2, 3);`),之后 launch 停在 `add(2, 3);`。
- 用户断点(窗口级)与本窗口各会话的断点(红点显示的就是它们,含 agent 设的)一起移动:renderer 就地改行,并经
  `debug:moveUserBreakpoints`(`{file, moves:[{from,to}]}`)告知 main。main:用户断点即时改行;会话里该 source 的断点按显示的行
  (adapter 校正后的行)匹配、改行并丢掉旧的校正结果,**等文件保存**(main 目录监视收到该文件的变化)才以 `sourceModified: true`
  下发给 adapter 并推 `breakpoints-changed`(adapter 读的是磁盘上的文件)。
- 只移动一次:由发起编辑的那个编辑器视图做(同一文件开在多个编辑器组时,别的组套用的同一修改不再移动);磁盘重载 / 还原
  (`reloadEpoch` 递增)按新旧内容的差异(与各视图套用重载的同一份 `documentChanges`)在 store 里移动一次,各视图随后套用重载时不各自
  再移。多个窗口各有各的用户断点,互不回写。
- 与 main 对齐:main 不为移动推 `user-breakpoints-changed`(发起方已改好),返回处理完后的完整列表;移动请求在途时到达的
  `user-breakpoints-changed` 是 main 处理它之前的状态,不覆盖本地,最后一个请求的应答为准。
- 同一文件开在多个编辑器组:每组的视图都显示红点 / 执行行,在任一组点 gutter 都能切换(此前只有最近挂载的那个视图有)。
- 文件删除 / 改名(含所在目录被删 / 改名):用户断点删除并推 `user-breakpoints-changed`,改回原名 / 重建同名文件时不再出现
  (VSCode `onFileChanges` 对 DELETED `removeBreakpoints`)。判定:变化涉及的文件 realpath 报 ENOENT / ENOTDIR;其它错误(无权限等)
  不删。大小写不敏感的文件系统(macOS / Windows 默认)上**只改大小写**的改名(`app.js` → `App.js`,或所在目录 `src` → `Src`)旧拼写
  仍能 realpath:只有变化事件的文件名里同时有该项的原拼写和只差大小写的另一拼写(改名报出旧名与新名;macOS FSEvents 实测同批报
  两者)时,再看变化的目录里该项是否还按原拼写存在(只差 Unicode 规范化形式不算不同;读不了目录不判定),不在 → 同样删
  (否则断点留在旧拼写上:新拼写的编辑器里看不见、删不掉,launch 仍会停)。之后在新拼写上设 / 删照常。同一事件里多个断点共用
  一次目录读取。事件报两种拼写但目录里原拼写仍在(大小写敏感卷上 `app.js` 与 `App.js` 并存)或读不了目录 → 不删。
- 断点拼写**本来就**和磁盘大小写不同(经堆栈帧 / 终端链接打开的 `src/app.js`,磁盘是 `src/App.js`):目录级变化(同刻超过
  `DIR_CHANGED_FILES_MAX` 项 / 平台不给文件名 / 根目录事件)、按任一拼写保存(含经该拼写的临时文件 + rename 原子写)都不删断点。
- 保存冲突对比面板(`ConflictDiffPanel`)里改「你的版本」同样让断点随文本移动,只移动一次(由该面板的视图做;各编辑器视图随后按
  内容同步时不再移动)。
- 刻意差异 / 局限:
  - 文件变化来自 main 现有的目录监视(打开有 tab 时的工作区根、可见的工作区外文件所在目录、资源管理器展开的目录;Linux 根 watcher
    不递归),不像 VSCode 始终监视整个工作区:没被监视的位置上的删除不会删断点,保存后的下发也要等到有变化事件。
  - 删除清掉用户断点,并从本窗口同一根下的存活会话里删掉它们(同 gutter 取消断点;adapter 收到不含该行的 `setBreakpoints`,
    此前 adapter 里仍在、程序照样停);会话里 agent 设在该文件上的其它断点不动(会话归 agent 控制)。
  - 只改大小写的改名若落在目录级事件里(同刻超过 `DIR_CHANGED_FILES_MAX` 项等)或旧名 / 新名分在两批事件,看不出是改名 → 断点
    留在旧拼写上(与改名前一样);宁可留下也不误删拼写本来就不同的断点。
  - 从未在编辑器里挂载过的 tab(启动恢复后一直在后台)磁盘重载时同样按差异移动;没有任何代码编辑器加载过时不移动(VSCode 未解析的
    编辑器同样没有 text model)。

- 聚焦帧(边界审计第 102 / 104 轮):一停的定位 / 变量 / 控制台求值按**第一个有可用源码、没被淡化的帧**(VSCode `Thread.getTopStackFrame`):跳过标签帧、
  无源码的帧、被淡化的帧(帧提示 `subtle`;帧没给提示时看源码的 `deemphasize`,main 经 `source_deemphasized` 带出)与 node 内部帧(`<node_internals>/…`);
  没有则首帧。`<eval>/VM1` 这类没淡化的帧照常聚焦。未移植:停因是 breakpoint / step 时 VSCode 不跳过被淡化的帧。停在 node 内部帧(暂停、内部抛出的异常)时此前按首帧:编辑器不定位、会话头显示内部路径、变量是内部帧的。main 与
  renderer 共用 `focusedStackFrame`(`electron/shared/debug-view-channels.ts`)。规范:`51-debug-breakpoint-ui/debug-view-get-stack.spec.ts`、`debug-store.spec.ts`。

- launch 时下发用户断点与 gutter 的增删 / 移动走同一条链(边界审计第 119 轮;第 120 轮改为每个断点一个链任务、任务内按当时的列表取下一个未下发的 —— gutter 操作可插在两个断点之间,下发途中因文件被删而移除的断点也不再下发;下发期间会话已结束(adapter 断开 / 被 disconnect)→ launch 报错、拆除会话、不推 started):下发期间删掉 / 移动的断点排在其后再同步给新会话(此前在链外遍历发起时的拷贝,刚删掉的断点仍被设进新会话)。

- 断点随文本移动:只并入**本根**会话的校正结果(边界审计第 121 轮)。换文件夹后仍在运行的旧根会话照常跟着文本移动,但它校正过的断点不并入当前根的用户断点(此前当前根丢一条)。

- 断点随文本移动按根各算一遍(边界审计第 122 轮):当前根那一组,以及换文件夹后仍有存活会话的旧根那一组(各自只并入本根会话的校正结果)—— 切回旧根后红点与用户断点一致。没有存活会话的旧根暂存组不跟随(关着的工作区不监视)。

- 求值在途时会话结束:结果 / 错误行追加到保留的控制台(边界审计第 123 轮;同结束后才到达的输出,此前丢弃、输入行之后什么都没有)。新会话已开始 → 丢弃。

- 会话已结束后迟到的 `startDebugging`:拒绝,不建 child、不发 launch(边界审计第 125 轮)。

- **会话断点随文本改行后推快照(边界审计第 212 轮)**:断点随编辑移动的请求在途时,main 此前发出的会话 `breakpoints-changed`(移动前的行号)才送达,renderer 据它整组替换、红点回到旧行;main 改完会话断点的行就推该 source 的完整集合(排在那条旧回报之后,renderer 以它为准),否则直到保存都停在旧行(`debug-service-user-controls.spec.ts`「会话断点随文本改行后推送该文件的会话断点集合」)。

- **改行推送保留未绑定状态(边界审计第 213 轮)**:会话断点随文本改行时 adapter 的回报跟着改到新行(id 不沿用),未绑定的仍是未验证、提示保留,不因改行推送变成实心红点(`debug-service-user-controls.spec.ts`「未绑定的会话断点随文本改行后推送里仍是未验证」)。
- **gutter 新增在途时编辑(边界审计第 213 轮)**:点 gutter 新增断点、main 还没推回 `user-breakpoints-changed` 时编辑,在途的新增也算进随编辑移动的行(行号随本地移动更新),main 先加后移,断点落在那行代码的新行号上(`breakpoint-added-then-edited-before-push.spec.tsx`)。
- **新增已应答、移动还在途时再编辑(边界审计第 214 轮)**:gutter 新增应答时若还有随编辑的移动在途(其间 main 的推送不写入本地),在途新增留到移动全部应答(以应答列表为准)再去掉,其间的再次编辑仍让它跟着那行代码走(`breakpoint-added-then-edited-twice-before-move-reply.spec.tsx`)。
- `debug-scope-loaded-during-evaluate-refresh.spec.tsx`(边界审计第 223 轮):控制台求值后的变量重取在途时用户展开的作用域,重取写回后照留
  (此前缓存整体换成「重取前已加载的作用域 + 控制台结果树」,刚展开的变回「加载」按钮)。
- `debug-variables-stale-after-evaluate-refresh.spec.ts`(边界审计第 224 轮):变量代际 —— 每次控制台求值加一;之前发出的变量请求取回时
  不写进缓存(首页按新值重取一次,追加页丢弃),求值后的重取被更新的求值取代时不写回(最新优先)。此前求值前在途的作用域加载把旧值留在
  变量页直到下一停(bc1f83577 还把它当「重取期间加载」照留),两次求值重叠时晚到的旧重取覆盖新值。
- `debug-variables-refresh-discarded-by-other-session-evaluate.spec.ts`(边界审计第 225 轮):变量代际按会话记 —— 另一个会话求值不作废本会话的
  重取 / 加载(e42ae03ad 的全局代际让 s2 求值丢掉 s1 求值后的重取,s1 一直显示旧值)。
