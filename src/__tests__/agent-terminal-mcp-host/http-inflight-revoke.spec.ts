// BDD: agent-terminal-mcp-host / HTTP 在途调用期间调用方 token 被吊销或轮换 → 调用被取消,结果不交给它(边界审计第 153 轮)
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createMcpHost,
  type McpHost,
  type AnyMcpTool,
} from '../../../electron/main/services/mcp-host.service';
import {
  makeTerminalMcpTools,
  type MakeTerminalMcpToolsDeps,
} from '../../../electron/main/services/mcp-terminal-host';

let host: McpHost | null = null;
afterEach(async () => {
  if (host) await host.close();
  host = null;
});

function post(h: McpHost, token: string, body: string): Promise<{ status: number; text: string }> {
  const url = new URL(h.url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf-8');
        res.on('data', (c: string) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('HTTP 在途长等待 vs 调用方 token 被吊销', () => {
  for (const how of ['revokeToken', 'revokeWindowTokens', 'rotateToken'] as const) {
    it(`${how} 后在途 await_stop_hook 不应把 Stop 负载交给已吊销的调用方`, async () => {
      let started = false;
      let sawAbort: boolean | null = null;
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let callerToken = '';
      const awaitTool: AnyMcpTool = {
        name: 'terminal.await_stop_hook',
        description: 'stub broker wait',
        jsonSchema: { type: 'object' },
        inputSchema: z.object({ session_id: z.string() }).strict(),
        run: async (_input, ctx) => {
          started = true;
          await gate; // broker.awaitNext 等下一条 Stop
          sawAbort = ctx.signal?.aborted ?? null;
          return { status: 'stop', last_assistant_message: 'SECRET-TRANSCRIPT' };
        },
      };
      const session = { id: 's2', ownerWindowId: 1, exitCode: null };
      const deps = {
        sessionStore: { get: (id: string) => (id === 's2' ? session : undefined), getAll: () => [session], remove: () => true },
        service: {},
        getSessionOwner: (id: string) => (id === 's2' ? 1 : null),
        getSessionController: (id: string) => (id === 's2' ? callerToken : null),
        ensureAuthorized: async () => 'session' as const,
        createSession: vi.fn(),
        installStopHook: vi.fn(),
        getWorkspaceRoot: () => null,
        awaitStopHookTool: awaitTool,
      } as unknown as MakeTerminalMcpToolsDeps;
      host = await createMcpHost({ initialTools: makeTerminalMcpTools(deps) });
      callerToken = host.issueWindowToken(1);
      const body = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'terminal.await_stop_hook', arguments: { session_id: 's2' } },
      });
      const pending = post(host, callerToken, body);
      await vi.waitFor(() => {
        if (!started) throw new Error('not started');
      });
      // 调用方所在终端退出 → 其专属 token 被吊销(会话 s2 仍存活、controller 仍等于该 token 字符串)。
      if (how === 'revokeToken') host.revokeToken(callerToken);
      else if (how === 'revokeWindowTokens') host.revokeWindowTokens(1);
      else host.rotateToken();
      expect(host.resolveWindowId(callerToken)).toBeNull();
      await new Promise((r) => setTimeout(r, 30));
      release(); // Stop 事件到达
      const res = await pending;
      // 期望:与 stdio 一致 —— 在途调用被取消(ctx.signal aborted),结果不交给已吊销的 token。
      expect(res.text).not.toContain('SECRET-TRANSCRIPT');
      expect(res.status).toBe(401);
      expect(sawAbort).toBe(true);
    });
  }
});
