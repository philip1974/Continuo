// @vitest-environment jsdom
// BDD: agent-debug-engine / js-debug 经 startDebugging 建的 child 会话:握手里 configurationDone 已发出、应答未到时整个会话被停止
//   (debug.disconnect / 关窗 / 吊销)或父连接报 terminated → configurationDone 随后应答,也不得再在 child 连接上发 launch
//   (否则 child 目标在用户已停止 / 会话已结束后才被附加、放行)。父连接的同类问题已在 fe99acfb3 修掉,child 路径
//   (handleStartDebugging)只判「child 仍在 childClients」:disconnect 拆除不摘 child、父 terminated 结束整个会话也不摘 child。
// 期望:child 收到 disconnect 之后 / 会话 terminated 之后,child 不再收到 launch。
// VSCode 依据:RawDebugSession.disconnect 置 inShutdown 后 send() 不再向适配器发请求;会话结束后不再发启动类请求。(边界审计第 365 轮)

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
  readonly children: FakeClient[] = [];
  startDebugging: ((r: unknown) => Promise<DapJson>) | null = null;
  createChildSession(): DebugDapClientLike {
    const c = new FakeClient(); this.children.push(c); return c;
  }
  setStartDebuggingHandler(h: (r: unknown) => Promise<DapJson>): void { this.startDebugging = h; }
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

afterEach(() => { debugSessions._reset(); });
const sdReq = { seq: 9, type: 'request', command: 'startDebugging', arguments: { request: 'launch', configuration: { __pendingTargetId: 't1' } } };
describe('child 会话起跑途中整个会话结束', () => {
  it('child configurationDone 在途 → disconnect → child 不再收 launch', async () => {
    const clients: FakeClient[] = [];
    const service = makeService(clients);
    const { session_id } = await service.launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'a' });
    const parent = clients[0]!;
    const w = service.waitForStop(session_id, { timeoutMs: 3000 }).catch(() => undefined);
    await expect.poll(() => parent.sent.includes('configurationDone')).toBe(true);
    parent.answerConfigurationDone();
    await expect.poll(() => parent.sent.includes('launch')).toBe(true);
    const sd = parent.startDebugging!(sdReq).catch((e: unknown) => e);
    await expect.poll(() => parent.children[0]?.sent.includes('configurationDone') ?? false).toBe(true);
    const child = parent.children[0]!;
    await service.disconnect(session_id);
    await sd; await w;
    expect(child.sent).toContain('disconnect');
    expect(child.sent.slice(child.sent.indexOf('disconnect'))).not.toContain('launch');
  });
  it('child configurationDone 在途 → 父 terminated → child 不再收 launch', async () => {
    const clients: FakeClient[] = [];
    const service = makeService(clients);
    const { session_id } = await service.launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'a' });
    const parent = clients[0]!;
    const w = service.waitForStop(session_id, { timeoutMs: 3000 }).catch(() => undefined);
    await expect.poll(() => parent.sent.includes('configurationDone')).toBe(true);
    parent.answerConfigurationDone();
    await expect.poll(() => parent.sent.includes('launch')).toBe(true);
    const sd = parent.startDebugging!(sdReq).catch((e: unknown) => e);
    await expect.poll(() => parent.children[0]?.sent.includes('configurationDone') ?? false).toBe(true);
    const child = parent.children[0]!;
    parent.emit('terminated');
    child.answerConfigurationDone();
    await sd; await w;
    expect(service.listSessions()[0]?.state).toBe('terminated');
    expect(child.sent).not.toContain('launch');
  });
});
