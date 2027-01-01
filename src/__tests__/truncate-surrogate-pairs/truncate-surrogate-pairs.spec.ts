// BDD: truncate-surrogate-pairs / 截断落在代理对中间时整个字符丢掉，不留孤立的高位代理。见同目录 README。
import { describe, expect, it } from 'vitest';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';
import { AGENT_AUTH_DETAIL_MAX, clipAgentAuthDetails } from '../../../electron/shared/agent-auth-channels';
import { SEARCH_GLOB_MAX } from '../../../electron/shared/workspace-search';
import { LAST_MSG_MAX, parseStopPayload } from '../../../electron/main/services/mcp-tools-hook-bridge';
import { useSearchStore } from '@/panels/Search/search-store';
import { makeInvokeErrorReply } from '../../../electron/shared/plugin-mcp-schemas';
import { capJoinedMessagesFrom } from '../../../electron/shared/cap-joined-messages';
import { truncateSessionIdForEcho } from '../../../electron/main/lib/session-id-echo';
import { capErrorText } from '../../../electron/shared/error-message';
import { searchEditorTitleDetail } from '../../panels/SearchEditor/search-editor-serialization';

/** 恰好让 😀 跨过上限的串:max - 1 个 x 之后接 😀。 */
const straddling = (max: number, tail = 'tail'): string => `${'x'.repeat(max - 1)}😀${tail}`;
const wellFormed = (s: string): boolean => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

describe('sliceCodeUnits', () => {
  it('不超上限原样;切点在代理对中间 → 少截一个;结果 ≤ 上限', () => {
    expect(sliceCodeUnits('abc', 3)).toBe('abc');
    expect(sliceCodeUnits('ab😀', 3)).toBe('ab');
    expect(sliceCodeUnits('a😀b', 3)).toBe('a😀');
  });
});

describe('各处截断', () => {
  it('搜索视图的包含 / 排除', () => {
    useSearchStore.getState().setInclude(straddling(SEARCH_GLOB_MAX, '/**'));
    useSearchStore.getState().setExclude(straddling(SEARCH_GLOB_MAX, '/**'));
    const { include, exclude } = useSearchStore.getState();
    expect(include).toBe('x'.repeat(SEARCH_GLOB_MAX - 1));
    expect(wellFormed(exclude)).toBe(true);
  });

  it('agent 授权详情(命令)', () => {
    const clipped = clipAgentAuthDetails({ command: straddling(AGENT_AUTH_DETAIL_MAX, 'rm -rf') })!;
    expect(clipped.command).toBe('x'.repeat(AGENT_AUTH_DETAIL_MAX - 1));
    expect(clipped.truncated).toEqual(['command']);
  });

  it('插件 MCP 工具的错误回复(发给外部 MCP 客户端)', () => {
    const reply = makeInvokeErrorReply('r', 'E', straddling(8192)) as { message: string };
    expect(reply.message).toBe('x'.repeat(8191));
  });

  it('拼接后的错误消息(zod issues / GraphQL errors)', () => {
    const msg = capJoinedMessagesFrom([straddling(2048)], (s) => s);
    expect(msg).toBe(`${'x'.repeat(2047)}…(truncated)`);
  });

  it('未保存的搜索编辑器标签页标题(查询截成 9 个码元 + ...)', () => {
    expect(searchEditorTitleDetail(null, '# Query: 😀😀😀😀😀😀\n')).toBe('😀😀😀😀...');
  });

  it('IPC / MCP 回传的超长错误文本 capErrorText', () => {
    expect(capErrorText(straddling(8), 8)).toBe(`${'x'.repeat(7)}… (+6)`);
  });

  it('MCP 错误消息里回显的超长 session_id', () => {
    expect(truncateSessionIdForEcho(straddling(256))).toBe(`${'x'.repeat(255)}…`);
  });

  it('await_stop_hook 的 last_assistant_message', () => {
    const payload = parseStopPayload('cc', JSON.stringify({ session_id: 's', last_assistant_message: straddling(LAST_MSG_MAX) }))!;
    expect(payload.lastAssistantMessage).toBe('x'.repeat(LAST_MSG_MAX - 1));
  });
});
