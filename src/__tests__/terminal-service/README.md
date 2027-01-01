# terminal-service (M-Terminal Step T1)

行为契约:**主进程 PTY service 的纯函数部分**(overflow 截断);合批延迟见 terminal-output-latency。
node-pty 真行为(spawn/write/resize/kill)需 Electron 运行时,留 E2E 验证。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/services/terminal.service.ts` | createTerminal/write/resize/interrupt/kill + helpers |

## 关键行为(本主题覆盖)

### `safeTruncate(data, maxBytes)`
- data.length ≤ maxBytes → 原样返回
- 超出 → 保留尾部 maxBytes 字节,前置 `\x1b[0m` 重置 ANSI 状态
- 截断点落在某个 CSI 序列内部(含恰好落在终结符上)→ 截断点向后挪到该序列之后(不留半截色码残片,
  且总字节仍 ≤ maxBytes)
- 字符串序列(OSC / DCS sixel / APC / PM / SOS,到 BEL 或 ST)同样整段跳过，不限回看距离：内联图片 OSC 1337、长链接 OSC 8
  的载荷远超任何固定窗口，截在载荷中间时不把残片当文本显示;同 xterm,字符串序列遇到别的 ESC / CAN / SUB 即结束(很早出现、从未终结的 `ESC ]` 不会让整批输出被当成载荷丢掉)

## 不在本主题验证

- node-pty spawn / write / resize 真行为(留 E2E)
- IPC 接线(留 T2 fs-ipc-bridge 风的 spec)
- 多 session 并发(留 T3 store + T5 集成)
