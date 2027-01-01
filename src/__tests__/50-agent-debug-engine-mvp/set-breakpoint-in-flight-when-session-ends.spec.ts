// @vitest-environment jsdom
// BDD: agent-debug-engine / set_breakpoint 已发起(排队 / 解析真实路径中)期间调试会话结束(父连接报 terminated),轮到它时
//   不再向已结束的 adapter 发 setBreakpoints,并以「debug session terminated / ended」失败,不回 verified:true 冒充成功
//   (add37179c 只在入口查结束,排队 / realpath 之后用 requireRuntime 未复查)。VSCode 依据:sendBreakpoints 对已无 raw 会话的
//   DebugSession 直接返回不下发,断点只留在模型里;不会报已验证。(边界审计第 368 轮)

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
let releaseRealpath: (() => void) | undefined;

describe('set_breakpoint 在途时会话结束', () => {
  it('realpath 期间会话结束:不发 setBreakpoints,报会话已结束', async () => {
    const clients: FakeClient[] = [];
    const gate: { wait?: Promise<void> } = {};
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
      workspace: {
        getWorkspaceRoot: () => '/',
        realpath: async (p) => {
          if (gate.wait) await gate.wait;
          return p;
        },
      },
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

    gate.wait = new Promise<void>((resolve) => {
      releaseRealpath = resolve;
    });
    const pending = service.setBreakpoints(session_id, { file: '/repo/app.js', line: 5 });
    pending.catch(() => undefined);
    adapter.emit('terminated');
    await waiting;
    expect(service.listSessions()[0]?.state).toBe('terminated');
    const before = adapter.sent.length;
    releaseRealpath?.();

    await expect(pending).rejects.toThrow(/debug session (terminated|ended)/);
    expect(adapter.sent.slice(before)).toEqual([]);
  });
});
