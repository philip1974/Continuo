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
   - **2b Markdown 编辑模式(Milkdown)**:VSCode 里 `.md` 也是文本编辑器,这里取 ProseMirror 选区(刻意近似):有选区 →
     选中的纯文本(`textBetween`,块之间换行、硬换行为换行,不含 Markdown 标记;原子节点:行内公式 `math_inline` → `$…$`、
     行内图片 → alt、行内 HTML → 原文、脚注引用 → `[^label]`);无选区 → 光标所在文本块里光标所在的那一行
     (按硬换行 / 代码块内的换行分行)去首尾空白。光标在代码块内嵌的 CodeMirror 里 → 其选区 / 所在行(Milkdown 代码块视图把
     CodeMirror 选区同步为 ProseMirror 选区)。运行活动文件同样可用。预览(只读)模式不是文本编辑器 → 什么也不做(同 VSCode
     Markdown 预览)。
   - **2c 编辑器组被同 dock 组的面板挡住**(第 268 轮;判定 `isEditorGroupCoveredByEditorArea`,同 ⌃Tab / ⌃-):
     被设置页 / 欢迎页(编辑器区面板,VSCode 里它们才是活动编辑器)挡住(同组终端在更前面也算) → 所选文本 / 活动文件都不执行(此前在看不见的文件里
     取内容新建终端执行;重启恢复后、窗口活动面板在另一组时同样不执行 —— 第 269 轮,此前按面板创建顺序判成没挡住);被终端 / 输出(视图)挡住 → 照常作用于后面的组(dockview 把看不见的面板 DOM 摘下,选区从编辑器状态取;
     此前什么都不发生);冲突比较差异 tab 是活动面板 → 取其「你的版本」一侧的选区,活动文件为它比较的文档(VSCode
     `getActiveCodeEditor` 对差异编辑器取修改侧;此前执行的是后面组的文档)。
3. **活动文件**:活动编辑器的文件路径按该终端 shell 的引号族引用(与终端拖放同一套 `quoteDropPaths`,注入防护照旧;
   PowerShell 前加调用运算符 `&`),发送并回车;不经 bracketed paste。脏文件不先保存(运行磁盘上的版本,同 VSCode)。
   无标题(未落盘)文件 → 提示「只能在终端中运行磁盘上的文件」,不新建终端。无法安全引用的路径(控制字符等)→ 提示,不写入。
4. **活动终端**:触发窗口最近使用、仍在运行(未退出)的终端;popout 子窗里没有 → 主窗的;主窗也没有 → 任一 popout 子窗里
   最近使用的(**4b**,VSCode `getActiveOrCreateInstance` 取全局活动终端、不分窗口);都没有 → 新建一个
   (`createUserTerminal`,与 ⌘T 同一流程;新建的终端照常获焦)。新建在途时再次触发(连按两次)→ 等同一个终端、两次都写进它,不各建一个(边界审计第 120 轮)。已有终端:在其所在组里露出(不是该组正显示的面板时切到它),
   不激活该组、不动焦点(VSCode `revealActiveTerminal(preserveFocus)`);终端与触发命令的活动面板(编辑器)同组时不切过去
   (刻意差异:切过去会盖住正在用的编辑器并把焦点交给终端)。
5. **写入**:走终端既有写入通道 `coApi.terminal.write`(会话只允许本窗口、单次 ≤ 2MB 等规则照旧);写入失败(`ok:false`
   或 IPC reject)→ 提示,不切面板。
6. **超过单次上限**(VSCode `sendText` 不限长度):整段数据(已包好粘贴标记、换行转回车)按 UTF-8 字节切成每块 ≤
   `TERMINAL_WRITE_MAX_BYTES` 的块,块数组**一次** `terminal:write` 发出,main 在同一次调用里按序交给 PTY 写队列(VSCode
   `sendText` 整段一次 `processManager.write`):期间用户在终端里打的字只出现在整段之后,不插进粘贴内容 / 行首。只在码点边界切
  (代理对不拆开),bracketed paste 标记不拆开且只包整体一次。超过 `TERMINAL_WRITE_MAX_CHUNKS`(32 块 ≈ 64MB)→ 提示「所选文本
   太大」,不写;这一判断在取 / 建终端**之前**按最坏情况(含粘贴标记)做:没有运行中终端时不为一次必然失败的运行新建
   终端(不切出空终端盖住编辑器)。写入失败 → 提示失败(已写出的部分不撤回)。

## 规范文件

- `run-in-terminal.spec.ts` — 1–6(含 2c、4b)
- e2e `tests/e2e/terminal-run-in-terminal.spec.ts` — 含 2c「设置页挡住编辑器组」「终端挡住编辑器组」
- `milkdown-selection.spec.tsx` — 2b(真实 Crepe)
