# debug-adapter-temp-dir(调试适配器不在系统临时目录留下空目录)

js-debug 的独立 DAP 服务端(`dapDebugServer.js`)在模块加载时执行
`mkdtempSync(os.tmpdir() + '/vscode-js-debug-')` 作 storagePath,进程退出后从不删除。在 VSCode 里 js-debug 跑在扩展宿主里,
storagePath 用扩展的 `storageUri`(由 VSCode 管理),不走这条路;Continuo 每次调试都单独起一个服务端进程,于是每个会话在用户的
临时目录留下一个 `vscode-js-debug-XXXXXX`(e2e 一天积累六百多个)。

## 行为(`adapter-storage-dir.spec.ts`,真实子进程)

- 适配器加载期间只把 `mkdtempSync(os.tmpdir() + '/vscode-js-debug-')` 这一个调用重定向到本会话私有目录(POSIX 复用 socket
  私有目录;Windows 命名管道 / 显式 socketPath 时另建 `continuo-dap-XXXXXX`);`dispose()` 删除私有目录 → 系统临时目录里不留下任何东西
- 别的前缀的 mkdtemp、`os.tmpdir()` 本身(含模块顶层缓存的值 —— js-debug 用它放被调试程序的检查器管道 `node-cdp.*.sock`,
  换到更深的目录可能超出 unix socket 路径长度上限)都不变;加载完即恢复 `fs.mkdtempSync`
- 不改环境变量(`TMPDIR` / `TMP` / `TEMP` 原样):被调试程序继承的环境与临时目录不变(测试里改 TMPDIR 直接拉起 js-debug,
  被调试程序的检查器管道路径变长,会话起不来)
- 适配器看到的命令行参数位置不变:`argv[1]` = 适配器脚本路径,`argv[2]` = 监听端点
