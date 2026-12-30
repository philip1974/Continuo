// @vitest-environment jsdom
// BDD: debug-adapter-crash / launch 握手中 adapter 已回 initialize 应答、尚未发 initialized 事件时被杀 → debug.launch 应立即以
// 「debug adapter process has terminated unexpectedly (…)」失败,而不是挂满 requestTimeoutMs(默认 20s)后报「event initialized timed out」。(边界审计第 359 轮)
// VSCode 依据:RawDebugSession 在适配器 onExit / onError 时 cancelPendingRequests 并发 onDidExitAdapter,启动流程(DebugService.launchOrAttachToSession)
// 随之失败并提示「Debug adapter process has terminated unexpectedly」;VSCode 不在 launch 前阻塞等待 initialized 事件。

import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type {
  DapEventMessage,
  DapJson,
  DapResponseMessage,
  DapServerExit,
} from '../../../electron/main/services/dap-client';

/** 与真实 DapClient 同语义:连接断开时在途请求 reject;waitForEvent 只随事件或超时结算。 */
class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private readonly exitListeners: Array<(exit: DapServerExit) => void> = [];
  private readonly lostListeners = new Set<() => void>();
  private connected = true;
  private seq = 1;
  /** 为 true 时 initialize 不应答,断开时同真实 DapClient 先以「DAP socket closed」reject(早于断开回调)。 */
  holdInitialize = false;
  private readonly held: Array<(err: Error) => void> = [];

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
  onServerExit(listener: (exit: DapServerExit) => void): void {
    this.exitListeners.push(listener);
  }
  onConnectionLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }
  on(eventName: string, callback: (event: DapEventMessage) => void): () => void {
    const set = this.handlers.get(eventName) ?? new Set();
    set.add(callback);
    this.handlers.set(eventName, set);
    return () => set.delete(callback);
  }
  waitForEvent(eventName: string, timeoutMs: number): Promise<DapEventMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`event ${eventName} timed out after ${String(timeoutMs)}ms`));
      }, timeoutMs);
      const off = this.on(eventName, (event) => {
        clearTimeout(timer);
        off();
        resolve(event);
      });
    });
  }
  /** initialize 照常应答,但 adapter 还没来得及发 initialized 事件。 */
  async sendRequest(command: string): Promise<DapResponseMessage> {
    if (!this.connected) throw new Error('DAP socket is not connected');
    if (this.holdInitialize && command === 'initialize') {
      return new Promise((_, reject) => this.held.push(reject));
    }
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body: {} as DapJson };
  }
  sendRequestNoWait(): void {}
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> {
    return this.dispose();
  }
  /** adapter 被 SIGKILL:连接先断,进程 exit 随后。 */
  kill(): void {
    this.connected = false;
    for (const reject of this.held.splice(0)) reject(new Error('DAP socket closed'));
    for (const listener of [...this.lostListeners]) listener();
    this.serverExited = true;
    for (const listener of this.exitListeners.splice(0)) listener({ code: null, signal: 'SIGKILL' });
  }
}

afterEach(() => {
  debugSessions._reset();
});

describe('launch 握手中 adapter 被杀', () => {
  async function launchThenKill(holdInitialize: boolean): Promise<string> {
    const clients: FakeClient[] = [];
    const service = new DebugService({
      requestTimeoutMs: 5_000,
      createDapClient: () => {
        const client = new FakeClient();
        client.holdInitialize = holdInitialize;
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
    const launched = service
      .launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'agent-a' })
      .then(
        () => 'resolved',
        (err: unknown) => `rejected: ${err instanceof Error ? err.message : String(err)}`,
      );
    // 等到 session 已登记(initialize 已发出、在等 initialized)
    await expect.poll(() => service.listSessions().length).toBe(1);

    clients[0]!.kill();

    const outcome = await Promise.race([
      launched,
      new Promise<string>((resolve) => setTimeout(() => resolve('still pending after 1s'), 1_000)),
    ]);
    await launched;
    return outcome;
  }

  it('initialized 事件之前被杀 → debug.launch 立即以 adapter 意外终止失败,不挂到请求超时', async () => {
    expect(await launchThenKill(false)).toMatch(/^rejected: debug adapter process has terminated unexpectedly/);
  }, 10_000);

  it('initialize 应答之前被杀 → 同样报 adapter 意外终止,不报「DAP socket closed」', async () => {
    expect(await launchThenKill(true)).toMatch(/^rejected: debug adapter process has terminated unexpectedly/);
  }, 10_000);

  it('initialized 事件之前调用方断开(launch 取消)→ 立即以 launch 取消失败,不挂到请求超时', async () => {
    const clients: FakeClient[] = [];
    const caller = new AbortController();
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
    const launched = service
      .launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'agent-a', signal: caller.signal })
      .then(
        () => 'resolved',
        (err: unknown) => `rejected: ${err instanceof Error ? err.message : String(err)}`,
      );
    await expect.poll(() => service.listSessions().length).toBe(1);

    caller.abort();

    const outcome = await Promise.race([
      launched,
      new Promise<string>((resolve) => setTimeout(() => resolve('still pending after 1.5s'), 1_500)),
    ]);
    expect(outcome).toMatch(/^rejected: debug launch cancelled/);
    await launched;
  }, 10_000);
});
