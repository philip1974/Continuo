# terminal-clear-buffer — 清除终端同时清空回放缓冲

对齐 VSCode `TerminalInstance.clearBuffer()`(`src/vs/workbench/contrib/terminal/browser/terminalInstance.ts`):先
`processManager.clearBuffer()` → pty host `PersistentTerminalProcess.clearBuffer()`(`src/vs/platform/terminal/node/ptyService.ts`)
把重连 / 重新加载窗口时回放用的序列化 xterm 也 `clear()`,再清前端 xterm。此前只清前端 xterm,main 侧 1 MiB 回放缓冲原样保留,
重新加载窗口 / popout / 重挂载时清除前的输出整段回放回来。

## 行为契约

1. **renderer**:`terminal.clear`(⌘K)与终端右键「清除」共用 `useTerminal` 的 `clear` 句柄:先 xterm `clear()`(保留光标所在行),
   再经 `terminal:clear_buffer` 请 main 在该会话的回放缓冲里记下清除点。IPC 失败 / 异常静默(屏幕已清,只影响之后的回放)。
2. **回放与实时清除等价**:main(`terminal.service.clearBuffer`)不切掉原始输出,只记清除点 —— 清除时的累计偏移(在途批次先发出,
   清除点含它;之间无输出的重复清除只记一次),快照带 `clearOffsets`(未清除过时缺省;被 1 MiB ring buffer 挤掉的不再带出,
   `truncated` / reset 前缀 / `startOffset` / `dimensions` 照旧)。renderer 回放(`history-replay`)按尺寸边界与清除点分段,
   写到每个清除点、等 xterm 解析完后调 `clear()`,与实时清除是同一调用:
   - 全屏程序(备用屏幕,如 less)里清除只清备用屏幕,退出程序后主缓冲里清除前的 shell 输出仍在;清除点前的模式设置
     (`?1049h`、颜色、光标键 / 鼠标上报、bracketed paste)照常生效;
   - 只保留光标所在的**一个显示行**:无结尾换行的输出(zsh PROMPT_SP 用空格折行)、折行的长命令行不随回放复活。

   按原始字节流在「最后一个换行之后」切片无法等价于 `clear()`(既丢模式设置,又按逻辑行而非显示行保留),故不采用。
   已退出会话保留的回放(`terminal-exited-history`)清除时记下退出时的末尾偏移。未知会话 no-op。
3. **MCP 不受影响**(刻意差异,VSCode 无对应):`terminal.read_output` 按 `since_seq` 游标增量读 server-node 缓冲,用户清屏不清它
   —— agent 驱动终端时不因用户 ⌘K 丢命令输出。
4. **IPC**:`terminal:clear_buffer`(`{ id }`)只允许本窗口的会话(同其它 terminal IPC)。popout / 重挂载都按会话读回放,一致。

## 规范文件

- `clear-buffer-main.spec.ts` — 2(main 记清除点)、3、4
- `clear-buffer-replay.spec.ts` — 2(真实 xterm 对照实时清除与回放)
- `clear-buffer-renderer.spec.tsx` — 1
- e2e `tests/e2e/terminal-vscode-parity.spec.ts`「⌘K 清除后重新加载窗口不再回放清除前的输出」「less 里 ⌘K 后重新加载窗口」
  「无结尾换行的输出 ⌘K 后重新加载窗口」
