// @vitest-environment jsdom
// BDD: agent-debug-engine / continue / step / pause / stack 省略 thread_id 且无停点记录时先发 threads 取线程;threads 应答在途时
//   调试会话结束(父连接报 terminated)→ 应答回来后不得再向已结束的 adapter 发 continue / next / pause / stackTrace,应以
//   「debug session terminated / ended」失败,不回 continued:true / 帧列表冒充成功(add37179c 只在入口 requireLiveRuntime,
//   resolveThreadId 之后未复查)。VSCode 依据:raw 会话关闭(inShutdown / 无 debugAdapter)后 send() 不再向适配器发请求。(边界审计第 369 轮)

import { afterEach, describe, expect, it } from 'vitest';
import { DebugService, type DebugDapClientLike } from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  serverExited = false;
  readonly sent: string[] = [];
  hold = new Map<string, Promise<void>>();
  bodies = new Map<string, (args: DapJson | undefined) => DapJson>();
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
  private seq = 1;
  async spawnServer(): Promise<this> { return this; }
  async connectToServer(): Promise<this> { return this; }
  readonly children: FakeClient[] = [];
  startDebugging: ((r: unknown) => Promise<DapJson>) | null = null;
  createChildSession(): DebugDapClientLike { const c = new FakeClient(); c.bodies = this.bodies; this.children.push(c); return c; }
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
    const h = this.hold.get(command);
    if (h) { this.hold.delete(command); await h; }
    let body: DapJson = (this.bodies.get(command)?.(args) ?? {}) as DapJson;
    if (command === 'setBreakpoints' && !this.bodies.has(command)) {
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

function deferred(): { p: Promise<void>; r: () => void } {
  let r!: () => void;
  const p = new Promise<void>((res) => {
    r = res;
  });
  return { p, r };
}

async function running() {
  const clients: FakeClient[] = [];
  const rp: { wait?: Promise<void> } = {};
  const service = new DebugService({
    requestTimeoutMs: 5_000,
    createDapClient: () => { const c = new FakeClient(); clients.push(c); return c; },
    processOps: {
      processInfo: async () => ({ pid: 4242, ppid: 1, pgid: 4242, command: 'fake-adapter' }),
      pidsInProcessGroup: async () => [],
      terminateProcessGroup: async () => [],
    },
    workspace: { getWorkspaceRoot: () => '/', realpath: async (p) => { if (rp.wait) await rp.wait; return p; } },
    resolveNodeRuntime: async () => '/usr/bin/node',
  });
  const { session_id } = await service.launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'a' });
  const adapter = clients[0]!;
  await service.setBreakpoints(session_id, { file: '/repo/app.js', line: 3 });
  const waiting = service.waitForStop(session_id, { timeoutMs: 3_000 }).catch((e: unknown) => e);
  await expect.poll(() => adapter.sent.includes('launch')).toBe(true);
  return { service, session_id, adapter, waiting, rp };
}


describe('省略 thread_id 时 threads 在途、会话结束', () => {
  it.each([
    ['continue', (s: DebugService, id: string) => s.continue(id, {})],
    ['stepOver', (s: DebugService, id: string) => s.stepOver(id, {})],
    ['pause', (s: DebugService, id: string) => s.pause(id, {})],
    ['stackTrace', (s: DebugService, id: string) => s.stackTrace(id, {})],
  ] as const)('%s:threads 应答回来后不再下发,报会话已结束', async (_name, call) => {
    const { service, session_id, adapter } = await running();
    adapter.bodies.set('threads', () => ({ threads: [{ id: 1, name: 'main' }] }));
    adapter.bodies.set('stackTrace', () => ({ stackFrames: [{ id: 9, name: 'f', line: 1 }] }));
    const gate = deferred();
    adapter.hold.set('threads', gate.p);
    const pending = call(service, session_id);
    pending.catch(() => undefined);
    await expect.poll(() => adapter.sent.includes('threads')).toBe(true);
    adapter.emit('terminated');
    expect(service.listSessions()[0]?.state).toBe('terminated');
    const before = adapter.sent.length;
    gate.r();
    await expect(pending).rejects.toThrow(/debug session (terminated|ended)/);
    expect(adapter.sent.slice(before)).toEqual([]);
  });
});
