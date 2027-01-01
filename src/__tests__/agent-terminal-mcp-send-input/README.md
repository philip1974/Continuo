# agent-terminal-mcp-send-input (Agent Terminal MCP Phase 3)

行为契约:**`terminal.send_input` MCP tool**:agent 写字节给已存在 PTY。
内部走 `preparePtyData`:**unescape 字面 escape + LF→CR**(参考维护者早期原型),
让 LLM 误传 `\\n` 字面 / 真 `\n` 都能正确触发 raw mode TUI 的 Enter。
工厂本身不调 ensureAuthorized;授权(S2)与 capability(S3)门控由 mcp-terminal-host 统一包装,见 `mcp-tool-gates/`
(未授权会弹窗;要拒绝 agent 控制 → revoke,持旧 token 立刻 401)。

`send_text` / `press_key` 是 P4+ c 方案的清晰替代;`send_input` 仍保留作 advanced
接口(发复杂 escape 序列;会做 LF→CR 与字面转义解码,不适合任意二进制)。

> 配套:`doc/17-agent-terminal-mcp.md`(维护者本地文档,未公开) §5.2

## 模块

| 文件 | 职责 |
|---|---|
| `electron/shared/mcp-terminal-schemas.ts` | sendInputInput / sendInputOutput zod |
| `electron/main/services/mcp-tools-terminal.ts` | `makeSendInputTool` 工厂 |

## 输入 / 输出

```ts
input: {
  session_id: string,    // PTY id
  data: string,          // 写入字节,可含 \n / \x03(Ctrl+C)/ \x04(Ctrl+D) 等控制字符
}
output: {}               // 无 payload(成功即 ok)
```

`data` 按 UTF-8 字节限长(`SEND_DATA_MAX_BYTES`,与 IPC writeInputSchema 同口径)。

## 关键行为

### Schema

- `sendInputInputSchema`:
  - `{session_id, data}` 全填 → ok
  - 缺 session_id / session_id 空 → fail
  - 数据超 2M 字符 → fail(协议原 schema;工具自己的 `tool.inputSchema` 另按 UTF-8 字节限长)
  - 未知字段 → fail(strict)
- `sendInputOutputSchema`:
  - `{}` → ok
  - 含字段 → fail(strict)

### `makeSendInputTool(deps)` 行为

deps:
```ts
{
  has: (sessionId: string) => boolean;
  write: (sessionId: string, data: string) => boolean;
}
```

- `tool.name === 'terminal.send_input'`
- `tool.inputSchema` 是 Continuo 本地收窄后的 schema(基于协议 `sendInputInputSchema`,见 E202/E203/E205/E220),不是协议原 schema
- `tool.run({session_id, data})`:
  1. `has(session_id) === false` → 抛 `TERMINAL_SESSION_NOT_FOUND`
  2. data 经 `preparePtyData` 处理(LF→CR + 字面 escape unescape)
  3. 调 `write(session_id, processed)`,成功 → 返回 `{}`
  4. write 返回 false(罕见,PTY 刚死)→ 抛 `TERMINAL_SESSION_NOT_FOUND`
- 工厂本身不调 ensureAuthorized(授权(S2)与 capability(S3)门控由 mcp-terminal-host 统一包装,见 `mcp-tool-gates/`)

### preparePtyData 行为(纯函数 export)

| 输入 | 输出 | 说明 |
|---|---|---|
| `'hello'` | `'hello'` | 普通文本不变 |
| `'ls\n'` | `'ls\r'` | LF→CR(raw mode TUI Enter) |
| `'ls\r'` | `'ls\r'` | 已是 CR 不动 |
| `'yes\r\n'` / `'yes\\r\\n'` / `'yes\\x0d\\x0a'` | `'yes\r'` | CRLF(真字符或字面转义)算一次 Enter(VSCode sendText 同),不是两次 |
| `'ls\\n'`(字面双字符) | `'ls\r'` | unescape 后 LF→CR |
| `'\\x03'`(字面四字符) | `'\x03'` | hex unescape 为单字节 |
| `'\x03'`(真 Ctrl+C) | `'\x03'` | 不动 |

## 不在本主题验证

- 真 PTY write 行为(留 E2E)
- 反向 IPC 串联到 stub — 留 E2E
- 控制字符(Ctrl+C 等)的 PTY 端反应 — 由 termService 单测覆盖
