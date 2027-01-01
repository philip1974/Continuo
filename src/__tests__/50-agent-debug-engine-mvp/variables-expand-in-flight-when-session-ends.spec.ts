// @vitest-environment jsdom
// BDD: agent-debug-engine / debug.variables 按 max_depth 递归展开子项:展开途中(某一层 variables 应答在途)调试会话结束
//   (父连接报 terminated)→ 不得再向已结束的 adapter 发下一层 variables 请求,应以「debug session terminated / ended」失败,
//   不回部分 / 完整展开结果冒充成功(add37179c 只在入口 requireLiveRuntime,递归体只查调用方 signal 未查会话结束)。
//   VSCode 依据:raw 会话关闭后 send() 不再向适配器发请求;无会话的变量树不再展开。(边界审计第 369 轮)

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


describe('variables 递归展开途中会话结束', () => {
  it('首层应答回来后不再发子层 variables,报会话已结束', async () => {
    const { service, session_id, adapter } = await running();
    adapter.bodies.set('variables', (a) =>
      (a as { variablesReference: number }).variablesReference === 1
        ? { variables: [{ name: 'o', value: 'Object', variablesReference: 2 }] }
        : { variables: [{ name: 'x', value: '1', variablesReference: 0 }] },
    );
    const gate = deferred();
    adapter.hold.set('variables', gate.p);
    const pending = service.variables(session_id, { variablesReference: 1, maxDepth: 3 });
    pending.catch(() => undefined);
    await expect.poll(() => adapter.sent.includes('variables')).toBe(true);
    adapter.emit('terminated');
    expect(service.listSessions()[0]?.state).toBe('terminated');
    const before = adapter.sent.length;
    gate.r();
    await expect(pending).rejects.toThrow(/debug session (terminated|ended)/);
    expect(adapter.sent.slice(before)).toEqual([]);
  });
});
