// @vitest-environment jsdom
// BDD: agent-debug-engine / startDebugging 建的 child 会话握手里,断点重放(setBreakpoints)在途时整个会话被停止(debug.disconnect /
//   关窗 / 吊销)或父连接报 terminated → 重放应答回来后不得再在 child 连接上发 configurationDone(否则在用户已停止 / 会话已结束后
//   仍放行 child 目标;disconnect 之后再发请求也违反 DAP 时序)。父连接起跑(startProgram)起始已查会话结束信号,child 路径只在发
//   launch 前查(5aa3f7a91),configurationDone 前没有查。
// 期望:child 收到 disconnect 之后 / 会话 terminated 之后,child 不再收到 configurationDone。
// VSCode 依据:RawDebugSession.disconnect 置 inShutdown 后不再向适配器发请求;会话结束后不再发启动类请求。(边界审计第 366 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  readonly sent: string[] = [];
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  heldBp: Array<(r: DapResponseMessage) => void> = [];
  holdBp = false;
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
    const c = new FakeClient(); c.holdBp = true; this.children.push(c); return c;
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
    if (command === 'setBreakpoints' && this.holdBp) return new Promise((resolve) => this.heldBp.push(resolve));
    if (command === 'disconnect') { this.answerConfigurationDone(); for (const r of this.heldBp.splice(0)) r(this.response('setBreakpoints')); }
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
const sdReq = {
  seq: 9,
  type: 'request',
  command: 'startDebugging',
  arguments: { request: 'launch', configuration: { __pendingTargetId: 't1' } },
};
async function startChildWithReplayInFlight() {
  const clients: FakeClient[] = [];
  const service = makeService(clients);
  const { session_id } = await service.launchSession(
    { program: '/repo/app.js', cwd: '/repo' },
    { ownerWindowId: 7, controllerToken: 'a' },
  );
  const parent = clients[0]!;
  await service.setBreakpoints(session_id, { file: '/repo/app.js', line: 3 });
  const w = service.waitForStop(session_id, { timeoutMs: 3000 }).catch(() => undefined);
  await expect.poll(() => parent.sent.includes('configurationDone')).toBe(true);
  parent.answerConfigurationDone();
  await expect.poll(() => parent.sent.includes('launch')).toBe(true);
  const sd = parent.startDebugging!(sdReq).catch((e: unknown) => e);
  await expect.poll(() => parent.children[0]?.sent.includes('setBreakpoints') ?? false).toBe(true);
  return { service, session_id, parent, child: parent.children[0]!, sd, w };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
describe('child 断点重放在途时整个会话结束', () => {
  it('disconnect → child 不再收 configurationDone', async () => {
    const { service, session_id, child, sd, w } = await startChildWithReplayInFlight();
    await service.disconnect(session_id);
    await settle();
    child.answerConfigurationDone();
    await sd;
    await w;
    expect(child.sent).toContain('disconnect');
    expect(child.sent.slice(child.sent.indexOf('disconnect'))).not.toContain('configurationDone');
  });
  it('父连接 terminated → child 不再收 configurationDone', async () => {
    const { service, parent, child, sd, w } = await startChildWithReplayInFlight();
    parent.emit('terminated');
    for (const resolve of child.heldBp.splice(0)) {
      resolve({ seq: 99, type: 'response', request_seq: 1, success: true, command: 'setBreakpoints', body: {} as DapJson });
    }
    await settle();
    child.answerConfigurationDone();
    await sd;
    await w;
    expect(service.listSessions()[0]?.state).toBe('terminated');
    expect(child.sent).not.toContain('configurationDone');
  });
});
