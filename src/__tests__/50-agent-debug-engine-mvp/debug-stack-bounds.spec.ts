// BDD: 50-agent-debug-engine-mvp / 适配器返回的栈帧 / 作用域不可信:帧数按 levels 截、名称按字节截、作用域条数有上限(边界审计第 158 轮)
// @vitest-environment node
// debug.stack / debug.scopes(MCP)与 Debug 面板的 debug:getStack 都经 DebugService.stackTrace / scopes:
// - 适配器不守 levels(回了比请求多的帧)时,应只取请求的 levels 帧(现状:10 万帧原样返回 ≈ 8.3MB,面板 1 万帧渲染 2 秒);
// - 帧名 / 作用域名来自被调试程序(JS 函数名可任意长),应按字节截断(同 evaluate 64KiB、variables 的 max_string_bytes;
//   现状:20 帧 × 38 万字符 ≈ 7.6MB 原样交给 agent);
// - 作用域条数应有上限。
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const platform = () => (actual.platform() === 'win32' ? 'linux' : actual.platform());
  return { ...actual, default: { ...actual, platform }, platform };
});

import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';
import { DEBUG_STACK_LEVELS_DEFAULT, DEBUG_STRING_BYTES_DEFAULT } from '../../../electron/shared/mcp-debug-schemas';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  readonly commands: string[] = [];
  body: (command: string) => DapJson | undefined = () => undefined;
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private seq = 1;
  async spawnServer(): Promise<this> {
    return this;
  }
  async connectToServer(): Promise<this> {
    return this;
  }
  createChildSession(): DebugDapClientLike {
    throw new Error('no child sessions in this fake');
  }
  setStartDebuggingHandler(): void {}
  on(eventName: string, callback: (event: DapEventMessage) => void): () => void {
    const set = this.handlers.get(eventName) ?? new Set();
    set.add(callback);
    this.handlers.set(eventName, set);
    return () => set.delete(callback);
  }
  waitForEvent(eventName: string): Promise<DapEventMessage> {
    return new Promise((resolve) => {
      const off = this.on(eventName, (event) => {
        off();
        resolve(event);
      });
    });
  }
  async sendRequest(command: string): Promise<DapResponseMessage> {
    this.commands.push(command);
    if (command === 'initialize') queueMicrotask(() => this.emit('initialized', {}));
    const body: DapJson = command === 'threads' ? { threads: [{ id: 0, name: 'main' }] } : (this.body(command) ?? {});
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body };
  }
  sendRequestNoWait(command: string): void {
    this.commands.push(command);
  }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> {
    return this.dispose();
  }
  emit(eventName: string, body: DapJson): void {
    const event: DapEventMessage = { seq: this.seq++, type: 'event', event: eventName, body };
    for (const callback of this.handlers.get(eventName) ?? []) callback(event);
  }
}

async function stoppedSession(): Promise<{ service: DebugService; client: FakeClient; id: string }> {
  const clients: FakeClient[] = [];
  const service = new DebugService({
    createDapClient: () => {
      const client = new FakeClient();
      clients.push(client);
      return client;
    },
    processOps: {
      processInfo: async () => ({ pid: 4242, ppid: 1, pgid: 4242, command: 'fake-adapter' }),
      pidsInProcessGroup: async () => [],
      terminateProcessGroup: async () => [],
    },
    workspace: { getWorkspaceRoot: () => '/', realpath: async (p: string) => p },
    resolveNodeRuntime: async () => '/usr/bin/node',
  });
  service.setEventSink({ emit: () => {}, emitWindowEvent: () => {} });
  const { session_id: id } = await service.launchSession(
    { program: '/repo/app.js', cwd: '/repo' },
    { ownerWindowId: 7, controllerToken: 'agent-a' },
  );
  const client = clients[clients.length - 1]!;
  const waiting = service.waitForStop(id, { timeoutMs: 5_000 });
  await vi.waitFor(() => expect(client.commands).toContain('launch'));
  client.emit('stopped', { reason: 'breakpoint', threadId: 0 });
  await waiting;
  return { service, client, id };
}

afterEach(() => debugSessions._reset());

describe('debug.stack / debug.scopes 返回体有界(适配器 / 被调试程序给出的内容不可信)', () => {
  it('适配器回的帧比请求的 levels 多 → 只取 levels 帧', async () => {
    const { service, client, id } = await stoppedSession();
    client.body = (command) =>
      command === 'stackTrace'
        ? {
            stackFrames: Array.from({ length: 10_000 }, (_, i) => ({ id: i, name: 'recurse', line: i + 1, source: { path: '/repo/app.js' } })),
            totalFrames: 10_000,
          }
        : undefined;
    const explicit = await service.stackTrace(id, { startFrame: 0, levels: 5 });
    expect(explicit.frames.length).toBeLessThanOrEqual(5);
    // Debug 面板的 debug:getStack 不传 levels → 默认帧数
    const panel = await service.stackTrace(id, {});
    expect(panel.frames.length).toBeLessThanOrEqual(DEBUG_STACK_LEVELS_DEFAULT);
  });

  it('帧名 / 源码路径超长 → 按字节截断(每个字段不超过 DEBUG_STRING_BYTES_DEFAULT)', async () => {
    const { service, client, id } = await stoppedSession();
    client.body = (command) =>
      command === 'stackTrace'
        ? {
            stackFrames: Array.from({ length: 20 }, (_, i) => ({
              id: i,
              name: 'n'.repeat(380_000),
              line: 1,
              source: { path: `/repo/${'p'.repeat(380_000)}.js` },
            })),
          }
        : undefined;
    const out = await service.stackTrace(id, { startFrame: 0, levels: 20 });
    for (const frame of out.frames) {
      expect(Buffer.byteLength(frame.name)).toBeLessThanOrEqual(DEBUG_STRING_BYTES_DEFAULT + 8);
    }
    // 20 帧 × (名称 + 路径) 各 ≤ 64KiB → 总量远小于 4MB(现状 ≈ 15MB)
    expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThan(4 * 1024 * 1024);
  });

  it('作用域 10 万个 / 名称 1MB → 条数与名称有界', async () => {
    const { service, client, id } = await stoppedSession();
    client.body = (command) =>
      command === 'scopes'
        ? { scopes: Array.from({ length: 100_000 }, (_, i) => ({ name: `Scope${i}`, variablesReference: i + 1, expensive: false })) }
        : undefined;
    const many = await service.scopes(id, { frameId: 1 });
    expect(Buffer.byteLength(JSON.stringify(many))).toBeLessThan(1024 * 1024); // 现状 ≈ 6.8MB
    client.body = (command) =>
      command === 'scopes' ? { scopes: [{ name: 's'.repeat(1_000_000), variablesReference: 1, expensive: false }] } : undefined;
    const long = await service.scopes(id, { frameId: 1 });
    expect(Buffer.byteLength(long.scopes[0]!.name)).toBeLessThanOrEqual(DEBUG_STRING_BYTES_DEFAULT + 8);
  });
});
