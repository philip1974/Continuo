# terminal-clear-buffer — 清除终端同时清空回放缓冲

对齐 VSCode `TerminalInstance.clearBuffer()`(`src/vs/workbench/contrib/terminal/browser/terminalInstance.ts`):先
`processManager.clearBuffer()` → pty host `PersistentTerminalProcess.clearBuffer()`(`src/vs/platform/terminal/node/ptyService.ts`)
把重连 / 重新加载窗口时回放用的序列化 xterm 也 `clear()`,再清前端 xterm。此前只清前端 xterm,main 侧 1 MiB 回放缓冲原样保留,
重新加载窗口 / popout / 重挂载时清除前的输出整段回放回来。

## 行为契约

1. **renderer**:`terminal.clear`(⌘K)与终端右键「清除」共用 `useTerminal` 的 `clear` 句柄:先 xterm `clear()`(保留光标所在行),
   再经 `terminal:clear_buffer` 请 main 清空该会话的回放缓冲。IPC 失败 / 异常静默(屏幕已清,只影响之后的回放)。
2. **main 回放**(`terminal.service.clearBuffer` + `getBufferSnapshot`):在途批次先发出;回放从清除时光标所在行(最后一个换行之后)
   的行首起 —— 对应 xterm `clear()` 保留的提示行。之后的输出照常追加。清除点之后不再标 `truncated`、不加 reset 前缀;
   `startOffset` / `dimensions` 从清除点起,与实时推送的偏移衔接不变(见 `terminal-history-replay-dedup`)。
   已退出会话保留的回放(`terminal-exited-history`)同样只留光标所在行。未知会话 no-op。
3. **MCP 不受影响**(刻意差异,VSCode 无对应):`terminal.read_output` 按 `since_seq` 游标增量读 server-node 缓冲,用户清屏不清它
   —— agent 驱动终端时不因用户 ⌘K 丢命令输出。
4. **IPC**:`terminal:clear_buffer`(`{ id }`)只允许本窗口的会话(同其它 terminal IPC)。popout / 重挂载都按会话读回放,一致。

## 规范文件

- `clear-buffer-main.spec.ts` — 2、3、4
- `clear-buffer-renderer.spec.tsx` — 1
- e2e `tests/e2e/terminal-vscode-parity.spec.ts`「⌘K 清除后重新加载窗口不再回放清除前的输出」
