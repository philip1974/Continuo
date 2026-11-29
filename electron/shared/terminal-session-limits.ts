// 终端会话数量上限,main(reservation 双闸,E235)+ renderer(IPC ingress 计数闸,E292)单一来源。
//
// 跨进程单一来源放 electron/shared(renderer 不可 import main;此前 MAX_TERMINAL_SESSIONS_GLOBAL 是
// main terminal-sessions.service.ts 的本地 const,renderer ingress 无对应上限 → 畸形/有 bug 的 main 推送
// 超 256 的 sessions 数组时 renderer 无界遍历 + 入 store + 渲染 tab)。值远超任何正常人工/agent 并发终端数。

export const MAX_TERMINAL_SESSIONS_GLOBAL = 256; // 全局会话上限
export const MAX_TERMINAL_SESSIONS_PER_WINDOW = 64; // 单窗口会话上限

/**
 * 单次写入 PTY 的真实 UTF-8 字节上限:terminal:write IPC(terminal.ipc)与 MCP send_input / send_text
 *(mcp-tools-terminal)共用同一下游写入;renderer 终端拖放据此推导字符上限。
 */
export const TERMINAL_WRITE_MAX_BYTES = 2_000_000;

/**
 * 一次 terminal:write 可带的块数上限(data 为块数组时;每块仍 ≤ TERMINAL_WRITE_MAX_BYTES):总量 ≤ 32 × 2MB ≈ 64MB。
 * 在终端中运行所选文本把超过单次上限的选区切块后整段一次 IPC 发出,main 在同一次调用里按序同步交给 PTY 写队列
 *(VSCode sendText 整段一次 processManager.write),期间用户按键等其它写入插不进中间。
 */
export const TERMINAL_WRITE_MAX_CHUNKS = 32;
