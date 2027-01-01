# 终端与 dock tab 交互对齐 VSCode 集成终端

行为契约(参考 VSCode 集成终端的对应设置 / 命令):

1. **终端让出工作台命令键(commandsToSkipShell)**:对齐 VSCode terminalInstance 的让出判定
   `event.metaKey || shouldCommandSkipShell(commandId)`:
   - `terminal.clear` 在 VSCode 默认 commandsToSkipShell 里 → 其**生效绑定**不交给 xterm / shell;
   - ⌃Tab / ⌃⇧Tab(按 MRU 切换编辑器,`src/__tests__/editor-recent-cycle/`)、⌃`(切换终端,`src/__tests__/terminal-toggle/`)
     同样胜出即让出(两平台);⌃G(转到行)不让出,照常进 shell;
   - `workbench.action.closeActiveEditor`(默认 mod+w)、`workbench.action.files.save`(默认 mod+s)不在列表里 →
     只有按键带 Meta 时让出:mac 上 ⌘W / ⌘S 让出(不被 xterm 吞);**Windows / Linux 上 Ctrl+W(删前一词)/
     Ctrl+S(XOFF)照常进 shell**,不关终端、不触发保存(与 VSCode 一致,有意不偏离)。
   按生效绑定判定:用户改绑 → 跟随新键,原键照常进 shell;解绑 → 不再让出。命令已注册 → 终端直接执行该命令并截住
   冒泡;尚未注册 → 只让出(不发给 shell),交给全局分发。默认键取已注册命令的 hotkey,未注册时用与注册方约定的
   默认键兜底(不依赖注册时序)。**与全局分发一张表裁决**(`winningCommandFor`):该键的胜出命令是别的命令(如用户把
   新建终端绑到 ⌘K)→ 不让出、不清屏 / 不保存,按键交给全局分发执行胜出命令(见 `keybinding-user-priority`)。
   事件所在文档有打开的 Modal → 不让出(见 `hotkey-modal-suppression`)。
2. **⌘K 清屏**:命令 `terminal.clear`(三语标题)清空当前活动终端的屏幕与滚动缓冲(VSCode
   `workbench.action.terminal.clear`),经 terminal-panel-handles 的 `clear` 句柄执行;活动面板不是终端 → no-op。
   同时在 main 端回放缓冲记下清除点,重新加载窗口回放到该处同样清除,不再显示清除前的输出(见 `terminal-clear-buffer`)。
   默认键同 VSCode(`primary: 0, mac: Cmd+K`):**仅 mac ⌘K**;Windows / Linux 不设默认键,Ctrl+K 照常进 shell
   (readline 删到行尾),全局分发也不再拦 Ctrl+K;用户自行绑定后按绑定让出。
   **键只在终端获焦时分发**(第 147 轮;VSCode `when: TerminalContextKeys.focus`,即 xterm 获焦):焦点在资源管理器树、终端查找框
   等处按 ⌘K 不清屏(此前无 `when`,活动面板是终端时在哪按都清屏);命令面板执行不受限,仍作用于活动终端
   (`clear-terminal-focus.spec.ts`;e2e `tests/e2e/terminal-find-visible-keys.spec.ts`)。
3. **进程退出**(VSCode `TerminalInstance._onProcessExit`):
   - 用户终端退出码 0 → 自动关闭面板(静默,VSCode 默认行为);
   - 非 0(或 agent 会话任意退出码)→ 终端内写一行「终端进程已终止,退出代码: N」与「按任意键关闭终端」
     (VSCode 任务终端 waitOnExit 文案),此后键入不再发 IPC(不再每 3 秒报「找不到终端」),任意键关闭面板;
   - tab 标题追加「(已退出)」后缀;
   - agent(MCP)会话不自动关闭:关闭面板会删除 main 侧会话记录,agent 再 list_sessions 看不到 exit_code。
4. **关闭仍有子进程的终端须确认**(VSCode `terminal.integrated.confirmOnKill` 默认 `editor`):确认放在面板关闭的公共路径
   (`wrapPanelClose` 的关闭守卫),× / 中键 / Delete / ⌘W / 任何 `api.close()` 都经过。main 判定(`runningChildProcess`,
   退出确认 `terminal.integrated.confirmOnExit: hasChildProcesses` 同用)以进程树为准:照 VSCode
   `ChildProcessMonitor._processContainsChildren` 看 shell 的**直接子进程**:有就算(后台作业 `sleep 317 &` 也确认),
   唯一子进程是 `starship` / `oh-my-posh` / `bash` / `zsh`(VSCode `terminal.integrated.ignoreProcessNames` 默认值)不算
   —— 前台进程名不绕过此规则(shell 为 zsh 时前台运行 `bash` 不确认,反之亦然)。对话框文案:node-pty 前台进程不是 shell →
   前台进程名,否则该子进程名。子进程名:macOS `ps -A -o pid=,ppid=,comm=`(完整可执行路径,含空格的 .app 路径也完整);
   Linux 的 comm 最长 15 字符会截断 → 同 VSCode `ps.ts` 用 `command=`,取首个参数(带引号取引号内)的 basename。
   刻意差异:VSCode 随输入 / 输出定期刷新,这里关闭 / 退出时现查一次;ps 失败 / 超时(2s)或 Windows(不查进程树,VSCode 用
   windows-process-tree)→ 回退只看前台:前台不是 shell → 确认(写前台进程名),否则不确认。
   有子进程 → 破坏性确认框「终止正在运行的进程?」(默认焦点在取消);无子进程 / 已退出 /
   reconciler 收敛视图的关闭 → 直接关。
   - 正文:tab 标题就是进程名(默认标题规则,见 `terminal-title`)或为空 →「「sleep」仍在运行…」;重命名过(标题≠进程名)
     →「「构建」中的「sleep」仍在运行…」。重命名框提示「留空则显示正在运行的程序名」(不再提程序设置的标题)。
   - 终端在 popout 子窗:确认框画在**该子窗**(portal 进面板所在文档);确认期间子窗被关 → 改画在主窗(不卡住)。
     取消后焦点还给该终端。
   - 确认框等待期间来了 reconciler 的关闭(agent 杀会话 / 切工作区隐藏 / shell 以 0 退出):不被「询问中」去重吞掉 ——
     待定确认按「取消」结算并清掉确认框,面板照常收敛视图(不留僵尸面板、不残留 suppressed 标记);尚在查询子进程的,
     查询回来后不再弹框。
   - 确认框开着时被问的会话已退出 / 已不在(shell 自己 exit):要终止的进程已没了 → 确认框按「放行」结算、面板照常关闭
     (`confirm-exit-during-ask.spec.tsx`;shell 以 0 退出时 reconciler 的普通关闭会被守卫吞掉,此前框还在问,取消后留下没有退出说明、
     按键全被吞的死终端)。
5. **终端链接需修饰键单击**(VSCode):mac ⌘+单击、其它 Ctrl+单击才打开;悬停链接时提示「⌘+单击打开链接」。
6. **dock 激活 tab 的关闭按钮常显**(与编辑器 tab 一致),非激活 tab 仍悬停时显示(关闭按钮不可聚焦,键盘走 Delete)。
7. **dock 拖拽落点高亮等 dockview 字面色变量桥接到 `--md-*` token**,两主题各自取值。
8. **dock 溢出下拉按钮不与被截断的 tab 文字视觉粘连**:按钮有不透明底与分隔线。
9. **终端右键菜单**:拆分终端(带键位,见 `terminal-split`)/ 复制(有选区才可用)/ 粘贴 / 全选 / 清除(文案同 VSCode
   `terminalMenus.ts` TerminalInstanceContext 的短标题 Clear / 清除 / 지우기,命令面板里仍是「清除终端」;「全选」右侧 mac 显示
   ⌘A —— VSCode `terminalActions.ts` SelectAll 只 mac 绑 ⌘A,Windows / Linux 不绑、不显示;Continuo 的 ⌘A 是 xterm 内置全选,
   不经命令注册表,固定提示;e2e `terminal-context-menu`)(清除 = terminal.clear,右侧显示其当前生效键位:mac ⌘K,Windows / Linux 默认未绑定不显示,改键跟随);「复制」「粘贴」同样显示 copySelection / paste 命令的当前生效键位(VSCode 菜单项即这两个命令:Windows / Linux 复制 Ctrl+Shift+C —— Windows 的 Ctrl+C 属于 copyAndClearSelection,不显示 —— 粘贴 Windows Ctrl+V / Linux Ctrl+Shift+V;mac 无默认键不显示);Shift+F10 / 菜单键同样打开。Windows 上鼠标右键默认复制 / 粘贴、不弹菜单(Shift+右键弹菜单),见 `win-linux-parity` 第 7 条。
10. **mac 行内编辑键**(VSCode `registerSendSequenceKeybinding` 的 mac 默认绑定):⌘← 发 `^A`(行首)、⌘→ 发 `^E`(行尾)、
    ⌘⌫ 发 `^U`(删到行首);⌥← / ⌥→ 发 `ESC b` / `ESC f`(按单词移动 —— xterm 6 已去掉把 ⌥← 改写成 `ESC b` 的 mac 特例,
    默认发 `ESC[1;3D`,zsh / bash 默认键表不认,会打出 `;3D`)。只在 mac、恰好该修饰键时生效,经 `term.input` 走 onData
    同一写入路径(进程退出后不发);排在「让出给工作台命令」之后:用户把这些键绑给终端让出的命令时仍让出。xterm 对带 ⌘
    的方向键什么都不发、⌘⌫ 只发 DEL(`mac-line-editing-keys.spec.tsx`)。
    其余默认 sendSequence 绑定一并移植(第 147 轮,VSCode `terminal.sendSequence.contribution.ts`;此前 mac ⌥⌦ 由 xterm 发
    `ESC[3;3~`,命令行插入 `~`):mac ⌥⌫ = `^W`(删前一个词)、⌥⌦ = `ESC d`(删到词尾);Windows / Linux Ctrl+Backspace = `^W`、
    Ctrl+Delete = `ESC d`、Alt+→ / Alt+← = `ESC[1;5C` / `ESC[1;5D`;各平台 ⌥↑ / ⌥↓ = `ESC[1;5A` / `ESC[1;5B`、⌃⇧2 = NUL、⌃/ = US(`\x1f`,shell 撤销;第 93 轮补)、
    ⌃⇧6 = RS(按物理键)。未移植:按 shell 类型(PowerShell / cmd.exe)或 win32InputMode 生效的绑定、辅助功能模式的
    Ctrl+Alt+R → `^R`、Ctrl+Alt+G → `^G`(VSCode 为让出自己的「转到最近目录」Ctrl+G 而设,Continuo 无此命令)。
    刻意差异:Windows / Linux 有终端分屏时 Alt+→ / Alt+← 仍归下一个 / 上一个窗格(让出判定在前;VSCode 两者同权重、按命令 id
    排序 sendSequence 胜出)。
    用户把这些键改绑给别的工作台命令(边界审计第 100 轮):不发序列、不交给 xterm,照常冒泡给全局分发执行(VSCode 用户键位规则
    优先于默认 sendSequence;此前终端获焦时仍发控制序列,用户绑的命令不执行)。
    popout 子窗里只对子窗分发会执行的命令让出(其余照旧发序列,不成死键;第 104 轮复审)。
11. **有选区时 Esc 清除选区**(VSCode `workbench.action.terminal.clearSelection`:Escape,when `textSelected && notFindVisible`,
    在 commandsToSkipShell 默认列表里):查找条没开、终端有选区时按 Esc(不带修饰键)只清除选区,不交给 xterm / shell(`cat -v`
    下不出现 `^[`)、截住冒泡;无选区照常发 ESC;查找条开着时 Esc 关查找条(`terminal-search`)。
    (`win-linux-parity/terminal-clipboard.spec.tsx`;e2e `tests/e2e/terminal-vscode-parity.spec.ts`)
12. **xterm 选项默认值同 VSCode**:光标默认不闪烁(`terminal.integrated.cursorBlinking` 默认 false);双击选词的分隔符为
    `terminal.integrated.wordSeparators` 默认值 `` ()[]{}',"`─‘’“”| ``(含空格,双击 `foo|bar` 只选 `foo`)。两者 Continuo 都无设置项。
    第 211 轮补(VSCode `xtermTerminal.ts` / `terminalConfiguration.ts` / `terminalColorRegistry.ts`,同样无设置项):
    - 字符宽度表 Unicode 11(`terminal.integrated.unicodeVersion` 默认 `'11'`,`@xterm/addon-unicode11`):😀 / ⌚ 等占 2 格,与
      zsh / readline 一致 —— `printf '\r😀\e[6n'` 报列 3;命令行 `echo 1😀ab` 左移 3 次键入 X 显示为 `echo 1X😀ab`(此前 xterm 内置 v6
      算 1 格,提示行错乱)。
    - `scrollOnEraseInDisplay: true`(VSCode 固定):ED2 清屏(`ESC[2J`;同时发 ED3 `ESC[3J` 的 `clear` 命令照样清回滚)先把当前屏推入回滚,清屏前的输出向上滚动仍可见;
      ⌘K(`terminal.clear`,xterm `clear()`)仍清空屏幕与回滚,不受影响。
    - `rescaleOverlappingGlyphs: true`(默认 true):单格宽但字形会盖住后续格的字符横向缩放。
    - 失焦选区变淡:`selectionInactiveBackground` = 选区色不透明度 × 0.5(hcDark × 0.7,VSCode `terminal.inactiveSelectionBackground`)。
    - 选区色(第 239 轮):亮 / 暗 = 编辑器选区 `--md-editor-selection`(VSCode `terminal.selectionBackground` 默认 = `editor.selectionBackground`;
      此前亮色是另一色相的蓝),失焦色因此与编辑器 `--md-editor-selection-inactive` 同值(design-system/tokens.spec 守护)。高对比度两套沿用
      VSCode HC 不透明选区 + `selectionForeground`(编辑器 HC 选区为淡底是 CodeMirror 选区层在文字下方的限制,终端无此限制)。
    (`win-linux-parity/terminal-clipboard.spec.tsx`;e2e `tests/e2e/terminal-vscode-parity.spec.ts`)
