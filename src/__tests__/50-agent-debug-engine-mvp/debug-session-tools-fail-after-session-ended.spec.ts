// @vitest-environment jsdom
// BDD: agent-debug-engine / 调试会话已结束(父连接报 terminated;会话保留到名额满才回收)后,set_breakpoint / remove_breakpoint /
//   evaluate / scopes / variables / continue / step_over / stack 不再向 adapter 发任何请求;除 removeBreakpoint 外均以
//   「debug session terminated / ended」类错误失败(此前 setBreakpoints 报 verified:true、evaluate / scopes / variables 返回空结果冒充成功、
//   continue / step / stack 先发 threads 再报 "no active thread",误导调用方)。removeBreakpoint 只要求不发请求(本地删除可成功)。
// VSCode 依据:DebugSession 在 raw 会话已关闭后 evaluate / scopes / variables / stackTrace / continue 等抛 "No debugger available",
//   不再发给适配器;sendBreakpoints 对无 raw 的会话直接返回,断点只留在模型里。wait_for_stop 已按此返回 endedMessage。(边界审计第 367 轮)

import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  readonly sent: string[] = [];
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private seq = 1;

  async spawnServer(): Promise<this> {
    return this;
  }
  async connectToServer(): Promise<this> {
    return this;
  }
  createChildSession(): DebugDapClientLike {
    throw new Error('no child sessions in this scenario');
  }
  setStartDebuggingHandler(): void {}
  onServerExit(): void {}
  onConnectionLost(): () => void {
    return () => undefined;
  }
  on(eventName: string, callback: (event: DapEventMessage) => void): () => void {
    const set = this.handlers.get(eventName) ?? new Set();
    set.add(callback);
    this.handlers.set(eventName, set);
    return () => set.delete(callback);
  }
  emit(eventName: string): void {
    for (const callback of [...(this.handlers.get(eventName) ?? [])]) {
      callback({ seq: this.seq++, type: 'event', event: eventName, body: {} as DapJson });
    }
  }
  waitForEvent(eventName: string): Promise<DapEventMessage> {
    return new Promise((resolve) => {
      const off = this.on(eventName, (event) => {
        off();
        resolve(event);
      });
    });
  }
  async sendRequest(command: string, args?: DapJson): Promise<DapResponseMessage> {
    this.sent.push(command);
    if (command === 'initialize') setTimeout(() => this.emit('initialized'), 0);
    let body: DapJson = {};
    if (command === 'setBreakpoints') {
      const bps = (args as { breakpoints?: Array<{ line: number }> } | undefined)?.breakpoints ?? [];
      body = { breakpoints: bps.map((bp) => ({ verified: true, line: bp.line })) };
    }
    if (command === 'threads') body = { threads: [] };
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body };
  }
  sendRequestNoWait(command: string): void {
    this.sent.push(command);
  }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> {
    return this.dispose();
  }
}

afterEach(() => {
  debugSessions._reset();
});

async function endedSession() {
  const clients: FakeClient[] = [];
  const service = new DebugService({
    requestTimeoutMs: 5_000,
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
    workspace: { getWorkspaceRoot: () => '/', realpath: async (p) => p },
    resolveNodeRuntime: async () => '/usr/bin/node',
  });
  const { session_id } = await service.launchSession(
    { program: '/repo/app.js', cwd: '/repo' },
    { ownerWindowId: 7, controllerToken: 'a' },
  );
  const adapter = clients[0]!;
  await service.setBreakpoints(session_id, { file: '/repo/app.js', line: 3 });
  const waiting = service.waitForStop(session_id, { timeoutMs: 3_000 }).catch((err: unknown) => err);
  await expect.poll(() => adapter.sent.includes('launch')).toBe(true);
  adapter.emit('terminated');
  await waiting;
  expect(service.listSessions()[0]?.state).toBe('terminated');
  return { service, session_id, adapter };
}

const ENDED = /debug session (terminated|ended)/;

describe('调试会话已结束后,会话工具不再向 adapter 发请求并报会话已结束', () => {
  it('setBreakpoints:报会话已结束,不发 setBreakpoints', async () => {
    const { service, session_id, adapter } = await endedSession();
    const before = adapter.sent.length;
    await expect(service.setBreakpoints(session_id, { file: '/repo/app.js', line: 5 })).rejects.toThrow(ENDED);
    expect(adapter.sent.slice(before)).toEqual([]);
  });

  it('removeBreakpoint:不向 adapter 发 setBreakpoints(本地删除可成功)', async () => {
    const { service, session_id, adapter } = await endedSession();
    const before = adapter.sent.length;
    await service.removeBreakpoint(session_id, { file: '/repo/app.js', line: 3 }).catch(() => undefined);
    expect(adapter.sent.slice(before)).toEqual([]);
  });

  it.each([
    ['evaluate', (s: DebugService, id: string) => s.evaluate(id, { expression: 'x' })],
    ['scopes', (s: DebugService, id: string) => s.scopes(id, { frameId: 1 })],
    ['variables', (s: DebugService, id: string) => s.variables(id, { variablesReference: 1 })],
    ['stackTrace', (s: DebugService, id: string) => s.stackTrace(id, {})],
    ['continue', (s: DebugService, id: string) => s.continue(id, {})],
    ['stepOver', (s: DebugService, id: string) => s.stepOver(id, {})],
  ] as const)('%s:报会话已结束,不发任何请求', async (_name, call) => {
    const { service, session_id, adapter } = await endedSession();
    const before = adapter.sent.length;
    await expect(call(service, session_id)).rejects.toThrow(ENDED);
    expect(adapter.sent.slice(before)).toEqual([]);
  });
});
