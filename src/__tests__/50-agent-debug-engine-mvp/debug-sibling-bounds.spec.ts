// BDD: 50-agent-debug-engine-mvp / 停住原因、变量名 / 类型、断点回执消息同样按字节截断(边界审计第 160 轮)
// BDD: 50-agent-debug-engine-mvp / 适配器 / 被调试程序给出的其它字符串字段(停点原因与描述、求值类型、变量名与类型、断点提示)同样有界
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
  service.setEventSink({ emit: (_w: number, e: unknown) => void events.push(e), emitWindowEvent: () => {} });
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

const events: unknown[] = [];
const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v) ?? '');
const BIG = 'R'.repeat(1_000_000);
/** 单个字段给 1MB 时,返回体应远小于它(帧名 / 作用域名的上限是 4KiB,值是 64KiB)。 */
const LIMIT = 256 * 1024;

describe('debug.* 返回体里其它来自适配器的字符串字段有界', () => {
  it('stopped 事件的 reason / description 1MB → wait_for_stop / list_sessions / 面板事件与快照都有界', async () => {
    const { service, client, id } = await stoppedSession();
    await service.continue(id, {});
    events.length = 0;
    const waiting = service.waitForStop(id, { timeoutMs: 5_000, afterStopSeq: 1 });
    client.emit('stopped', { reason: BIG, description: BIG, threadId: 0 });
    expect(bytes(await waiting)).toBeLessThan(LIMIT); // 现状 ≈ 2.0MB
    expect(bytes(service.listSessions())).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB
    expect(bytes(service.viewSnapshot(7))).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB
    expect(bytes(events)).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB(推给 renderer 的 stopped 事件)
  });

  it('evaluate 的 type 1MB → 有界', async () => {
    const { service, client, id } = await stoppedSession();
    client.body = (command) => (command === 'evaluate' ? { result: 'x', type: BIG, variablesReference: 0 } : undefined);
    expect(bytes(await service.evaluate(id, { expression: '1' }))).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB
  });

  it('变量名 2MB(被调试程序的属性名可任意长)→ 按字节截断', async () => {
    const { service, client, id } = await stoppedSession();
    client.body = (command) =>
      command === 'variables'
        ? { variables: [{ name: BIG + BIG, value: '1', type: 'number', variablesReference: 0 }, { name: 'b', value: '2', type: 'number', variablesReference: 0 }] }
        : undefined;
    expect(bytes(await service.variables(id, { variablesReference: 1 }))).toBeLessThan(LIMIT); // 现状 ≈ 2.0MB
  });

  it('断点回执的 message 1MB → set_breakpoint 结果、面板事件与快照都有界', async () => {
    const { service, client, id } = await stoppedSession();
    events.length = 0;
    client.body = (command) =>
      command === 'setBreakpoints' ? { breakpoints: [{ id: 1, verified: false, line: 3, message: BIG }] } : undefined;
    expect(bytes(await service.setBreakpoints(id, { file: '/repo/app.js', line: 3 }))).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB
    expect(bytes(events)).toBeLessThan(LIMIT); // 现状 ≈ 1.0MB
    expect(bytes(service.viewSnapshot(7))).toBeLessThan(LIMIT); // 现状 ≈ 2.0MB
  });
});
