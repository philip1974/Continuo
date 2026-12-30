// @vitest-environment jsdom
// BDD: agent-debug-engine / 停点事件没带 threadId(或程序未停)时 continue / step / stack 先发 threads 取线程;threads 在途时用户按停止
//   (disconnect 拆除中:ended 已 abort、endedMessage 尚未置位),threads 应答回来后不应再向 adapter 发 continue / next / stackTrace,
//   应以会话已结束失败 —— resolveThreadId 只查 endedMessage,漏了 c1520d6bd 给 requireLiveRuntime 补的「拆除中」判定,
//   continue 仍下发、被调试程序在按下停止之后又跑起来,并回 continued:true。VSCode:停止中调试工具栏 continue / step 不可用。(边界审计第 380 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  readonly sent: string[] = [];
  readonly children: FakeClient[] = [];
  holdSetBreakpoints = false;
  holdDisconnect = false;
  holdThreads = false;
  readonly held: Array<() => void> = [];
  startDebugging: ((r: unknown) => Promise<DapJson>) | null = null;
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private seq = 1;
  async spawnServer(): Promise<this> { return this; }
  async connectToServer(): Promise<this> { return this; }
  createChildSession(): DebugDapClientLike { const c = new FakeClient(); this.children.push(c); return c; }
  setStartDebuggingHandler(h: (r: unknown) => Promise<DapJson>): void { this.startDebugging = h; }
  onServerExit(): void {}
  onConnectionLost(): () => void { return () => undefined; }
  on(eventName: string, callback: (event: DapEventMessage) => void): () => void {
    const set = this.handlers.get(eventName) ?? new Set();
    set.add(callback);
    this.handlers.set(eventName, set);
    return () => set.delete(callback);
  }
  emit(eventName: string, body: DapJson = {} as DapJson): void {
    for (const cb of [...(this.handlers.get(eventName) ?? [])]) cb({ seq: this.seq++, type: 'event', event: eventName, body });
  }
  waitForEvent(eventName: string): Promise<DapEventMessage> {
    return new Promise((resolve) => { const off = this.on(eventName, (e) => { off(); resolve(e); }); });
  }
  async sendRequest(command: string, args?: DapJson): Promise<DapResponseMessage> {
    this.sent.push(command);
    if (command === 'initialize') setTimeout(() => this.emit('initialized'), 0);
    if (command === 'setBreakpoints' && this.holdSetBreakpoints) await new Promise<void>((r) => this.held.push(r));
    if (command === 'threads' && this.holdThreads) await new Promise<void>((r) => this.held.push(r));
    if (command === 'disconnect' && this.holdDisconnect) await new Promise<void>((r) => this.held.push(r));
    let body: DapJson = {};
    if (command === 'setBreakpoints') {
      const bps = (args as { breakpoints?: Array<{ line: number }> } | undefined)?.breakpoints ?? [];
      body = { breakpoints: bps.map((bp) => ({ verified: true, line: bp.line })) };
    } else if (command === 'threads') body = { threads: [{ id: 1, name: 'main' }] };
    else if (command === 'stackTrace') body = { stackFrames: [{ id: 9, name: 'f', line: 1 }] };
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body };
  }
  sendRequestNoWait(command: string): void { this.sent.push(command); }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> { return this.dispose(); }
}

afterEach(() => { debugSessions._reset(); });

async function launched(stopBody: DapJson) {
  const clients: FakeClient[] = [];
  const service = new DebugService({
    requestTimeoutMs: 5_000,
    createDapClient: () => { const c = new FakeClient(); clients.push(c); return c; },
    processOps: {
      processInfo: async () => ({ pid: 4242, ppid: 1, pgid: 4242, command: 'fake-adapter' }),
      pidsInProcessGroup: async () => [],
      terminateProcessGroup: async () => [],
    },
    workspace: { getWorkspaceRoot: () => '/', realpath: async (p) => p },
    resolveNodeRuntime: async () => '/usr/bin/node',
  });
  const { session_id } = await service.launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'a' });
  const parent = clients[0]!;
  const first = service.waitForStop(session_id, { timeoutMs: 3_000 }).catch(() => undefined);
  await expect.poll(() => parent.sent.includes('launch')).toBe(true);
  parent.emit('stopped', stopBody);
  await first;
  return { service, session_id, parent };
}

describe('threads 在途时停止调试:应答后不再下发控制 / 取栈请求', () => {
  it.each([
    ['continue', 'continue', (s: DebugService, id: string) => s.continue(id, { byUser: true })],
    ['stepOver', 'next', (s: DebugService, id: string) => s.stepOver(id, {})],
    ['stackTrace', 'stackTrace', (s: DebugService, id: string) => s.stackTrace(id, {})],
  ] as const)('%s:失败且停止之后不向 adapter 发 %s', async (_name, command, call) => {
    const { service, session_id, parent } = await launched({ reason: 'breakpoint' } as DapJson);
    parent.holdThreads = true;
    const result = call(service, session_id).then(() => 'ok', () => 'rejected');
    await expect.poll(() => parent.held.length).toBe(1);
    parent.holdDisconnect = true;
    const disconnecting = service.disconnect(session_id).catch(() => undefined);
    await expect.poll(() => parent.held.length).toBe(2);
    const afterStop = parent.sent.length;
    for (const release of parent.held.splice(0)) release();
    expect(await result).toBe('rejected');
    await disconnecting;
    expect(parent.sent.slice(afterStop)).not.toContain(command);
  });
});
