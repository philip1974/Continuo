# terminal-ipc (M-Terminal Step T2)

行为契约:**terminal.* IPC 通道契约层**:schemas / 通道常量 / handler 接线。
handler 真行为(node-pty spawn / write / resize)需 PTY 运行时,留 E2E 验证;
本主题只测**契约层**:schema 接受 / 拒绝什么、handler 校验 has(id) 与 shell 白名单逻辑。

## 边界(避免重复测试)

| 已被覆盖的不再测 | 在哪 |
|---|---|
| safeHandle 通用语义(senderFrame / IpcResult / code 透传) | `ipc-safe-handle` |
| safeTruncate 截断纯函数 | `terminal-service` |

## 通道清单

| Channel | schema | data |
|---|---|---|
| `terminal:create` | `{ shell?, args?, cwd?, env? }` | `{ id }` |
| `terminal:write` | `{ id, data: string ≤ 2M 字节 \| (string ≤ 2M 字节)[] 1–32 块 }` | `void` |
| `terminal:resize` | `{ id, cols 1-1000, rows 1-500 }` | `void` |
| `terminal:data` | event push | `(id, data)` |
| `terminal:sessions_changed` | event push | 本窗口会话快照(退出状态 = 各会话的 `exitCode`,无单独的退出事件) |

## 关键行为

- TERMINAL_CHANNELS 常量字符串与契约一致,值唯一,前缀 `terminal:`
- schemas .strict() 拒未知字段
- write data 超 2M 字节 → schema fail;块数组(在终端中运行超大选区)每块同此上限、1–32 块(总量 ≤ 64MB),空数组 / 超块数 → fail。
  块数组在同一次调用里同步依次交给 PTY 写队列(VSCode sendText 整段一次写入),之后到达的写入(用户按键)排在整段之后;任一块失败 →
  `TERMINAL_WRITE_FAILED`(`terminal-window-isolation.spec.ts`)
- resize cols/rows 出范围 → schema fail
- isAllowedShell 白名单(沿用 Mind):`/bin/{zsh,bash,sh,fish}` + `/usr/{bin,local/bin}` + `/opt/homebrew/bin/` + Win 三件套
- getDefaultShell:Win 默认 powershell.exe;Unix 优先 `$SHELL`,降级 `/bin/zsh`
- makeCreateHandler:
  - shell 不在白名单 → 抛 `TERMINAL_FORBIDDEN_SHELL`
  - cwd 缺失 → 回退调用方窗口的 workspace 根,无则抛 `TERMINAL_CWD_UNRESOLVED`(不回退家目录)
  - 注入的 service.createTerminal 被调一次,id 由 generateId 决定
  - **sessionStore.add 入参附 `ownerWindowId: win.id`**(Issue #28 Phase 1)
  - Windows:input.env 与内部 MCP env 合并大小写不敏感,内部键的大小写变体不能并存覆盖(`terminal-ipc.spec.ts`)
- PTY env 合并(`pty-env-path-case.spec.ts`):Windows 上 process.env / 终端身份变量 / 调用方 env / 会话内部键
  逐层合并时同名(忽略大小写)只留后者;非 Windows 等同普通展开
- makeListSessionsHandler:
  - 签名 `(input: { ownerWindowId: number })`,**不**接受 renderer 自报字段
  - 调 `sessionStore.getAll({ ownerWindowId })` 过滤
  - registerTerminalIpc 注册时走 `ipcMain.handle` 包装,从 `event.sender → BrowserWindow.id` 推断 ownerWindowId 后传入
- makeWindowClosedCleanup(Issue #28 Phase 1):
  - 工厂返回 `(ownerWindowId) => void`
  - 调 `sessionStore.removeByOwner(ownerWindowId)` 摘 metadata
  - 对返回的每个 id,若 `service.has(id)` 则 `service.kill(id)`
- terminal 控制类 handler:
  - `write/resize/remove/updateCwd/readHistory` 都必须由 sender window 推断 owner
  - 非 owner 操作现有 session 时抛 `TERMINAL_NOT_FOUND`,不写 PTY、不删 metadata

- sessions_changed 广播(`sessions-changed-skip-unchanged.spec.ts`):
  - 按窗口记录上次发出的 owner 过滤快照;长度与每个会话对象引用都相同 → 跳过该窗口(会话对象不可变,变化即整体替换)
  - 没有记录的窗口(新窗口)一定发送,含空快照
  - 窗口 `closed` 与 renderer 拉取 `list_sessions`(初始化 / reload)时清记录,下一次广播无条件发送

## 不在本主题验证

- node-pty spawn 真行为(留 E2E)
- 多 session 并发(留 T3 store + T5 集成)
- writeHandler / resizeHandler 真调 service 的 PTY 细节(只测 owner 入口和调用形状)
- 跨 window 隔离的端到端 invariant(在 `terminal-window-isolation` 主题)
