# truncate-surrogate-pairs(截断不切开代理对)

行为契约：按 UTF-16 码元上限截断、截断结果会被显示 / 保存 / 发送的地方，切点正好落在 emoji 等补充平面字符中间时
整个字符丢掉，不留孤立的高位代理(显示成 �、UTF-8 编码成 EF BF BD、部分客户端解码时报错)。单一来源
`electron/shared/slice-code-units.ts` `sliceCodeUnits`(结果仍 ≤ 上限)。

## 覆盖的截断

| 位置 | 上限 |
|---|---|
| 搜索视图「包含 / 排除的文件」(输入与会话恢复)`src/panels/Search/search-store.ts` | `SEARCH_GLOB_MAX` |
| agent 授权弹窗的命令等详情 `clipAgentAuthDetails`(`electron/shared/agent-auth-channels.ts`) | `AGENT_AUTH_DETAIL_MAX` |
| `terminal.await_stop_hook` 结果的 `last_assistant_message` 等字段 `parseStopPayload` | `LAST_MSG_MAX` / `FIELD_MAX` |
| 输出通道的超长行 / 单次写入 / 通道名(`src/__tests__/plugin-output-channel/`) | `OUTPUT_*_MAX` |
| 通知正文(本地 notify 与插件 SDK `notifications.show` 的唯一入口)`src/notifications/notify.ts`(`unified-toast-notification/`) | `NOTIFY_MESSAGE_MAX` |
| 资源管理器装饰合并后的 tooltip `ExplorerDecoratorRegistry`(`explorer-decorator/`) | `DEC_TOOLTIP_TOTAL_MAX` |
| 文本设置值(`SettingItemRegistry` / `values-store`) | `SI_TEXT_VALUE_MAX` / `MAX_SETTING_TEXT_LEN` |
| 插件 MCP 工具错误回复 `makeInvokeErrorReply`(发给外部 MCP 客户端) | `MESSAGE_MAX` / `CODE_MAX` |
| 拼接后的错误消息 `capJoinedMessagesFrom` | `MAX_JOINED_LENGTH` |
| 插件市场评论字段 `clampStr`、设置页文本草稿 `SettingItemRow` | 各自上限 |
| MCP 错误消息回显的 session_id `truncateSessionIdForEcho`;manifest 校验问题参数、插件语法错误消息 | `SESSION_ID_ECHO_MAX` / `ISSUE_PARAM_MAX` / `SYNTAX_MESSAGE_MAX` |

## 规范

- `truncate-surrogate-pairs.spec.ts`
