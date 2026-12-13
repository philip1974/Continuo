// 最小 MCP 客户端:经 scripts/continuo-mcp-stdio.mjs 连本实例的 <userData>/mcp.sock(不发 hello → 主窗)。只连 e2e 自己启动的实例。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from './launch';

type RpcReply = { result?: { content?: Array<{ text: string }>; isError?: boolean } };

export class McpClient {
  private readonly proc: ChildProcessWithoutNullStreams;
  private buf = '';
  private id = 0;
  private readonly waiters = new Map<number, (msg: RpcReply) => void>();

  constructor(socket: string) {
    this.proc = spawn(process.execPath, [path.join(REPO_ROOT, 'scripts/continuo-mcp-stdio.mjs')], {
      env: { ...process.env, CONTINUO_MCP_SOCKET: socket, CONTINUO_WINDOW_ID: '', CONTINUO_MCP_TOKEN: '' },
    });
    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buf += chunk.toString('utf8');
      for (let i = this.buf.indexOf('\n'); i >= 0; i = this.buf.indexOf('\n')) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        try {
          const msg = JSON.parse(line) as { id?: number };
          if (typeof msg.id === 'number') this.waiters.get(msg.id)?.(msg as RpcReply);
        } catch {
          // 非 JSON 行忽略
        }
      }
    });
  }

  private rpc(method: string, params: unknown): Promise<RpcReply> {
    const id = ++this.id;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise((resolve) => this.waiters.set(id, resolve));
  }

  async init(): Promise<void> {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }

  /** tools/list 的工具名。 */
  async listToolNames(): Promise<string[]> {
    const msg = (await this.rpc('tools/list', {})) as { result?: { tools?: Array<{ name: string }> } };
    return (msg.result?.tools ?? []).map((tool) => tool.name);
  }

  /** 调工具;工具报错时 reject(消息含工具返回的文本)。 */
  async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const msg = await this.rpc('tools/call', { name, arguments: args });
    const text = msg.result?.content?.[0]?.text ?? '';
    if (msg.result?.isError) throw new Error(`${name} failed: ${text}`);
    return JSON.parse(text) as T;
  }

  close(): void {
    this.proc.kill();
  }
}
