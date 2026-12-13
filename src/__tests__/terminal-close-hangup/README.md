# 关终端 / 退出应用时挂断 shell(后台作业不成孤儿)

对齐 VSCode:关闭终端时 `TerminalProcess.shutdown` → `_kill()` → node-pty `IPty.kill()`,Unix 上默认信号是 **SIGHUP**
(`unixTerminal.ts`:`process.kill(this.pid, signal || 'SIGHUP')`);退出应用时 pty host 对每个终端同样 `kill()`。
shell 收到 SIGHUP 会先把 SIGHUP 转发给它的全部作业(含 `cmd &` 后台作业)再退出;此前 Continuo 关 tab 先写 Ctrl+C、3 秒后
SIGKILL shell,退出应用直接 SIGKILL —— shell 来不及挂断作业,`sleep 600 &` 被 init 收养继续跑。

1. **关闭终端 tab / 关窗**(`kill`):立即向该会话 pty 的 shell 进程发 SIGHUP(不再写 Ctrl+C);3 秒后仍未退出再 SIGKILL
   (兜底,忽略 SIGHUP 的 shell)。
2. **强杀**(`forceKill`:撤销 agent 授权 / 创建回滚):本地状态同步清理;先 SIGHUP,500ms 后仍未退出再 SIGKILL。
3. **退出应用**(`cleanupAll`):同时挂断全部 shell,至多等 500ms 让它们退出(通常几十 ms;全部退出即不再等),再 SIGKILL
   仍在的。不明显拖慢退出。
4. **只发给本会话 pty 的 shell pid**,且只在 SessionManager 仍登记该会话(未退出、pid 未回收)时发;拿不到 pid 时退回原行为
   (关 tab 写 Ctrl+C、强杀 / 退出立即 SIGKILL)。
5. **Windows**:无 SIGHUP(conpty),保持原行为。
6. **退出码**:shell 被信号 N 终止(node-pty 此时给 exitCode 0、signal N)→ 会话退出码记 **128 + N**(shell `$?` 的约定;
   挂断后即 129),MCP `list_sessions` 的 `exit_code` 与终端里的退出说明都按它;正常退出照记退出码。同步强杀 / 宽限期满仍记 -1。

刻意差异:VSCode 不做 SIGKILL 兜底;Continuo 保留(忽略 SIGHUP 的 shell 不至于残留)。VSCode 只取 node-pty 的 exitCode
(被信号终止记 0,`terminalProcess.ts` 的 `ptyProcess.onExit`);Continuo 记 128 + N,不把被信号终止冒充正常退出
(user 会话因此不按「退出码 0」静默关闭,写退出说明)。

规范:`terminal-close-hangup.spec.ts`;真实 PTY:`tests/e2e/terminal-vscode-parity.spec.ts`(`kill -9 $$` → 退出说明显示 137)
