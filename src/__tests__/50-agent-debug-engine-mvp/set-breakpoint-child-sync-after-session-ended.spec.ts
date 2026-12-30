// @vitest-environment jsdom
// BDD: agent-debug-engine / set_breakpoint、remove_breakpoint 向父连接发的 setBreakpoints 在途时调试会话结束(父连接报
//   terminated)→ 应答回来后不得再把该文件的断点集合同步给仍连着的 child 连接(会话已结束,不再向 adapter 发新请求;
//   16daece13 只在串行体入口复查、add37179c 只在 remove 本地删除前查,父连接应答之后的 child 同步未复查)。
//   VSCode 依据:会话结束后不再向其适配器下发断点(sendBreakpoints 只对存活会话)。(边界审计第 379 轮)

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

async function withChild() {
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
  const waiting = service.waitForStop(session_id, { timeoutMs: 3_000 }).catch(() => undefined);
  await expect.poll(() => parent.sent.includes('launch')).toBe(true);
  await parent.startDebugging!({ seq: 9, type: 'request', command: 'startDebugging', arguments: { request: 'launch', configuration: { __pendingTargetId: 't1' } } });
  const child = parent.children[0]!;
  expect(child.sent).toContain('launch');
  return { service, session_id, parent, child, waiting };
}

describe('父连接 setBreakpoints 在途时会话结束', () => {
  it.each([
    ['set_breakpoint', (s: DebugService, id: string) => s.setBreakpoints(id, { file: '/repo/app.js', line: 4 })],
    ['remove_breakpoint', (s: DebugService, id: string) => s.removeBreakpoint(id, { file: '/repo/app.js', line: 3 })],
  ] as const)('%s:父连接应答回来后不再向 child 同步断点', async (_name, call) => {
    const { service, session_id, parent, child, waiting } = await withChild();
    parent.holdSetBreakpoints = true;
    const pending = call(service, session_id).catch((e: unknown) => e);
    await expect.poll(() => parent.held.length).toBe(1);
    parent.emit('terminated');
    expect(service.listSessions()[0]?.state).toBe('terminated');
    const before = child.sent.length;
    for (const release of parent.held.splice(0)) release();
    await pending;
    await waiting;
    expect(child.sent.slice(before)).toEqual([]);
  });
});
