// @vitest-environment jsdom
// BDD: agent-debug-engine / 程序首次起跑(configurationDone 已发出、应答未到)时会话被停止(debug.disconnect / 关窗 / 吊销)或 adapter
// 报 terminated → configurationDone 随后应答,也不得再向 adapter 发 launch(否则被调试程序在用户已停止 / 会话已结束后才真正跑起来)。
// 期望:disconnect 请求之后、terminated 事件之后,adapter 不再收到 launch。
// VSCode 依据:RawDebugSession.disconnect 置 inShutdown 后,send() 对后续请求静默完成而不再发给适配器;会话结束(onDidExitAdapter /
// terminated)后 DebugSession 不再发启动类请求。(边界审计第 364 轮)

import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';

/** adapter 按请求顺序应答:configurationDone 先挂起,收到 disconnect 时先回它、再回 disconnect。 */
class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  readonly sent: string[] = [];
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private readonly heldConfigurationDone: Array<(response: DapResponseMessage) => void> = [];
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
  private response(command: string): DapResponseMessage {
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body: {} as DapJson };
  }
  async sendRequest(command: string): Promise<DapResponseMessage> {
    this.sent.push(command);
    if (command === 'initialize') setTimeout(() => this.emit('initialized'), 0);
    if (command === 'configurationDone') {
      return new Promise((resolve) => this.heldConfigurationDone.push(resolve));
    }
    if (command === 'disconnect') this.answerConfigurationDone();
    return this.response(command);
  }
  answerConfigurationDone(): void {
    for (const resolve of this.heldConfigurationDone.splice(0)) resolve(this.response('configurationDone'));
  }
  sendRequestNoWait(command: string): void {
    this.sent.push(command);
  }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> {
    return this.dispose();
  }
}

function makeService(clients: FakeClient[]): DebugService {
  return new DebugService({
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
}

afterEach(() => {
  debugSessions._reset();
});

describe('程序首次起跑途中会话结束', () => {
  it('configurationDone 在途时 debug.disconnect → 之后不再向 adapter 发 launch', async () => {
    const clients: FakeClient[] = [];
    const service = makeService(clients);
    const { session_id } = await service.launchSession(
      { program: '/repo/app.js', cwd: '/repo' },
      { ownerWindowId: 7, controllerToken: 'agent-a' },
    );
    const waiting = service.waitForStop(session_id, { timeoutMs: 3_000 }).catch(() => undefined);
    const adapter = clients[0]!;
    await expect.poll(() => adapter.sent.includes('configurationDone')).toBe(true);

    await service.disconnect(session_id);
    await waiting;

    expect(adapter.sent.slice(adapter.sent.indexOf('disconnect'))).not.toContain('launch');
  });

  it('configurationDone 在途时 adapter 报 terminated → 之后不再向 adapter 发 launch', async () => {
    const clients: FakeClient[] = [];
    const service = makeService(clients);
    const { session_id } = await service.launchSession(
      { program: '/repo/app.js', cwd: '/repo' },
      { ownerWindowId: 7, controllerToken: 'agent-a' },
    );
    const resumed = service.continue(session_id, {}).catch(() => undefined);
    const adapter = clients[0]!;
    await expect.poll(() => adapter.sent.includes('configurationDone')).toBe(true);

    adapter.emit('terminated');
    adapter.answerConfigurationDone();
    await resumed;

    expect(service.listSessions()[0]?.state).toBe('terminated');
    expect(adapter.sent).not.toContain('launch');
  });
});
