# topic-51 debug breakpoint UI

本主题覆盖调试状态在 renderer 的可视化契约:

- `debug.store` 的断点按文件路径匹配到 CodeMirror tab 后,显示在独立 debug gutter。gutter 从左到右:断点列 → 行号 → 折叠控件
  (第 310 轮 B1;VSCode glyph margin → 行号 → 折叠,此前断点列在折叠右侧紧贴正文)。断点列用 `Prec.high` 排到 basicSetup 的
  行号 / 折叠之前,与扩展排列顺序无关(`decorations.spec.tsx`)。
- 最近 `stopped` 的 active session 位置按文件路径匹配到 CodeMirror tab 后,显示 exec-line。其它同时停下的会话的停止位置(各自顶帧)
  同样整行黄底,但不画 gutter 箭头(VSCode `callStackEditorContribution`:所有会话已停下线程的顶帧都加 `TOP_STACK_FRAME_DECORATION`,
  `TOP_STACK_FRAME_MARGIN` 只给聚焦的会话;第 281 轮 B 组:此前只画当前会话的);该会话继续 / 结束后随之清掉(`sync.spec.tsx`;e2e
  「两个会话同时停下」)。
- exec-line 的样子对齐 VSCode:整行黄底(`editor.stackFrameHighlightBackground`,`--md-debug-exec-line`,light / dark 各一值,与断点红色区分)+ 断点 gutter 里的黄色右指箭头(`--md-debug-exec-marker`,与断点红点同在一行时叠在其上);光标停在执行行上时编辑器当前行(`.cm-activeLine`)背景不盖住黄底:黄底是 background-color 基底层,当前行是叠在其上的 background-image 覆盖层(`decorations.spec.tsx`、code-editor-theme)。只管显示,停下时不自动打开 / 滚动到该文件。
- 路径匹配使用 `path-cross.pathEquals`,包含 Windows 大小写折叠语义。
- Markdown/Milkdown tab 不显示 debug 装饰,避免编辑/预览模式混入 CodeMirror 断点 UI。
- `continued`、`terminated`、session 消失、tab 关闭或关窗时必须清理旧 exec-line 与断点,防止陈旧装饰。
- debuggee 自然结束(DAP `terminated` / `exited`,含所有 child 都结束)时 main 立即向 renderer 发 `terminated`(只发一次;停住时被 kill、adapter 未先发 `continued` 也同样清掉停点),renderer 移除该会话(面板消失、执行行与红点清掉),不必等 disconnect / 关窗 / 名额满回收。MCP 侧会话仍保留到 teardown(`debug_list_sessions` 显示 `terminated`);`subscribe` 快照不含已结束会话(重载前后一致),之后不再推它的 `breakpoints-changed`(不把已移除的会话重新建出来);teardown 时再发的 `terminated` 对 renderer 是幂等空操作。
- Debug panel 使用 `@/design` 组件与 renderer i18n catalog,不写硬编码可见文案。空态(无会话 / 无栈帧 / 无变量 / 无断点)用
  design `EmptyState`(与 Output 面板同一空态);视图切换用 design `Tabs`(选中样式同设置页导航)。无会话空态给下一步:说明
  「调试会话由 Agent 通过 MCP 调试工具启动」+「复制 MCP 配置」按钮(与状态栏同一 `useCopyMcpConfig`:同一动作、同样的已复制 / 复制失败反馈与 live region)。
  空态根是 `role=region`(名称 = 「无调试会话」)、`tabIndex=-1`、`data-panel-empty-focus-root`:打开 / 显示面板(⇧⌘D、活动栏)、
  F6 回到 dock 时焦点落在它(`panel-focus` 优先于其中的按钮),不落「复制 MCP 配置」(再按 Enter 会覆盖剪贴板),Tab 再进按钮
  (VSCode `viewPane.ts` ViewWelcomeController.focus 聚焦欢迎区容器;VSCode 容器 tabIndex=0,本项目同空编辑器组 / 欢迎页只经脚本聚焦)。
- 会话标题显示会话名(VSCode 调用栈 / 调试工具栏同):main 在 `breakpoints-changed` / `stopped` 事件与 `subscribe` 快照里带
  `label`(launch 的 `name`,未给则被调试程序的文件名),`debug.store` 记为 `label`(之后不带 label 的事件不清掉;非字符串忽略);
  缺省时回退内部 sessionId。
- 源码位置(停点行、栈帧、断点)以「文件名:行号」为主,父目录弱化放其后并从前截断(design `TruncateStart`,保留靠近文件的
  目录),完整「路径:行号」在 title;路径未知显示「未知:行号」。
- 打不开的栈帧(无源码 / 非绝对路径的内部伪路径,VSCode 调用栈给这类帧加 `.disabled` 弱化)不是按钮:非交互元素 + 斜体 + 名称
  fg-muted,不叠透明度(禁用按钮 opacity 0.5 曾把路径压到 2.34:1),完整「路径:行号」仍在 title(`debug-panel.spec.tsx`)。
- 标签帧(第 349 轮 B 组):DAP 帧 `presentationHint` 由 main 透传为 `presentation_hint`(只收规范取值 `normal` / `label` / `subtle`,
  其它值或非字符串不带该字段;MCP `debug.stack` 输出同一数据,只多一个可选字段),`debug.store` 保留(`debug-service.spec.ts`、
  `debug-store.spec.ts`)。`label` 帧(js-debug 的异步分隔 `await` / `Timeout`,无源码、行 0)照 VSCode callStackView
  `.stack-frame.label`(居中斜体、隐藏文件名与行号、不打开源码)画成分隔行:`role="separator"` + `aria-label` = 帧名,不可聚焦、
  不在 Tab 序列、不带位置「未知:0」与 `#id` 徽章(此前当普通帧卡片显示);`subtle` / `normal` 帧照常(VSCode 把 `isFrameDeemphasized` 的帧
  加 `.disabled` 并把连续的折叠进「显示更多」—— 折叠属功能缺口,未做)(`debug-panel.spec.tsx`;e2e `debug-breakpoint-ui.spec.ts`「异步分隔标签帧」)。
- `breakpoints-changed` 事件携带该 source(`file`)的完整断点集合(adapter 校正后的行号),`debug.store` 整组替换该文件的记录、其它文件保留:同文件多个断点同时显示,同一逻辑断点被重新校正到别的行时不留旧红点。
- Debug 面板「断点」页按文件名、行、列排序(VSCode debugModel `sortAndDeDup`:basename `localeCompare`;同名不同目录再按完整路径,同一文件的断点连在一起),不按推送 / 设置的先后(`debug-panel.spec.tsx`)。
- adapter 在同一连接上把旧断点的 id 再分给新断点(真实 js-debug:child 初始化阶段与之后的 `setBreakpoints` 各用一份 id 计数器,会话中新加的断点拿到已有断点的 id,同一响应里两项同 id):该 id 只归最近分到它的记录(js-debug 内部 `_byDapId` 同样以最新为准),`breakpoint` changed 事件 / `hitBreakpointIds` 不再落到旧记录 —— 此前第 6 行断点被报成新断点的校正行(第 9 行)、与之去重后从 gutter / 断点页消失且点不掉(`debug-service.spec.ts`;e2e「adapter 重用断点 id」)。
- 未验证的断点(VSCode `getBreakpointMessageAndIcon`:调试进行中 && `!verified`):
  - main 聚合各连接的回报时,都未验证也优先存活 child 的回报(VSCode 按聚焦的 child 会话显示;js-debug 父连接的提示是未本地化的键
    `breakpoint.provisionalBreakpoint`),没有存活 child 的回报才用父连接的(`debug-service.spec.ts`)。
  - Debug 面板「断点」页:显示 adapter 的提示;没有提示或提示形如 `a.b` 的消息键 → 显示本地化的「未验证的断点」
    (`panels.debug.breakpoint.unverified`,VSCode `unverifiedBreakpoint` 的 zh / ko 语言包译文)(`debug-panel.spec.tsx`)。
  - 编辑器 gutter:调试进行中未验证的断点画灰色空心圆(VSCode `debug-breakpoint-unverified`,`--md-debug-breakpoint-unverified`:
    VSCode `debugIcon.breakpointUnverifiedForeground` #848484,light / hcLight 加深到 #767676 保证对 surface 阶梯 ≥ 3),
    `title` / `aria-label`「未验证的断点」;任一会话在该行已验证即实心红点;没有会话时用户断点照常实心(`breakpoint-gutter.spec.tsx`)。
    刻意简化:gutter 的提示固定为「未验证的断点」,不带 adapter 的逐条提示(VSCode 悬停显示该条提示)。
- Debug 事件同步(`startDebugStoreSync`)在 renderer 启动入口(`main-app` 的 `init()`,首次渲染前)开始,不依赖 Debug 面板挂载;重复调用幂等(只订阅一次);Debug 面板自身不再调用。main 按 owner window 只把事件发给本窗口。
- renderer 重载(Cmd+R)后恢复现有调试会话:`subscribe` 返回本窗口(按 owner window 过滤)会话的快照 —— 当前停点(stopSeq / reason;栈帧由 main 按当前停点的线程取)、按 source 的完整断点集合(每会话断点总数封顶 `DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX`,超限**最新优先**:文件按最后一次发事件先后排列,保留最近的;main 快照、renderer 事件累计 / 快照校验 / 快照与事件合并共用 `capGroupsNewestFirst`)。`debug.store` 据此初始化并拉取停点的栈帧 / 作用域,之后事件照常增量;快照送达前已收到事件的会话以事件为准(不改停点、只补缺的 source,补入的排在前,与 main 顺序一致),已结束的会话不复活。
- 拉取失败不静默(`fetch-failure-feedback.spec.tsx`):停下后取栈 / 作用域失败(`ok:false` 或 reject)按错误码本地化提示,但仅当会话仍停在发起拉取的那一停(`stopSeq` 未变)—— continue 或进入下一停后迟到的旧失败不提示;用户点「加载作用域」取变量失败同样提示、按钮恢复可点;所有失败路径都不产生未处理 rejection。
- 变量分页(`debug-view-get-variables.spec.ts`、`debug-store.spec.ts`、`debug-panel.spec.tsx`):`debug:getVariables` 收可选 `start`(非负整数,同 MCP `debug.variables` 的 `start`),每页条数仍走 `DEBUG_VARIABLE_COUNT_DEFAULT`,满页回 `truncated` + `next_start`。`debug.store` 按 reference 记 `next_start`(`variableNextStart`,随 `variableRefs` 在 stopped / continued 时清空);面板有下一页时在该作用域变量列表末尾显示「加载更多」,点击从 `next_start` 取下一页并追加进同一 reference 的缓存,取完即消失,不满页不显示。过期守卫同首页:发起后继续运行 / 进入下一停的迟到结果不回写、迟到失败不提示。
- 面板交互对齐 VSCode(`debug-panel-navigation.spec.tsx`):
  - 点栈帧 / 断点 → 经宿主「打开并定位」(`openFileInEditor(path, { line })`)打开源码并定位到该行(行超出文档 —— 之后文件被改短 —— 夹到末行,同自动定位;此前光标原地不动;行号未知的 0 落在第 1 行);打开失败按错误码本地化提示、不是 UTF-8 弹编码选择器(`openFileInEditorOrNotify`,同资源管理器打开),不静默;无源码路径的栈帧不可点。
    打开方式照 VSCode `ResourceNavigator`(`callStackView` / `breakpointsView` 的 onDidOpen 按其 preserveFocus / pinned 打开;第 281 轮 B 组:
    此前一律常驻并把焦点移进编辑器):指针单击 / 空格(`list.toggleExpand` → `selectElement(retainCurrentFocus)`)以预览方式打开、焦点
    留在调试视图(`{ preview: true }` + `preserveFocus`);双击的第二下 / Enter(键盘激活按钮,`detail` 0)常驻打开(`{ preview: false }`,
    已以预览开着的转为常驻)并聚焦编辑器。空格拦下按钮原生激活(不再触发一次常驻打开)。e2e「调用栈帧单击 / 空格预览打开…」。
  - 变量名 / 值超长截断时悬停(`title`)可看全文。
  - 变量列表是 WAI-ARIA 树(每个作用域一棵 `role="tree"`,节点 `role="treeitem"` + `aria-level`):`variables_reference > 0` 的对象变量可展开(`aria-expanded`),展开时按需加载子变量(`loadVariables(childRef)`,同一停内缓存;展开中而缓存被丢弃时自动重新加载;重取后变成不可展开的清掉展开状态);键盘 ↑↓ 移动焦点,Home / End 到本树首 / 末可见节点(VSCode `list.focusFirst` / `focusLast`),→ 展开 / 进入第一个子节点,← 收起 / 回到父节点,Enter 切换,空格切换展开(VSCode `list.toggleExpand`;不可展开的节点也截住空格,不滚动面板)。子节点同样支持「加载更多」。
  - 键盘移动焦点(↑↓ / Home / End / ← / → / 加载更多后的待定焦点)后滚动是最小 reveal(VSCode `List.reveal` 不带 relativeTop,
    `src/lib/reveal-in-scroll-parent.ts`):焦点不触发原生滚动(`preventScroll`),只按节点自身那一行(不含展开的子节点)对最近的
    可滚动祖先滚动 —— 行在视口上方贴上沿、下方贴下沿、已可见不滚。鼠标点击不变。调试控制台的求值结果树同。
  - 无横向滚动(VSCode `workbench.list.horizontalScrolling` 默认 false,list.css `.monaco-list-row { overflow: hidden }`;同资源管理器树):
    树容器 `overflow-x: clip`,深层节点的缩进(每层 12px)把行撑宽时裁掉超出部分,不撑出面板横向滚动、聚焦深层节点不横滚;
    左右各 1px 内边距让行外侧焦点环不被裁。调试控制台的求值结果树同。
  - 焦点(APG Tree View / VSCode 变量视图):roving tabindex —— 每棵树只有一个节点 `tabindex=0`,跟随焦点(Tab 离开再回来回到上次的节点;初始为第一个节点);收起父节点时若焦点记忆在其子孙上则回到该父节点;记住的节点被移除(重取后父节点变成基本类型自动收起、子变量改名 / 消失等)时回退到最近仍存在的祖先,都不在则第一个节点 —— 树始终恰有一个可 Tab 到的节点(第 284 轮 A1);只是暂时卸载(求值后重取时父节点「加载中」)、取回后仍在的节点仍是可 Tab 到的节点,焦点记忆不被改成父节点(第 285 轮 A1;`debug-user-controls/debug-console.spec.tsx`「焦点记忆的节点重取后不存在」)。
  - 「加载更多」是树节点(`role="treeitem"`,与同级变量同 `aria-level`):↑↓ 可到达,Enter / 空格加载下一页,加载后焦点移到新加载的第一项;点击不冒泡成父节点的展开 / 收起。展开中、子变量尚未加载到的节点 `aria-busy="true"`(「加载中」只是视觉提示,不是树节点)。
  - 读屏播报(VSCode focusStackFrame aria.alert / debugSession aria.status):由常驻的 `debug-status-announcer`(订阅 debug store,DebugPanelPlugin 启动时起一次)发出,**与调试视图开没开无关**(第 180 轮 B 组:此前写在视图的会话头里,视图随首次停下才打开、挂载时把当前停点当已播,首次停下与视图关闭后的停下都不播),视图开着时也只播一次;经全局 `announce()`(`src/lib/announce`,`live-announcer`)写进主窗 / 有焦点 popout 子窗的常驻 polite 区域。只播经 `stopped` 事件实时到达的停点(`lastLiveStop`),subscribe 快照恢复的不播。会话经 `started` / `terminated` 事件开始 / 结束时播「已开始调试。」/「已停止调试。」(`panels.debug.debugging_started` / `debugging_stopped`,VSCode `debuggingStarted` / `debuggingStopped` 及语言包译文;适配器崩溃只有错误通知)。每一停播一次「已暂停：原因，文件名:行」(`panels.debug.paused_at`,每次新节点,同位置同文本也会再读);位置随栈帧稍后才到时等位置到了再播,1 秒内没到(取栈失败)只播「已暂停：原因」(`common.label_detail`);继续运行后 `RUNNING_ANNOUNCE_DELAY_MS`(300ms)仍在运行才播「运行中」,期间新的一停到达即取消(连按单步不堆积);多个调试会话时前缀会话名(`会话名: …`)(`debug-panel-navigation.spec.tsx`;e2e `debug-user-controls.spec.ts`「读屏播报」)。
  - 停下原因按当前语言显示(徽章与播报共用 `STOP_REASON_KEYS` → `panels.debug.stop_reason.*`):DAP 规范列出的 step / breakpoint / exception / pause / entry / goto / function breakpoint / data breakpoint / instruction breakpoint 映射为本地化名称;未知原因(adapter 自定义)不露原始值 —— 徽章显示「已暂停」,播报为「已暂停：文件名:行」/「已暂停」。
  - 进入变量页自动加载第一个作用域(通常是 Locals,`expensive` 的除外),其余作用域仍点「加载」;已加载的作用域不再显示「加载」按钮,加载失败则保留按钮可重试。每一停重置展开状态与自动加载。
  - 切页签 / 面板重开(第 301 轮 B 组;VSCode 变量 / 调用栈 / 断点是同屏窗格,切换、折叠再展开不动变量树):调试视图切页签卸载非活动页、
    活动栏收起 / 重开整个卸载,重挂时从面板外的记忆(`DebugPanel.tsx` `debugViewMemory`,本窗口)恢复 —— 当前页签;同一会话同一停内
    各变量树的展开节点(key = 作用域 reference + 变量路径,作用域之间互不影响)与 roving tabindex 记住的节点;调用栈 / 变量 / 断点
    各页签的滚动位置(各记各的,另一停不恢复)。展开状态外移后重挂时子变量仍在缓存直接显示,不在缓存(求值后重取丢弃)照旧自动取。
    新的一停 / 换会话整体作废(`debug-panel-navigation.spec.tsx`「切页签 / 面板重开保留视图状态」;e2e `debug-user-controls.spec.ts`
    「变量树展开 / 焦点记忆」)。

- 变量「加载更多」在途时首页缓存被求值后的重取换掉 → 迟到的旧页不追加(边界审计第 116 轮;此前只比 next_start,页大小固定时形同虚设,旧值 / 错位的一页被接到新首页后面)。
