# welcome-page(欢迎页 tab + workbench.startupEditor)

行为契约:**首次使用 / 没有恢复出编辑器时打开一个轻量欢迎页 tab:开始(新建 / 打开)、最近文件夹、Agent 终端与 MCP 接入说明;
底部「启动时显示欢迎页」与设置 `workbench.startupEditor` 双向同步;命令「帮助: 欢迎」随时重新打开。**

对标 VSCode `src/vs/workbench/contrib/welcomeGettingStarted/`:`browser/startupPage.ts`(StartupPageRunnerContribution 启动判断)、
`browser/gettingStarted.ts`(buildCategoriesSlide:Start / Recent 列表、showOnStartup 复选框)、`common/gettingStartedContent.ts`
(startEntries)、`browser/gettingStarted.contribution.ts`(`workbench.action.openWalkthrough` 命令与帮助菜单项、`workbench.startupEditor` 设置)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Welcome/WelcomePage.tsx` | 欢迎页 UI |
| `src/panels/Welcome/startup-editor.ts` | 打开入口 `openWelcomePage`、启动判断 `shouldOpenWelcomeOnStartup` / `runStartupEditor` |
| `src/core-plugins/WelcomePlugin.ts` | 注册 `welcome` 面板、命令、设置项 |
| `src/plugins/registries/PanelRegistry.ts` | `PanelSpec.editorArea`:内置面板声明自己在编辑器区(设置、保存冲突对比、欢迎页) |
| `src/shell/dock/strip-terminal-layout.ts` | 欢迎页不进持久化布局 |
| `electron/main/app-menu.ts` | 帮助菜单「欢迎」 |

## 关键行为

### 设置 `workbench.startupEditor`

- 「通用」分类下的选择项,取值 `none`(不打开)/ `welcomePage`(欢迎页,默认)。VSCode 另有 `readme` / `newUntitledFile` /
  `welcomePageInEmptyWorkbench` / `terminal`,刻意不做(极简)。

### 启动时(`runStartupEditor`,会话恢复 —— 布局与编辑器 tab —— 完成后调用一次)

- 设置为 `welcomePage` 且**没有恢复出编辑器** → 打开欢迎页(活动 tab;焦点空闲时接过焦点,用户已在别处操作则不抢 —— VSCode
  shouldPreserveFocus)。「编辑器」(VSCode `!editorService.activeEditor`)= 任何编辑器 tab(所有编辑器组)+ 布局恢复出的**编辑器区面板**:
  按面板注册信息判断(白名单)—— 内置面板注册时声明 `editorArea: true` 的(设置页、保存冲突对比、欢迎页;VSCode 的设置 / 差异 /
  欢迎页都是编辑器),以及第三方插件面板与尚未注册的面板类型(插件晚到 / 已卸载插件的占位;同 VSCode 扩展的 webview 编辑器)。
  空的编辑器组面板与视图类面板 —— 搜索、运行和调试、输出、终端(VSCode 侧栏 / 面板区的视图)—— 不算,恢复出它们照样打开欢迎页。
- 设置为 `none` → 不打开。
- 窗口重新加载(⌘R / Ctrl+R)不做启动判断(VSCode `StartupKind.ReloadedWindow`),但**重新加载前开着的欢迎页照样在**(VSCode 重载
  恢复编辑器,欢迎页也是编辑器):页面真正卸载时(`pagehide`)在本窗口 sessionStorage 记下欢迎页开着与否、是否是所在组的活动 tab;
  重载后读到(读后即删)就重新打开它(原先是活动 tab → 激活,焦点空闲时接过焦点;否则加在后台不抢活动 tab),不受
  `workbench.startupEditor` / E2E 跳过影响;重载前已关闭 → 不出现。只恢复存在性与是否活动,不恢复所在组(极简,放进主窗当前组)。
  重启 / 新窗口的 sessionStorage 是空的,照常判断(VSCode 每个窗口各自运行);每个窗口各记各的。
  「是不是重新加载」只看这条卸载前记录(启动时读后即删;重载前已关也记下「已关」):渲染进程崩溃后「重新打开」时 sessionStorage
  还在,但崩溃不经 `pagehide`、没有记录 → 按新启动照常判断(没有恢复出编辑器 → 打开欢迎页;有 → 不打开)。VSCode
  `lifecycleService.ts` `doResolveStartupKind` 同理:只认关闭时写下的 `RELOAD` 原因,没有原因按 `NewWindow`。此前另用「本窗口已做过
  启动判断」标记判定重载,崩溃后重新打开被当成重新加载,欢迎页不见了(`welcome-page.spec.tsx`,真机 `tests/e2e/welcome-page.spec.ts`)。
  记录不写在 `beforeunload`:跨文档导航被导航守卫(`will-frame-navigate`)拦下时 `beforeunload` 已跑、页面没卸载,残留记录会让之后的
  崩溃「重新打开」被当成重新加载(VSCode 也只在 `onBeforeUnload` 未被否决、真正关闭时写关闭原因)。
- E2E 默认跳过(`CONTINUO_E2E_SKIP_WELCOME=1`,对应 VSCode `--skip-welcome`;e2e 启动助手默认设置,欢迎页专项用例设为 `0`)。

### 欢迎页内容

- 标题 Continuo + 副标题。
- 「开始」:新建文本文件(`workbench.action.files.newUntitledFile`)、打开文件…(`workbench.action.files.openFile`)、打开文件夹…
  (`workbench.action.files.openFolder`):执行已注册的命令,显示实际生效的快捷键(改键 / 解绑 / 冲突落败后跟随);命令未注册的项不列。
  窄窗口 / 长文案(如韩文最小窗口)名称被截断时悬停显示全文(第 283 轮 B2;同「最近」项悬停给全路径):`title` 挂在名称上而非按钮
  (按钮可访问名已是名称 + 快捷键,再挂描述会重复朗读)。
- 「最近」:`recentRoots` 里除当前文件夹外的文件夹,先滤掉当前文件夹再取最多 5 个(VSCode `gettingStarted.ts`
  `buildRecentlyOpenedList` 的 `filterRecentlyOpened` + `limit: 5`;存储上限 `WORKSPACE_RECENT_LIMIT` = 6 多留一项给当前文件夹,
  打开文件夹后历史足够时仍列满 5 个,此前只剩 4 个;`welcome-page.spec.tsx`,真机 `tests/e2e/welcome-page.spec.ts`)
  (名称 + 父路径,可访问名「名称，父路径」);单击在本窗口打开(目录已不存在 →
  询问是否从列表删除),⌘ / Ctrl 单击在新窗口打开(VSCode forceNewWindow);「更多…」执行 `workbench.action.openRecent`(带其快捷键)。
  在本窗口打开后焦点交给新 root 的文件树(同「打开文件夹…」;被点的入口随当前文件夹被滤出列表而卸载,此前焦点掉到 body):
  切换后下一帧焦点仍在欢迎页里或已丢失才交,等待探测期间被移到欢迎页外 → 不抢(`openRecentRootOrNotify` 的 focusOrigin;
  经「打开最近」picker / Quick Open 打开、picker 关闭把焦点还给了被滤掉的同一项时同样交出)。欢迎页在 popout 子窗:焦点不跨窗
  (文件树在主窗,不抢主窗焦点),子窗焦点丢失时落到欢迎页根(tabIndex=-1),不落子窗 body
  (`welcome-page.spec.tsx`、`explorer-mutate/open-recent-root.spec.ts`,真机 `tests/e2e/open-recent-focus-tree.spec.ts`)。
  点已不存在的目录、确认从列表删除后,焦点留在列表(同侧栏空态,共用 `use-remove-recent-root`):原位置(按显示的列表,当前
  文件夹不算)的下一项,没有则上一项;删空 → 「打开文件夹…」。此前被删入口卸载,焦点落到欢迎页根(`welcome-page.spec.tsx`,
  真机 `tests/e2e/welcome-page.spec.ts`)。欢迎页最近项没有 × / Delete 删除入口(VSCode 欢迎页同)。
  没有可列的 → 提示「没有最近打开的文件夹」,不显示「更多…」。
- 「Agent 终端与 MCP」:两句说明 +「复制 MCP 配置」(与状态栏同一动作与反馈,结果由 live region 播报)+「文档」(执行帮助命令
  `workbench.action.openDocumentationUrl`,链接由 main 的帮助链接校验后打开;命令未注册则不列)。
- 底部「启动时显示欢迎页」开关:勾选 ⇔ 设置为 `welcomePage`。点开关 / 点标签切换会写设置(勾选 = 删掉覆盖回到默认,取消 = `none`);
  设置页改值后开关跟随。
- 页面根是面板的焦点落点(tabIndex=-1),各入口都是可 Tab 到的 design 控件;窄面板单栏、宽面板双栏(容器查询),不横向溢出。
- 三语(en / zh / ko)。

### 命令与菜单

- 「帮助: 欢迎」(`workbench.action.openWalkthrough`,VSCode 同 id):打开欢迎页;已开着 → 激活(单例,不重复)。帮助菜单第一项「欢迎」。

### 布局持久化

- 欢迎页**不写进持久化布局**(同终端 / 保存冲突对比 tab):重启后是否出现只由上面的启动判断决定,关掉后不会被恢复成空白 / 错误面板;
  降级到 0.2.15(不认识 `welcome` 面板类型)也不会因布局里有未知面板而恢复失败。刻意差异:VSCode 重启会恢复开着的欢迎页
  (重新加载窗口两者一致,见上)。

## 规范

- `welcome-page.spec.tsx`
- `welcome-recent-missing-prompt-queue.spec.tsx`(边界审计第 227 轮):两个最近文件夹都探测到「已不存在」时询问框排队逐个询问 ——
  询问 A 期间 B 的结果到达不替换 A,删除的是 A,之后再询问 B(欢迎页 / 侧栏空态 / 打开最近菜单与 picker 共用同一询问框)。
- `startup-welcome-during-workspace-switch.spec.ts`(边界审计第 228 轮):启动恢复读盘期间切到有快照的文件夹 → initExplorerPersistence
  等切到的文件夹恢复完才返回,启动编辑器判断看到恢复出的 tab,不再开欢迎页(此前看到启动恢复作废后的 0 个 tab 就开了,两者并存)。
- `welcome-recent-missing-next-prompt-fresh.spec.tsx`(边界审计第 228 轮):排队的下一项询问是新弹出的对话框(按路径重新挂载),
  焦点回到默认按钮,不沿用上一项的对话框只换标题。
