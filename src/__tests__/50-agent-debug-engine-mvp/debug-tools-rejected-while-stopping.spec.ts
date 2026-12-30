// @vitest-environment jsdom
// BDD: agent-debug-engine / 停止调试(disconnect)在途时(拆除最多等 adapter 应答 2s,之后才杀进程组),各会话工具不再向 adapter 发请求、
//   以会话已结束失败 —— 此前只有 endedMessage 置位才拦,拆除中 continue 仍下发,被调试程序在用户按下停止之后又跑起来(同 fe99acfb3 族);
//   evaluate / stack 等回成功冒充会话仍在。VSCode:停止时调试工具栏转为停止中,continue / step 不可用。(边界审计第 379 轮)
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
    if (command === 'disconnect' && this.holdDisconnect) await new Promise<void>((r) => this.held.push(r));
    let body: DapJson = {};
    if (command === 'setBreakpoints') {
      const bps = (args as { breakpoints?: Array<{ line: number }> } | undefined)?.breakpoints ?? [];
      body = { breakpoints: bps.map((bp) => ({ verified: true, line: bp.line })) };
    }
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body };
  }
  sendRequestNoWait(command: string): void { this.sent.push(command); }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> { return this.dispose(); }
}

afterEach(() => { debugSessions._reset(); });

async function stopping() {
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
  await service.setBreakpoints(session_id, { file: '/repo/app.js', line: 3 });
  void service.waitForStop(session_id, { timeoutMs: 3_000 }).catch(() => undefined);
  await expect.poll(() => parent.sent.includes('launch')).toBe(true);
  parent.emit('stopped', { reason: 'breakpoint', threadId: 1 } as DapJson);
  parent.holdDisconnect = true;
  const disconnecting = service.disconnect(session_id).catch((e: unknown) => e);
  await expect.poll(() => parent.held.length).toBe(1);
  return { service, session_id, parent, finish: async () => { for (const r of parent.held.splice(0)) r(); await disconnecting; } };
}

describe('停止调试在途时各会话工具不再下发', () => {
  it.each([
    ['continue', (s: DebugService, id: string) => s.continue(id, { threadId: 1 })],
    ['stepOver', (s: DebugService, id: string) => s.stepOver(id, { threadId: 1 })],
    ['evaluate', (s: DebugService, id: string) => s.evaluate(id, { expression: 'x', frameId: 1 })],
    ['stackTrace', (s: DebugService, id: string) => s.stackTrace(id, { threadId: 1 })],
    ['setBreakpoints', (s: DebugService, id: string) => s.setBreakpoints(id, { file: '/repo/app.js', line: 5 })],
  ] as const)('%s:失败且不向 adapter 发请求', async (_name, call) => {
    const { service, session_id, parent, finish } = await stopping();
    const before = parent.sent.length;
    await expect(call(service, session_id)).rejects.toThrow();
    expect(parent.sent.slice(before)).toEqual([]);
    await finish();
  });
});
