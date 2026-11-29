# terminal-run-in-terminal — 在终端中运行所选文本 / 活动文件

对齐 VSCode `workbench.action.terminal.runSelectedText` / `workbench.action.terminal.runActiveFile`
(`src/vs/workbench/contrib/terminal/browser/terminalActions.ts`、`TerminalInstance.sendText` / `sendPath`)。

## 行为契约

1. **入口**:命令面板「终端: 在活动终端中运行所选文本」/「终端: 在活动终端中运行活动文件」(三语),应用菜单
   终端 → 运行活动文件 / 运行所选文本(VSCode MenubarTerminalMenu 的 run 组)。没有默认键(同 VSCode)。VSCode 不在编辑器
   右键菜单提供,这里也不加。
2. **所选文本**:取触发窗口活动编辑器(CodeMirror 文本编辑器)的主选区;选区为空 → 光标所在行去首尾空白。终端里的程序开了
   bracketed paste(DECSET 2004)→ 包上 `ESC[200~ … ESC[201~`;换行(`\n` / `\r\n`)统一成回车 `\r`;末尾不是回车就补一个
   (= 执行)。没有活动文本编辑器 → 什么也不做。
3. **活动文件**:活动编辑器的文件路径按该终端 shell 的引号族引用(与终端拖放同一套 `quoteDropPaths`,注入防护照旧;
   PowerShell 前加调用运算符 `&`),发送并回车;不经 bracketed paste。脏文件不先保存(运行磁盘上的版本,同 VSCode)。
   无标题(未落盘)文件 → 提示「只能在终端中运行磁盘上的文件」,不新建终端。无法安全引用的路径(控制字符等)→ 提示,不写入。
4. **活动终端**:触发窗口最近使用、仍在运行(未退出)的终端;popout 子窗里没有 → 主窗的;都没有 → 新建一个
   (`createUserTerminal`,与 ⌘T 同一流程;新建的终端照常获焦)。已有终端:在其所在组里露出(不是该组正显示的面板时切到它),
   不激活该组、不动焦点(VSCode `revealActiveTerminal(preserveFocus)`);终端与触发命令的活动面板(编辑器)同组时不切过去
   (刻意差异:切过去会盖住正在用的编辑器并把焦点交给终端)。
5. **写入**:走终端既有写入通道 `coApi.terminal.write`(会话只允许本窗口、单次 ≤ 2MB 等规则照旧);写入失败(`ok:false`
   或 IPC reject)→ 提示,不切面板。

## 规范文件

- `run-in-terminal.spec.ts` — 1–5
