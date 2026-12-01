# 终端 shell 可执行文件不存在时报出原因(对齐 VSCode)

`$SHELL`(或调用方传入的 shell)指向不存在的文件 / 目录时,此前新建终端只显示「终端进程已终止,退出代码:1。」:node-pty 在 Unix 上
对不存在的可执行文件不抛错(spawn-helper `execvp` 失败后以 1 退出、没有任何输出)。

VSCode(`src/vs/platform/terminal/node/terminalProcess.ts` `_validateExecutable`)在 spawn 前校验,报
「Path to shell executable "X" does not exist」/「… is not a file or a symlink」(中文语言包「shell 可执行文件“X”的路径不存在」)。

## 分层

- **ContinuoTerminal**(`@continuo-terminal/server-node` `SessionManager.create`,分支 `fix/shell-path-missing`):绝对路径的 shell
  spawn 前 `stat`,不存在 → 抛 `code: 'SHELL_NOT_FOUND'`,不是普通文件 → `code: 'SHELL_NOT_A_FILE'`(英文文案同 VSCode),不 spawn、
  不登记会话。命令名(如 `bash`)仍交给 node-pty 按 PATH 查找。校验(`stat`)是 create 里唯一的 await:期间先登记「创建中」占位,
  `kill` / `dispose` 该 id 标记取消,校验返回后不 spawn、以 `code: 'SESSION_CREATE_CANCELLED'` 拒绝(此前 kill 对未登记 id 空操作,
  随后照常 spawn → 孤儿 PTY)。移植许可登记在 server-node 包 `LICENSE` 末尾的 Third-party notices。
- **Continuo main**(`terminal.service` `createTerminal`):`sm.create` 抛出上述两个 code 时改抛 `TERMINAL_SHELL_NOT_FOUND` /
  `TERMINAL_SHELL_NOT_A_FILE`(message 原样),`details.path` = shell 路径(经 safeHandle 透传给 renderer);本层状态照常回滚。
  其它错误原样上抛。MCP `create_session` 走同一条链,agent 拿到同一 code 与英文 message。
  创建在途时会话被强杀(撤销 agent 授权 → `forceKill`;本层实例已拆除):`sm.create` 拒绝(含 `SESSION_CREATE_CANCELLED`)→ 不再二次回滚,
  抛 `TERMINAL_CREATE_CANCELLED`;`sm.create` 仍成功(server-node 无取消占位的版本)→ 立即 SIGKILL 刚建的会话再抛同一错误,不留孤儿 PTY。
  terminal.ipc 照常删登记、吊销 token;renderer 对该 code 静默。
- **renderer**(`createUserTerminal`):`notify.error`「无法新建终端:shell 可执行文件「X」的路径不存在」——原因取
  `errors.terminal.shell_not_found` / `errors.terminal.shell_not_a_file`(三语,文案取 VSCode 语言包)插入 `details.path`;
  缺路径时退回按 code 本地化的 `errors.TERMINAL_SHELL_*`(不带占位符,同 `file-failure-reason` 守卫)。错误码只进 toast 的 opts。

## 向后兼容

ContinuoTerminal 未合入该分支时 `sm.create` 照旧成功、shell 随即以 1 退出 → 仍显示退出说明(与修复前相同),Continuo 侧不出错。
e2e(`tests/e2e/terminal-shell-missing.spec.ts`)在所用 server-node 尚无该校验时跳过。

## 刻意差异

- VSCode 把启动失败写在终端面板里(「终端进程启动失败: …」);Continuo 新建失败一律走错误 toast(既有 create_failed 机制),不开空终端。
- 只校验绝对路径,不移植 VSCode `findExecutable` 的 PATH 查找;起始目录由 Continuo main 另行校验(`TERMINAL_CWD_UNRESOLVED`),
  server-node 不移植 `_validateCwd`。
- 目录路径报「… is not a file or a symlink」(`SHELL_NOT_A_FILE`);VSCode 的 `findExecutable`(`src/vs/base/node/processes.ts`
  `fileExistsDefault` 把目录当不存在)报「… does not exist」。两条英文文案与 VSCode 相同,只是目录用的是另一条(不改行为)。
