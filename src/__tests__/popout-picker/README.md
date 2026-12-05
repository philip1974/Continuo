# popout-picker(popout 子窗里打开选择器 / 主窗面板时,焦点与界面在同一窗口)

背景(第四十一轮审计问题 2):编辑器组移到新窗口(dockview popout 子窗)后,子窗获焦时经菜单(或 mac 上没被 renderer 处理、
落到菜单 accelerator 的按键)执行「转到文件 / 转到行 / 命令面板 / 打开最近」:选择器画在主窗,系统焦点却留在子窗 ——
接着输入的字进了子窗编辑器,在子窗按 Esc 关不掉主窗的选择器。⌘, / ⇧⌘F / 显示输出 / 新终端等在主窗打开的面板同样:面板
内容在主窗拿到 DOM 焦点,系统焦点留在子窗。

对齐 VSCode:
- 选择器(Quick Input)画在触发它的窗口(`QuickInputService` 显示时移到 `layoutService.activeContainer`)
- 辅助窗口里 ⇧⌘F 等打开主窗视图 → 视图在主窗打开并聚焦主窗

## 行为(`popout-picker.spec.tsx`)

### 1. 选择器画在触发它的窗口

- 选择器(Quick Open、转到行 = Quick Open `:`、命令面板、打开最近)打开时记下触发窗口(`getCommandDocument`:热键 / 菜单
  分发时 = 按键 / 菜单所在窗口,命令面板等 = 获焦窗口),popout 子窗 → 经 portal 画进该子窗;主窗触发 → 画在主窗
- 菜单(`fromPopout`)、热键(⌘P / ⇧⌘P 在各窗口监听;⌃G / ⌃R / F1 在子窗分发)、菜单 accelerator 三条路径一致
- 子窗里的选择器:初始焦点在其输入框(子窗文档),Esc 在子窗关闭;选中后的操作作用于该窗口(命令面板执行的命令以获焦
  子窗为命令文档,转到行目标 = 该子窗编辑器组,Quick Open 打开到该子窗的活动组)
- 已在另一窗口开着时再按开关键 → 移到按键所在窗口(不关闭);在同一窗口再按 → 保持打开(VSCode 同前缀 show 直接返回;Quick Open 文件模式下搜索框里的 ⌘P 是快速导航,见 picker-shared)
- 选择器所在子窗关闭 → 选择器关闭(不退回主窗)
- 同一做法的对话框(第 168 轮):清除历史的确认框、管理工作区信任对话框(`workbench.trust.manage`;在子窗里按「信任」,原生信任
  对话框挂在该子窗上,见 `workspace-trust`)

### 2. 在主窗打开的面板 / 视图:激活主窗

- 用户入口在主窗打开 / 显示面板(`revealDockPanel` / `addPanelAndFocus`:设置、键盘快捷方式、在文件中查找、显示输出…)、
  用户新建的终端落在主窗、显示资源管理器,且此时某个 popout 子窗获焦 → 经 `window:focus` 请求 main 激活主窗
  (renderer 的 `window.focus()` 无用户激活时不激活窗口)
- 落在子窗(子窗「⋯」菜单新建 / 面板本就在子窗)或主窗本就获焦 → 不请求
- 选择器画在主窗而焦点在子窗(未标明触发窗口的入口)→ 同样激活主窗
- main:`window:focus` 激活发起方所在窗口;发起方不对应窗口 → `NO_WINDOW`
- main:缺省方式(用户来源,程序来源经 `withoutWindowActivation` 不会到这里)遇最小化窗口先 `restore()` 再 `focus()`(第 140 轮;
  VSCode `FocusMode.Transfer` → `doFocusWindow`,`windowImpl.ts`;macOS 对最小化窗口单独 `focus()` 无效);不抢前台(不
  `app.focus`);`moveTop` 不还原

### 3. 把焦点交给 popout 子窗里的目标:激活该子窗(第 125 轮 B 组审计)

renderer 的 `window.focus()` 不激活原生窗口(Electron 45):从主窗把焦点交给子窗里的编辑器 / 面板时,DOM 焦点到了子窗,系统焦点
却留在主窗,接着按的键落进主窗(大纲双击后按键落进大纲)。VSCode `editorPart.activateGroup` → `hostService.moveTop`、
`editorGroupView` → `hostService.focus(getWindow(...))` 都经主进程。

- 共用 `activateWindow(win)`(`main-window-focus.ts`):目标窗口已获焦、或本应用没有任何窗口获焦(用户在别的应用里)→ 不操作;
  目标是主窗 → 同第 2 条;目标是子窗 → `window:focus { popoutName }`
- 入口:重新显示已在子窗里的面板(`revealDockPanel`)、编辑器获焦(`editor-focus-registry` 兑现聚焦时:双击 / Enter 打开文件、
  Quick Open、新建文件等落进子窗组或反过来从子窗落到主窗)、大纲 / 转到符号聚焦定位(`revealSymbol`、Milkdown `revealHeading`)
- 是否聚焦仍由入口原有判断决定(`captureEditorFocusIntent` / `shouldRestoreFocus`):只显示不聚焦(资源管理器单击预览、
  `showEditorGroupPanel`、大纲单击 / 选择器预览)→ 不激活(VSCode `preserveFocus` 打开同样不 moveTop)
- main:`window:focus` 带 `popoutName` → 激活发起方打开的那个子窗;子窗正在关闭 / 已关 → 不操作

### 4. 只有用户发起才激活窗口;「打开并定位到行」同样激活(第 126 轮 A1 复审)

VSCode(源码对照 microsoft/vscode main 8a54d5ab):扩展调用 `outputChannel.show()` → `mainThreadOutputService.$reveal` →
`outputService.showChannel` → `viewsService.openView`(`viewsService.ts` 302–319),视图路径不调 `hostService`,不动原生窗口;
扩展 `showTextDocument`(`mainThreadEditors.ts` 242–260,preserveFocus 缺省 false)→ `openEditor` → `editorGroupView.doOpenEditor`
`activateGroup = !preserveFocus`(1324)→ `editorPart.activateGroup` → `hostService.moveTop(编辑器组所在窗口)`(`editorPart.ts`
452–461;`nativeHostService.moveTop` 只有一个窗口时不操作,168–174;main `BrowserWindow.moveTop()`,只调整层叠顺序、不改系统焦点
窗口,Electron mac `orderWindowByShuffling`)。此前插件 `setTimeout` 里 `app.output.show()`(输出面板在子窗)把子窗顶到前台,
主窗正在打的字落进子窗;而搜索结果双击等「打开并定位到行」只 `view.focus()`,系统焦点留在原窗口。

- 程序来源在 `withoutWindowActivation(fn)`(`main-window-focus.ts`)里发起:期间 `activateWindow` / `focusMainWindowFromPopout`
  不操作;面板照常显示、编辑器照常定位 / 聚焦(DOM 焦点不变),系统焦点窗口不变
  - 插件边界(`scoped-app`):`app.output.show()`、`app.dock.openPanel()`、`app.editor.openFile()`(含经主进程校验读取的
    `openVerifiedFile`)、第三方插件 `commands.execute` / `commands.get(..).fn()` 执行的命令
  - agent 驱动的调试停下自动定位(`debug-auto-reveal`;用户调试操作引起的停下见第 5 条)
  - 布局恢复前排队的面板入口(`runWhenDockLayoutReady`)按排队时的来源执行
  - `withoutWindowActivation` 只覆盖同步段(第 127 轮 A1 复审):异步宿主命令在入口同步段记下焦点意图(`captureEditorFocusIntent`,
    含来源),await 之后用它聚焦 —— 后退 / 前进(`navigation-history`:等视图、加载 `scrollToLine` 恢复光标之后)、重新打开已关闭的
    编辑器(`reopen-closed-editor`:读盘之后)。插件执行它们而目标编辑器在另一窗口 → 只移到最上层;用户经快捷键 / 菜单 / 命令面板
    执行 → 照旧激活。转到定义(语言服务应答之后打开)落在触发它的编辑器所在组、即获焦窗口,不涉及切换窗口
  - 新建终端(第 141 轮 A1;VSCode 扩展 `createTerminal` / `terminal.show` 不调 `hostService.focus`):`createUserTerminal` 在同步段
    记下来源(拆分终端在读父终端目录的 await 之前记下再传入 `activateWindow`),程序来源在 create 前向 DockReconciler 登记
    `expectTerminalWithoutWindowActivation`(会话推送可能早于 create 应答:先到的由下一个首次出现的 user 终端认领,应答后按 id 认领,
    同拆分落点)。插件执行「新建终端」「拆分终端」「运行活动文件 / 所选文本」(无运行中终端时新建)「切换终端」(主窗无终端时新建)→
    新终端照常加入主窗、成为活动面板并获 DOM 焦点,不激活主窗(主窗最小化时不还原);用户经快捷键 / 菜单 / 命令面板执行照旧激活。
    插件并发新建多个(`Promise.all` 两次 `terminal.new`、并发「运行所选文本」)同样都不激活(第 142 轮 A2;VSCode 扩展
    `createTerminal` 任何并发都不激活):登记按数量记 —— 未落定的登记数,推送先到时每个首次出现的 user 终端认领一个,应答后按 id
    认领;已被推送先行认领的 id 落定时两相抵消,失败 / 取消只撤销自己那一个登记。与用户新建并发且推送乱序时可能认领错(同拆分,
    已知局限;全部落定后清空,误认不留残余)。推送之后才失败的(main 先登记并推送、再启动 PTY:启动失败回滚 / 创建期间 tab 被关)
    失败应答不带 id → main 删除该会话后推送的权威快照(`pruneReconcilerSeenSessions`)撤销它的先行认领,其它在途的插件新建照旧
    认领、不激活(第 143 轮 A1)
- 编辑器焦点意图(`captureEditorFocusIntent`)在发起那一刻记下来源:用户发起的意图聚焦时激活编辑器组所在窗口
  (`intent.focus()` 兑现时,及 `intent.activateWindow(groupId)`);程序来源的聚焦编辑器后,编辑器组所在窗口**只移到最上层**
  (`raiseWindow` → `window:focus { mode: 'moveTop' }` → `BrowserWindow.moveTop()`;目标窗口已获焦 / 没有 popout 子窗 → 不操作):
  插件打开的文件落在主窗而焦点在子窗 → 主窗移到子窗之上,按键仍进子窗;反方向同理
- 面板 / 视图(`app.output.show()`、`app.dock.openPanel()`、执行打开面板的命令)→ 不移动、不激活任何窗口
- 「打开并定位到行」(`co-app` `openInEditor`,CodeMirror `scrollToLine` / Milkdown 定位)判定聚焦 → `intent.activateWindow`:
  搜索结果双击 / Enter、搜索编辑器打开结果、终端 ⌘ 单击 file:line、调试面板点栈帧 / 断点、Markdown 链接、转到定义;
  只定位不聚焦(`preserveFocus`:搜索结果单击)→ 不激活

### 5. 用户调试操作引起的停下:切到编辑器所在窗口;应用不在前台时抢到前台(用户 2026-12-01 决定改回 VSCode)

VSCode `debugSession.ts` `handleStop`(1357–1407,main 8a54d5ab):`!event.preserveFocusHint && 有调用栈` 时
`debugService.focusStackFrame(…, { preserveFocus: !debug.focusEditorOnBreak })`(默认 true → 聚焦编辑器;`debugService.ts` 1042–1046 →
`StackFrame.openInEditor`,`debugModel.ts` 576–586 → `openEditor` → `activateGroup` → `moveTop`);随后 `debug.focusWindowOnBreak`
(默认 true,`debug.contribution.ts` 621–625)且 `getActiveWindow().document.hasFocus()` 为假(本应用没有任何窗口获焦,`dom.ts`
`getActiveDocument` 1175–1204)→ `hostService.focus(mainWindow, { mode: FocusMode.Force })`(`windowImpl.ts` 452–475:macOS 隐藏时先
`show`,`app.focus({ steal: true })`,再 `doFocusWindow` 506–523 还原最小化 + focus)。不分停下原因(单步 / 断点 / 暂停 / 异常)。

- 用户自己的调试操作引起的停下(`lastLiveStop.byUser`:本窗口调试工具栏 / F5 F6 F10 F11 ⇧F11 之后的第一停,含 F5 继续后命中断点)
  不再包 `withoutWindowActivation`:按用户来源打开停止位置并聚焦编辑器 → 编辑器在另一窗口(调试视图在子窗、编辑器在主窗,或反过来)
  时激活该窗口(同第 3 条;Continuo 把用户入口的 `activateGroup → moveTop` 统一映射为激活,见第 3 条)
- 打开后本应用没有任何窗口获焦(用户在别的应用里 / 应用被隐藏)→ `focusWindowOnBreak()` → `window:focus { mode: 'force' }`:
  main 照 VSCode `FocusMode.Force` 抢到前台并激活主窗(不是编辑器所在子窗,同 VSCode `mainWindow`);已有窗口获焦 → 不请求
- 「用户操作」只算用户来源:第三方插件 `app.commands.execute('workbench.action.debug.stepOver')` 等(在 `withoutWindowActivation`
  里,`debug.store` `control`)以 `byUser:false` 发给 main;main 按发送顺序把每一停归因到上一停之后最后发出的那次操作,
  最后一次是插件的 → 停下事件不带 `byUser` → 按非用户停下处理(第 127 轮 A1 复审;归因见 `debug-user-controls` 第 3 条)
- 刻意差异:agent 驱动 / 非用户操作引起的停下不激活、不强制激活任何窗口(VSCode `focusWindowOnBreak` 不分来源;Continuo 的调试会话
  多由 agent 驱动,沿用 `debug-user-controls` 第 3 条「非用户引起的停下不抢焦点」);Continuo 不读 DAP `preserveFocusHint`(原有)

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/picker/picker-slice.ts` | `hostDocument`:打开时取 `pickerOpenDocument()` |
| `src/plugins/picker/picker-window.tsx` | `PickerPortal`:按 `hostDocument` portal;子窗关闭 → 关闭 |
| `src/plugins/picker/use-picker-toggle-hotkey.ts` | ⌘P / ⇧⌘P 在主窗与各 popout 子窗监听 |
| `src/plugins/command-palette/useCommandHotkeys.ts` | `POPOUT_HOTKEY_COMMAND_IDS` 加转到行 / 打开最近 / 显示所有命令 |
| `src/shell/dock/main-window-focus.ts` | `focusMainWindowFromPopout`、`activateWindow`、`withoutWindowActivation`、`raiseWindow`(moveTop)、`focusWindowOnBreak`(force) |
| `src/panels/Editor/editor-focus-registry.ts` | 兑现编辑器聚焦时激活编辑器组所在窗口;意图记下来源(`activateWindow`) |
| `src/plugins/co-app.ts` | 打开并定位到行聚焦时激活编辑器所在窗口(`open-at-line-window.spec.ts`) |
| `src/plugins/scoped-app.ts` / `src/panels/Debug/debug-auto-reveal.ts` | 程序来源入口包 `withoutWindowActivation`;用户调试操作引起的停下按用户来源 + `focusWindowOnBreak`(`debug-auto-reveal.spec.ts`) |
| `src/panels/Editor/markdown-symbol-navigation.ts` / `markdown-outline-registry.ts` | 聚焦定位时激活编辑器所在窗口 |
| `src/shell/workspace-trust/WorkspaceTrust.tsx` | `useManageWorkspaceTrustStore`(picker 切片)经 `PickerPortal` 画在触发窗口 |
| `electron/main/lib/popout-window.ts` | `ownedPopoutWindow`:按 `popoutName` 认发起方打开的子窗(window.ipc / workspace-trust.ipc 共用) |
| `electron/main/ipc/window.ipc.ts` | `window:focus`(可带 `popoutName`;缺省 / `force` 最小化先还原;`mode: 'moveTop'` 只移到最上层,`mode: 'force'` 抢到前台) |

## E2E

`tests/e2e/popout-picker.spec.ts`:真实 popout 子窗(关焦点模拟、BrowserWindow.focus 切窗口),经菜单钩子触发转到文件 / 命令面板 /
转到行 / 打开最近 / ⇧⌘F,检查选择器所在窗口、获焦窗口、输入去向、Esc、选中后的作用窗口。
