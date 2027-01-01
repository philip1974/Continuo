// @vitest-environment node
// DebugService:用户接管(pause / 删除断点 / 窗口级用户断点)、程序输出缓冲与 read_output、started 事件。见同目录 README。

import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripAnsi } from '../../../electron/shared/strip-ansi';

// 夹具是 POSIX 路径(/repo/app.js):DebugService 按 os.platform() 取 source 路径规则(Windows 把 `/` 规范成 `\`、折叠大小写),
// Windows runner 上也按 POSIX 规则跑。Windows 规则见 electron/main/__tests__/debug-service.spec.ts(platformMock = 'win32')。
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const platform = () => (actual.platform() === 'win32' ? 'linux' : actual.platform());
  return { ...actual, default: { ...actual, platform }, platform };
});

import {
  DEBUG_OUTPUT_FLUSH_MS,
  DebugService,
  type DebugDapClientLike,
  type DebugEventSink,
} from '../../../electron/main/services/debug.service';
import * as debugSessions from '../../../electron/main/services/debug-sessions.service';
import type { DapEventMessage, DapJson, DapResponseMessage } from '../../../electron/main/services/dap-client';
import {
  DEBUG_OUTPUT_ENTRIES_MAX,
  DEBUG_USER_BREAKPOINTS_MAX,
  type DebugUserBreakpointsEvent,
  type DebugViewEvent,
} from '../../../electron/shared/debug-view-channels';

class FakeClient implements DebugDapClientLike {
  readonly serverPid = 4242;
  readonly requests: Array<{ command: string; args: DapJson }> = [];
  /** setBreakpoints 响应里的行号校正(adapter 把断点挪到最近的可执行行)。 */
  adjustLine: (line: number) => number = (line) => line;
  /** 返回 Promise 时该请求等它结算再应答(reject = adapter 报错)。 */
  intercept: (command: string) => Promise<void> | undefined = () => undefined;
  private readonly handlers = new Map<string, Set<(event: DapEventMessage) => void>>();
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
  on(eventName: string, callback: (event: DapEventMessage) => void): () => void {
    const set = this.handlers.get(eventName) ?? new Set();
    set.add(callback);
    this.handlers.set(eventName, set);
    return () => set.delete(callback);
  }
  waitForEvent(eventName: string): Promise<DapEventMessage> {
    return new Promise((resolve) => {
      const off = this.on(eventName, (event) => {
        off();
        resolve(event);
      });
    });
  }
  async sendRequest(command: string, args: DapJson = {}): Promise<DapResponseMessage> {
    this.requests.push({ command, args });
    await this.intercept(command);
    if (command === 'initialize') queueMicrotask(() => this.emit('initialized', {}));
    let body: DapJson = {};
    if (command === 'setBreakpoints') {
      const requested = (args as { breakpoints?: Array<{ line: number }> }).breakpoints ?? [];
      body = { breakpoints: requested.map((bp, i) => ({ id: i + 1, verified: true, line: this.adjustLine(bp.line) })) };
    }
    if (command === 'threads') body = { threads: [{ id: 0, name: 'main' }] };
    return { seq: this.seq++, type: 'response', request_seq: this.seq, success: true, command, body };
  }
  sendRequestNoWait(command: string, args: DapJson = {}): void {
    this.requests.push({ command, args });
  }
  async dispose(): Promise<void> {}
  disposeWhenIdle(): Promise<void> {
    return this.dispose();
  }
  emit(eventName: string, body: DapJson): void {
    const event: DapEventMessage = { seq: this.seq++, type: 'event', event: eventName, body };
    for (const callback of this.handlers.get(eventName) ?? []) callback(event);
  }
  commands(): string[] {
    return this.requests.map((r) => r.command);
  }
}

const PROCESS_OPS = {
  processInfo: async () => ({ pid: 4242, ppid: 1, pgid: 4242, command: 'fake-adapter' }),
  pidsInProcessGroup: async () => [],
  terminateProcessGroup: async () => [],
};

function setup(
  realpath: (p: string) => Promise<string> = async (p) => p,
  readdir?: (dir: string) => Promise<readonly string[]>,
  getWorkspaceRoot: (windowId: number) => string | null = () => '/',
  onClient: (client: FakeClient) => void = () => {},
) {
  const clients: FakeClient[] = [];
  const service = new DebugService({
    createDapClient: () => {
      const client = new FakeClient();
      onClient(client);
      clients.push(client);
      return client;
    },
    processOps: PROCESS_OPS,
    workspace: { getWorkspaceRoot, realpath, ...(readdir ? { readdir } : {}) },
    resolveNodeRuntime: async () => '/usr/bin/node',
  });
  const sessionEvents: Array<{ win: number; event: DebugViewEvent }> = [];
  const windowEvents: Array<{ win: number; event: DebugUserBreakpointsEvent }> = [];
  const sink: DebugEventSink = {
    emit: (win, event) => sessionEvents.push({ win, event }),
    emitWindowEvent: (win, event) => windowEvents.push({ win, event }),
  };
  service.setEventSink(sink);
  const launch = async (win = 7) => {
    const { session_id } = await service.launchSession(
      { program: '/repo/app.js', cwd: '/repo' },
      { ownerWindowId: win, controllerToken: 'agent-a' },
    );
    return { sessionId: session_id, client: clients[clients.length - 1]! };
  };
  return { service, clients, sessionEvents, windowEvents, launch };
}

/** 让程序起跑(wait_for_stop 即起跑)并停在一个断点上。 */
async function runAndStop(service: DebugService, sessionId: string, client: FakeClient): Promise<void> {
  const waiting = service.waitForStop(sessionId, { timeoutMs: 5_000 });
  await vi.waitFor(() => expect(client.commands()).toContain('launch'));
  client.emit('stopped', { reason: 'breakpoint', threadId: 0, hitBreakpointIds: [1] });
  await waiting;
}

afterEach(() => {
  debugSessions._reset();
  vi.useRealTimers();
});

describe('会话建立即通知(started)', () => {
  it('launch 完成 → 向 owner 窗口推 started(带会话名),面板 / 工具栏立刻显示运行中的会话', async () => {
    const { sessionEvents, launch } = setup();
    const { sessionId } = await launch(7);
    expect(sessionEvents).toEqual([{ win: 7, event: { type: 'started', sessionId, label: 'app.js' } }]);
  });
});

describe('暂停(VSCode F6)', () => {
  it('运行中 → 对活动线程发 DAP pause(线程 id 0 合法)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch();
    await service.continue(sessionId, {}); // 起跑
    await expect(service.pause(sessionId)).resolves.toEqual({ paused: true });
    expect(client.requests.find((r) => r.command === 'pause')?.args).toEqual({ threadId: 0 });
  });

  it('已停住 → 无操作;程序还没起跑 → 报错(没有可暂停的线程)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch();
    await expect(service.pause(sessionId)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await runAndStop(service, sessionId, client);
    await expect(service.pause(sessionId)).resolves.toEqual({ paused: false });
    expect(client.commands()).not.toContain('pause');
  });
});

// 用户来源的停下(渲染端据此聚焦编辑器 / 激活窗口):由 main 在发出停下事件时归因到「上一停之后最后发给 adapter 的那次操作」,
// 不由渲染端按收到停下的时机猜。第 129 轮 A2:第一停在渲染端处理前第二次 F10 已发出,渲染端清空登记 → 第二停不算用户的。
describe('停下归因到引起它的那次操作(stopped 事件 byUser)', () => {
  const stops = (events: ReadonlyArray<{ event: DebugViewEvent }>) =>
    events.flatMap(({ event }) => (event.type === 'stopped' ? [event] : []));
  const lastStop = (events: ReadonlyArray<{ event: DebugViewEvent }>) => stops(events).at(-1)!;
  const step = { reason: 'step', threadId: 0 };

  it('第一停之后才收到的第二次单步 → 只归给第二停:两停都带 byUser(各自由一次用户单步引起)', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch();
    await runAndStop(service, sessionId, client);
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
    await service.stepOver(sessionId, { byUser: true });
    client.emit('stopped', step);
    await service.stepOver(sessionId, { byUser: true });
    client.emit('stopped', step);
    expect(stops(sessionEvents).slice(1)).toEqual([
      expect.objectContaining({ stopSeq: 2, byUser: true }),
      expect.objectContaining({ stopSeq: 3, byUser: true }),
    ]);
  });

  it('停下前连发两次单步、第二次失败 → 这一停仍算用户的', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch();
    await runAndStop(service, sessionId, client);
    let nexts = 0;
    client.intercept = (command) =>
      command === 'next' && ++nexts === 2 ? Promise.reject(new Error('Unable to step next')) : undefined;
    const first = service.stepOver(sessionId, { byUser: true });
    const second = service.stepOver(sessionId, { byUser: true });
    await first;
    await expect(second).rejects.toThrow('Unable to step next');
    client.emit('stopped', step);
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 2, byUser: true });
  });

  it('用户继续后程序来源(插件)单步失败 → 这一停仍算用户的;插件操作成功 → 盖掉用户的(不带 byUser)', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch();
    await runAndStop(service, sessionId, client);
    client.intercept = (command) => (command === 'next' ? Promise.reject(new Error('not paused')) : undefined);
    await service.continue(sessionId, { byUser: true });
    await expect(service.stepOver(sessionId, { byUser: false })).rejects.toThrow('not paused');
    client.emit('stopped', { reason: 'breakpoint', threadId: 0 });
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 2, byUser: true });

    client.intercept = () => undefined;
    await service.continue(sessionId, { byUser: true });
    await service.pause(sessionId, { byUser: false });
    client.emit('stopped', { reason: 'pause', threadId: 0 });
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 3 });
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
  });

  it('停下先于失败应答 → 迟到的失败不改已发出的归因,也不留到下一停', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch();
    await runAndStop(service, sessionId, client);
    let fail: (err: Error) => void = () => undefined;
    client.intercept = (command) =>
      command === 'next' ? new Promise<void>((_resolve, reject) => (fail = reject)) : undefined;
    const pending = service.stepOver(sessionId, { byUser: true });
    await vi.waitFor(() => expect(client.commands()).toContain('next'));
    client.emit('continued', {});
    client.emit('stopped', step);
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 2, byUser: true });
    fail(new Error('late failure'));
    await expect(pending).rejects.toThrow('late failure');
    client.emit('continued', {});
    client.emit('stopped', { reason: 'breakpoint', threadId: 0 });
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 3 });
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
  });

  it('agent(MCP,不带 byUser)/ 程序来源发出的是停下前最后一次操作 → 不带 byUser;此后无操作的停下也不带', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch();
    await runAndStop(service, sessionId, client);
    await service.continue(sessionId, { byUser: true });
    await service.stepOver(sessionId, {}); // agent 在用户继续之后、停下之前单步
    client.emit('stopped', step);
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
    await service.stepOver(sessionId, { byUser: false });
    client.emit('stopped', step);
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
    await service.continue(sessionId, { byUser: true });
    client.emit('stopped', { reason: 'breakpoint', threadId: 0 });
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 4, byUser: true });
    client.emit('continued', {});
    client.emit('stopped', { reason: 'breakpoint', threadId: 0 });
    expect(lastStop(sessionEvents)).toMatchObject({ stopSeq: 5 });
    expect(lastStop(sessionEvents)).not.toHaveProperty('byUser');
  });
});

describe('窗口级用户断点(编辑器 gutter)', () => {
  it('无会话时设的断点 → 记下并推 user-breakpoints-changed;下一个 launch 在程序起跑前下发', async () => {
    const { service, windowEvents, launch } = setup();
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    expect(windowEvents).toEqual([
      { win: 7, event: { type: 'user-breakpoints-changed', breakpoints: [{ file: '/repo/app.js', line: 3 }] } },
    ]);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 3 }]);
    expect(service.userBreakpointSnapshot(8)).toEqual([]);

    const { client } = await launch(7);
    const commands = client.commands();
    const set = client.requests.find((r) => r.command === 'setBreakpoints');
    expect(set?.args).toMatchObject({ source: { path: '/repo/app.js' }, breakpoints: [{ line: 3 }] });
    // 起跑(configurationDone / launch)推迟到 wait_for_stop / continue:断点先于程序就位
    expect(commands).not.toContain('launch');
    expect(commands).not.toContain('configurationDone');
  });

  // 用户断点按记录的路径(规范化后)精确匹配,不解析符号链接(VSCode 断点按 URI 精确匹配);编辑器 gutter 显示 / 点击同一口径。
  it('符号链接拼写与真实路径的用户断点各记各的:按链接拼写删除不动真实路径的,新增与之并存', async () => {
    const { service } = setup(async (p) => (p === '/repo/link.js' ? '/repo/app.js' : p));
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/link.js', line: 2, enabled: false });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 2 }]);
    await service.setUserBreakpoint(7, { file: '/repo/sub/../link.js', line: 2, enabled: true });
    expect(service.userBreakpointSnapshot(7)).toEqual([
      { file: '/repo/app.js', line: 2 },
      { file: '/repo/link.js', line: 2 },
    ]);
  });

  // 会话断点按真实文件分组,推给 renderer 的 file 是该组首次登记的拼写:组以符号链接拼写登记时同时带上真实路径(realFile),
  // 真实路径 tab 才能显示它、点击走删除(此前只按链接拼写显示,真实路径 tab 没有红点,点击新增后红点也不出现、再点删不掉)。
  it('会话断点组以符号链接拼写登记 → 推送带 realFile(真实路径);以真实路径登记的不带', async () => {
    const { service, sessionEvents, launch } = setup(async (p) => (p === '/repo/link.js' ? '/repo/app.js' : p));
    const { sessionId } = await launch(7);
    await service.setUserBreakpoint(7, { file: '/repo/link.js', line: 2, enabled: true });
    expect(sessionEvents.at(-1)?.event).toMatchObject({
      type: 'breakpoints-changed',
      file: '/repo/link.js',
      breakpoints: [{ file: '/repo/link.js', realFile: '/repo/app.js', line: 2, verified: true }],
    });
    // subscribe 快照同形;以真实路径登记的组不带 realFile
    await service.setUserBreakpoint(7, { file: '/repo/other.js', line: 1, enabled: true });
    expect(service.viewSnapshot(7).find((s) => s.session_id === sessionId)?.breakpointsBySource).toEqual([
      { file: '/repo/link.js', breakpoints: [{ file: '/repo/link.js', realFile: '/repo/app.js', line: 2, verified: true }] },
      { file: '/repo/other.js', breakpoints: [{ file: '/repo/other.js', line: 1, verified: true }] },
    ]);
    // 真实路径 tab 点该红点:main 按真实路径分组删除
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: false });
    expect(sessionEvents.at(-1)?.event).toMatchObject({ type: 'breakpoints-changed', file: '/repo/link.js', breakpoints: [] });
  });

  it('别的窗口的用户断点不下发给本窗口的会话', async () => {
    const { service, launch } = setup();
    await service.setUserBreakpoint(9, { file: '/repo/app.js', line: 3, enabled: true });
    const { client } = await launch(7);
    expect(client.commands()).not.toContain('setBreakpoints');
  });

  it('已有会话(含 agent 启动的)→ 即时下发;删除时连同 adapter 校正到该行的断点一起删,并从用户断点里移除', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line); // 空行 4 → 校正到 5
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    expect(sessionEvents.at(-1)?.event).toMatchObject({
      type: 'breakpoints-changed',
      sessionId,
      breakpoints: [{ file: '/repo/app.js', line: 5, verified: true }],
    });

    // 用户点的是红点所在的校正后行 5
    client.requests.length = 0;
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: false });
    expect(client.requests.find((r) => r.command === 'setBreakpoints')?.args).toMatchObject({ breakpoints: [] });
    expect(sessionEvents.at(-1)?.event).toMatchObject({ type: 'breakpoints-changed', breakpoints: [] });
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
  });

  it('删除 agent 设的断点:只发剩余集合(同文件其它断点保留)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    await service.setBreakpoints(sessionId, { file: '/repo/app.js', line: 2 });
    await service.setBreakpoints(sessionId, { file: '/repo/app.js', line: 8 });
    await expect(service.removeBreakpoint(sessionId, { file: '/repo/app.js', line: 2 })).resolves.toEqual({
      removedLines: [2],
    });
    expect(client.requests.at(-1)).toMatchObject({ command: 'setBreakpoints', args: { breakpoints: [{ line: 8 }] } });
  });

  it('只有 JS / TS 文件能设(VSCode allowBreakpointsEverywhere=false):别的文件 BAD_INPUT、不记、不推;删除照常', async () => {
    const { service, windowEvents } = setup();
    await expect(service.setUserBreakpoint(7, { file: '/repo/README.md', line: 1, enabled: true })).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    expect(windowEvents).toEqual([]);
    await expect(service.setUserBreakpoint(7, { file: '/repo/README.md', line: 1, enabled: false })).resolves.toBeUndefined();
    await service.setUserBreakpoint(7, { file: '/repo/lib.mts', line: 2, enabled: true });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/lib.mts', line: 2 }]);
  });

  it('launch 下发用户断点期间删掉的断点不留在新会话里(与增删走同一条链;边界审计第 119 轮)', async () => {
    let release: () => void = () => {};
    let held = false;
    const { service, launch } = setup(undefined, undefined, undefined, (client) => {
      client.intercept = (command) => {
        if (command !== 'setBreakpoints' || held) return undefined;
        held = true;
        return new Promise<void>((resolve) => (release = resolve));
      };
    });
    await service.setUserBreakpoint(7, { file: '/repo/a.js', line: 1, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/b.js', line: 2, enabled: true });
    const launching = launch(7);
    await vi.waitFor(() => expect(held).toBe(true));
    const removing = service.setUserBreakpoint(7, { file: '/repo/b.js', line: 2, enabled: false });
    release();
    const { client } = await launching;
    await removing;
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/a.js', line: 1 }]);
    const forB = client.requests.filter((r) => r.command === 'setBreakpoints' && (r.args as { source?: { path?: string } }).source?.path === '/repo/b.js');
    expect((forB.at(-1)?.args as { breakpoints?: unknown[] } | undefined)?.breakpoints ?? []).toEqual([]);
  });

  it('launch 下发断点期间会话被 disconnect → launch 报错,不推 started、不再下发余下的断点(边界审计第 120 轮)', async () => {
    let release: () => void = () => {};
    let held = false;
    const { service, sessionEvents, clients } = setup(undefined, undefined, undefined, (client) => {
      client.intercept = (command) => {
        if (command !== 'setBreakpoints' || held) return undefined;
        held = true;
        return new Promise<void>((resolve) => (release = resolve));
      };
    });
    await service.setUserBreakpoint(7, { file: '/repo/a.js', line: 1, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/b.js', line: 2, enabled: true });
    const launching = service.launchSession({ program: '/repo/app.js', cwd: '/repo' }, { ownerWindowId: 7, controllerToken: 'agent-a' });
    const failed = launching.then(() => null, (err: unknown) => err);
    await vi.waitFor(() => expect(held).toBe(true));
    const [live] = service.listSessions();
    await service.disconnect(live!.session_id);
    release();
    expect(await failed).not.toBeNull();
    expect(sessionEvents.some((e) => e.event.type === 'started')).toBe(false);
    const paths = clients[0]!.requests.filter((r) => r.command === 'setBreakpoints').map((r) => (r.args as { source?: { path?: string } }).source?.path);
    expect(paths).not.toContain('/repo/b.js');
  });

  it('launch 下发一个断点挂住时,gutter 新增的断点立即落表并推送(不必等整轮下发完;第 120 轮复审)', async () => {
    let release: () => void = () => {};
    let held = false;
    const { service, windowEvents, launch } = setup(undefined, undefined, undefined, (client) => {
      client.intercept = (command) => {
        if (command !== 'setBreakpoints' || held) return undefined;
        held = true;
        return new Promise<void>((resolve) => (release = resolve));
      };
    });
    for (const line of [1, 2, 3]) await service.setUserBreakpoint(7, { file: '/repo/a.js', line, enabled: true });
    const launching = launch(7);
    await vi.waitFor(() => expect(held).toBe(true));
    const before = windowEvents.length;
    const adding = service.setUserBreakpoint(7, { file: '/repo/c.js', line: 9, enabled: true });
    release(); // 只放行在途的那一个
    await vi.waitFor(() => expect(windowEvents.length).toBeGreaterThan(before));
    await adding;
    const { client } = await launching;
    const lines = client.requests.filter((r) => r.command === 'setBreakpoints').flatMap((r) => ((r.args as { breakpoints?: { line: number }[] }).breakpoints ?? []).map((b) => b.line));
    expect(new Set(lines)).toEqual(new Set([1, 2, 3, 9]));
  });

  it('launch 只下发能设断点的文件的用户断点(列表里万一有别的文件也不发给 adapter)', async () => {
    const { service, launch } = setup();
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    (service as unknown as { userBreakpoints: Map<number, Map<string, unknown[]>> }).userBreakpoints
      .get(7)!
      .get('/')!
      .push({ file: '/repo/notes.md', line: 1 });
    const { client } = await launch(7);
    const sets = client.requests.filter((r) => r.command === 'setBreakpoints');
    expect(sets).toHaveLength(1);
    expect(sets[0]!.args).toMatchObject({ source: { path: '/repo/app.js' } });
  });

  it('关窗(killByOwner)清掉该窗口的用户断点', async () => {
    const { service } = setup();
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    await service.killByOwner(7, 'window-closed');
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
  });
});

// VSCode 断点存在工作区存储里(debugStorage.ts loadBreakpoints / storeBreakpoints,StorageScope.WORKSPACE):换文件夹只显示 /
// 下发新文件夹的断点,切回恢复。Continuo 按「窗口 × 工作区根」分组(只在内存里,关窗清掉;第 293 轮 B 组)。
describe('用户断点按工作区根分组(VSCode StorageScope.WORKSPACE)', () => {
  function setupWithRoot(initial: string | null, realpath?: (p: string) => Promise<string>) {
    const roots = new Map<number, string | null>([
      [7, initial],
      [8, '/repo'],
    ]);
    const ctx = setup(realpath, undefined, (win) => roots.get(win) ?? null);
    const switchRoot = (root: string | null) => {
      roots.set(7, root);
      ctx.service.onWorkspaceRootChanged(7);
    };
    return { ...ctx, switchRoot };
  }

  it('换文件夹 → 推空列表、快照为空、新 launch 不下发旧文件夹的断点;切回 → 恢复并推送', async () => {
    const { service, windowEvents, launch, switchRoot } = setupWithRoot('/repo');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    switchRoot('/');
    expect(windowEvents.at(-1)).toEqual({ win: 7, event: { type: 'user-breakpoints-changed', breakpoints: [] } });
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    const { sessionId, client } = await launch(7);
    expect(client.commands()).not.toContain('setBreakpoints');

    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    switchRoot('/repo');
    expect(windowEvents.at(-1)).toEqual({
      win: 7,
      event: {
        type: 'user-breakpoints-changed',
        breakpoints: [{ file: '/repo/app.js', line: 2 }],
        otherRootSessionIds: [sessionId],
      },
    });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 2 }]);
    switchRoot('/');
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 4 }]);
  });

  // 第 294 轮 A1 复审:换文件夹不结束会话,此前 gutter 增删下发到本窗口全部会话 —— 旧文件夹的会话被新文件夹的增删改动,
  // 与它所属那组用户断点脱节(切回后红点在、会话已不会停)。会话只跟随启动时那个根的一组
  const breakpointLines = (client: FakeClient) =>
    client.requests
      .filter((r) => r.command === 'setBreakpoints')
      .map((r) => (r.args as { breakpoints: Array<{ line: number }> }).breakpoints.map((bp) => bp.line));

  it('换文件夹后 gutter 设再删同一行:旧文件夹的会话不受影响;切回后该组与会话一致', async () => {
    const { service, launch, switchRoot } = setupWithRoot('/repo');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    const { client } = await launch(7);
    expect(breakpointLines(client)).toEqual([[2]]);
    switchRoot('/other');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: false });
    expect(breakpointLines(client)).toEqual([[2]]);
    switchRoot('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 2 }]);
    // 回到它的文件夹:gutter 增删照常同步到该会话
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: true });
    expect(breakpointLines(client).at(-1)).toEqual([2, 5]);
  });

  it('换文件夹后 gutter 新设的断点不下发到旧文件夹的会话', async () => {
    const { service, launch, switchRoot } = setupWithRoot('/repo');
    const { client } = await launch(7);
    switchRoot('/other');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    expect(breakpointLines(client)).toEqual([]);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 3 }]);
  });

  // 第 295 轮 A1 复审:renderer 据此判断 gutter 显示口径(别的根的会话不收新根的增删,不按它们显示红点)
  it('换文件夹后编辑:旧根会话校正过的断点不并入当前根的用户断点(边界审计第 121 轮)', async () => {
    const { service, launch, switchRoot } = setupWithRoot('/repo');
    const { client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    client.adjustLine = (line) => line;
    switchRoot('/other');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: true });
    await expect(
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 4, to: 5 }, { from: 5, to: 6 }] }),
    ).resolves.toEqual([
      { file: '/repo/app.js', line: 5 },
      { file: '/repo/app.js', line: 6 },
    ]);
  });

  it('换文件夹后编辑:仍有存活会话的旧根那组用户断点跟着移动,切回后与会话一致(边界审计第 122 轮)', async () => {
    const { service, launch, switchRoot } = setupWithRoot('/repo');
    const { client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 20, enabled: true });
    client.adjustLine = (line) => line;
    switchRoot('/other');
    await expect(
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 4, to: 7 }, { from: 5, to: 8 }, { from: 20, to: 23 }] }),
    ).resolves.toEqual([]);
    switchRoot('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([
      { file: '/repo/app.js', line: 23 },
      { file: '/repo/app.js', line: 8 },
    ]);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 8, enabled: false });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 23 }]);
  });

  it('移动结算前文件被删(那组用户断点已清)→ 校正过的断点不加回(边界审计第 123 轮复审)', async () => {
    const gates: (() => void)[] = [];
    let slow = false;
    const gone = new Set<string>();
    let current = '/repo';
    const { service, launch } = setup(
      async (p) => {
        if (slow) await new Promise<void>((res) => gates.push(res));
        if (gone.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return p;
      },
      async () => [],
      () => current,
    );
    const switchRoot = (root: string): void => {
      current = root;
      service.onWorkspaceRootChanged(7);
    };
    const { client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    client.adjustLine = (line) => line;
    switchRoot('/other');
    slow = true;
    const moving = service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 5, to: 8 }] });
    await new Promise((r) => setTimeout(r, 5));
    slow = false;
    gone.add('/repo/app.js');
    const changed = service.onFilesChanged('/repo', ['app.js']).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 5));
    for (const open of gates) open();
    await Promise.all([moving, changed]);
    switchRoot('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
  });

  it('换文件夹后推送 / 快照列出仍在运行的旧文件夹会话(otherRootSessionIds);切回或会话结束后不再列出', async () => {
    const { service, windowEvents, launch, switchRoot } = setupWithRoot('/repo');
    const { sessionId } = await launch(7);
    switchRoot('/other');
    expect(windowEvents.at(-1)).toEqual({
      win: 7,
      event: { type: 'user-breakpoints-changed', breakpoints: [], otherRootSessionIds: [sessionId] },
    });
    expect(service.otherRootSessionIds(7)).toEqual([sessionId]);
    await service.setUserBreakpoint(7, { file: '/other/b.js', line: 2, enabled: true });
    expect(windowEvents.at(-1)!.event).toMatchObject({ otherRootSessionIds: [sessionId] });
    switchRoot('/repo');
    expect(windowEvents.at(-1)!.event).not.toHaveProperty('otherRootSessionIds');
    expect(service.otherRootSessionIds(7)).toEqual([]);
    switchRoot('/other');
    await service.disconnect(sessionId);
    expect(service.otherRootSessionIds(7)).toEqual([]);
  });

  it('关闭文件夹(无工作区)单独一组;别的窗口不受影响', async () => {
    const { service, switchRoot } = setupWithRoot('/repo');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    await service.setUserBreakpoint(8, { file: '/repo/app.js', line: 9, enabled: true });
    switchRoot(null);
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    await service.setUserBreakpoint(7, { file: '/tmp/loose.js', line: 1, enabled: true });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/tmp/loose.js', line: 1 }]);
    switchRoot('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 2 }]);
    expect(service.userBreakpointSnapshot(8)).toEqual([{ file: '/repo/app.js', line: 9 }]);
  });

  it('上限按工作区根计:一个文件夹达上限,换个文件夹仍能设', async () => {
    const { service, switchRoot } = setupWithRoot('/repo');
    for (let line = 1; line <= DEBUG_USER_BREAKPOINTS_MAX; line++) {
      await service.setUserBreakpoint(7, { file: '/repo/app.js', line, enabled: true });
    }
    await expect(service.setUserBreakpoint(7, { file: '/repo/app.js', line: 0, enabled: true })).rejects.toMatchObject({
      code: 'BAD_INPUT',
    });
    switchRoot('/');
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 1, enabled: true });
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 1 }]);
  });

  it('暂存文件夹里断点所在文件被删 → 从暂存里删掉,不推事件(当前文件夹的列表没变)', async () => {
    let gone = false;
    const { service, windowEvents, switchRoot } = setupWithRoot('/repo', async (p) => {
      if (gone && p === '/repo/gone.js') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return p;
    });
    await service.setUserBreakpoint(7, { file: '/repo/gone.js', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/kept.js', line: 3, enabled: true });
    switchRoot('/');
    windowEvents.length = 0;
    gone = true;
    await service.onFilesChanged('/repo', ['gone.js']);
    expect(windowEvents).toEqual([]);
    switchRoot('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/kept.js', line: 3 }]);
  });
});

describe('断点随文本移动(VSCode updateBreakpoints,sendOnResourceSaved)', () => {
  it('用户断点即时改行(同行去重),返回完整列表、不推事件;下一个 launch 按新行下发', async () => {
    const { service, windowEvents, launch } = setup();
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 8, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/lib.js', line: 5, enabled: true });
    windowEvents.length = 0;
    await expect(
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 5, to: 8 }, { from: 8, to: 9 }] }),
    ).resolves.toEqual([
      { file: '/repo/app.js', line: 8 },
      { file: '/repo/app.js', line: 9 },
      { file: '/repo/lib.js', line: 5 },
    ]);
    // 落到同一行 → 只留一个
    await expect(service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 9, to: 8 }] })).resolves.toEqual([
      { file: '/repo/app.js', line: 8 },
      { file: '/repo/lib.js', line: 5 },
    ]);
    expect(windowEvents).toEqual([]);
    const { client } = await launch(7);
    const sent = client.requests.filter((r) => r.command === 'setBreakpoints').map((r) => r.args);
    expect(sent).toContainEqual(expect.objectContaining({ source: { path: '/repo/app.js' }, breakpoints: [{ line: 8 }] }));
  });

  // 移动在途时,main 此前发出的会话回报(移动前的行号)才送达,renderer 据它把会话红点拉回旧行;移动后若不再推送,
  // 直到保存都停在旧行(边界审计第 212 轮)→ 会话断点改了行就推该 source 的完整集合(排在那条旧回报之后,renderer 以它为准)
  it('会话断点随文本改行后推送该文件的会话断点集合(新行号)', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId } = await launch(7);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: true });
    sessionEvents.length = 0;
    await service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 5, to: 6 }] });
    const pushed = sessionEvents.map((e) => e.event).filter((e) => e.type === 'breakpoints-changed');
    expect(pushed.at(-1)).toMatchObject({ sessionId, file: '/repo/app.js', breakpoints: [{ line: 6 }] });
    // 没改到会话断点的移动不推
    sessionEvents.length = 0;
    await service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 40, to: 41 }] });
    expect(sessionEvents).toEqual([]);
  });

  // 1edc13c7f 后改行即推快照:改行清掉了 adapter 的回报,兜底成已验证 → 未绑定的空心红点一编辑就变实心、提示丢失
  //(此前 renderer 本地移动保留原状态;边界审计第 213 轮)→ 回报跟着改到新行,未验证 / 提示照旧
  it('未绑定的会话断点随文本改行后推送里仍是未验证,提示保留', async () => {
    const { service, sessionEvents, launch } = setup();
    const { client } = await launch(7);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 5, enabled: true });
    client.emit('breakpoint', { reason: 'changed', breakpoint: { id: 1, verified: false, line: 5, message: 'Unbound breakpoint' } });
    sessionEvents.length = 0;
    await service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 5, to: 6 }] });
    const pushed = sessionEvents.map((e) => e.event).filter((e) => e.type === 'breakpoints-changed');
    expect(pushed.at(-1)).toMatchObject({
      file: '/repo/app.js',
      breakpoints: [{ line: 6, verified: false, message: 'Unbound breakpoint' }],
    });
  });

  // 第 95 轮:校正过的断点(请求 4、显示 5)编辑后会话记录在 8、用户断点在 7,点掉红点 8 删不到用户断点
  it('adapter 校正过的用户断点:随编辑移动后用户断点与显示行同一行,点掉红点后彻底删除', async () => {
    const { service, launch } = setup();
    const { client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    client.adjustLine = (line) => line;
    await expect(
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 4, to: 7 }, { from: 5, to: 8 }] }),
    ).resolves.toEqual([{ file: '/repo/app.js', line: 8 }]);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 8, enabled: false });
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    expect(service.viewSnapshot(7)[0]?.breakpointsBySource ?? []).toEqual([]);
  });

  // 第 96 轮:请求行的新位置与另一条用户断点重合时,那一条被一起挪走
  it('校正过的断点对齐到显示行时,不带走恰好落在同一行的另一条用户断点', async () => {
    const { service, launch } = setup();
    const { client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true }); // 显示在第 5 行
    client.adjustLine = (line) => line;
    // 删掉第 3 行
    const after = await service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 4, to: 3 }, { from: 5, to: 4 }] });
    expect([...after].sort((a, b) => a.line - b.line)).toEqual([
      { file: '/repo/app.js', line: 3 },
      { file: '/repo/app.js', line: 4 },
    ]);
  });

  // 第 97 轮(上一提交的回归):逐条边删边加互相踩
  it.each([
    // 前一条的显示行新位置 = 后一条请求行的新位置
    { adjust: { 4: 6, 7: 9 }, set: [4, 7], moves: [[6, 5], [7, 5], [9, 7]], want: [5, 7] },
    // 两条校正到同一个红点
    { adjust: { 3: 5, 4: 5 }, set: [3, 4], moves: [[4, 3], [5, 4]], want: [4] },
    // 交叉校正
    { adjust: { 3: 6, 4: 5 }, set: [3, 4], moves: [[4, 3], [5, 4], [6, 5]], want: [4, 5] },
  ])('多条校正过的断点一起移动 → 用户断点 $want', async ({ adjust, set, moves, want }) => {
    const { service, launch } = setup();
    const { client } = await launch(7);
    client.adjustLine = (line) => (adjust as Partial<Record<number, number>>)[line] ?? line;
    for (const line of set) await service.setUserBreakpoint(7, { file: '/repo/app.js', line, enabled: true });
    client.adjustLine = (line) => line;
    const after = await service.moveUserBreakpoints(7, {
      file: '/repo/app.js',
      moves: moves.map(([from, to]) => ({ from: from!, to: to! })),
    });
    expect(after.map((bp) => bp.line).sort((a, b) => a - b)).toEqual(want);
  });

  // 第 98 轮:第一次移动的会话部分没完成时第二次到达(连按回车)—— 第一次收尾用的是过期的行号
  it.each([
    { adjust: { 1: 3, 5: 6 }, set: [1, 3, 5], m1: [[6, 8]], m2: [[3, 5], [5, 7], [8, 10]], want: [5, 10] },
    // 第 99 轮:换算后的行与应保留的断点重合 / 第二次的快照取在第一次收尾之前
    { adjust: { 5: 7 }, set: [3, 5, 6], m1: [[7, 6]], m2: [[5, 4], [6, 4]], want: [3, 4] },
    { adjust: { 6: 7 }, set: [5, 6], m1: [[5, 6], [6, 7], [7, 8]], m2: [[7, 6], [8, 7]], want: [6, 7] },
    { adjust: { 1: 3, 4: 6 }, set: [1, 4], m1: [[4, 3], [6, 4]], m2: [[3, 2], [4, 3]], want: [2, 3] },
  ])('连续两次移动(第一次未完成第二次就到)→ 结果与依次执行相同:$want', async ({ adjust, set, m1, m2, want }) => {
    const { service, launch } = setup();
    const { client } = await launch(7);
    client.adjustLine = (line) => (adjust as Partial<Record<number, number>>)[line] ?? line;
    for (const line of set) await service.setUserBreakpoint(7, { file: '/repo/app.js', line, enabled: true });
    client.adjustLine = (line) => line;
    const toMoves = (pairs: number[][]) => pairs.map(([from, to]) => ({ from: from!, to: to! }));
    const p1 = service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: toMoves(m1) });
    const p2 = service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: toMoves(m2) });
    await Promise.all([p1, p2]);
    expect(service.userBreakpointSnapshot(7).map((bp) => bp.line).sort((a, b) => a - b)).toEqual(want);
  });

  // 第 100 轮(上一提交的回归):移动排队时点断点栏,行号是编辑后的,却先于排队的移动生效
  it.each([
    { set: [5], m1: [[5, 6]], m2: [[6, 7]], click: { line: 6, enabled: true }, want: [6, 7] },
    { set: [5, 6], m1: [], m2: [[5, 6], [6, 7]], click: { line: 6, enabled: false }, want: [7] },
  ])('移动还在排队时增 / 删断点 → 按到达顺序生效:$want', async ({ set, m1, m2, click, want }) => {
    const { service, launch } = setup();
    await launch(7);
    for (const line of set) await service.setUserBreakpoint(7, { file: '/repo/app.js', line, enabled: true });
    const toMoves = (pairs: number[][]) => pairs.map(([from, to]) => ({ from: from!, to: to! }));
    await Promise.all([
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: toMoves(m1) }),
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: toMoves(m2) }),
      service.setUserBreakpoint(7, { file: '/repo/app.js', ...click }),
    ]);
    expect(service.userBreakpointSnapshot(7).map((bp) => bp.line).sort((a, b) => a - b)).toEqual(want);
  });

  it('agent 设的校正断点随编辑移动,不挪动用户断点', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    await service.setBreakpoints(sessionId, { file: '/repo/app.js', line: 4 });
    client.adjustLine = (line) => line;
    await expect(
      service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 4, to: 3 }, { from: 5, to: 4 }] }),
    ).resolves.toEqual([{ file: '/repo/app.js', line: 3 }]);
  });

  it('存活会话:按显示的行(adapter 校正后)改行,不立即下发(推改行后的快照);文件保存(有变化)后以 sourceModified 下发并推快照', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.adjustLine = (line) => (line === 4 ? 5 : line);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true }); // 显示在第 5 行
    await service.setBreakpoints(sessionId, { file: '/repo/app.js', line: 9 }); // agent 设的
    client.requests.length = 0;
    sessionEvents.length = 0;
    client.adjustLine = (line) => line;

    await service.moveUserBreakpoints(7, { file: '/repo/app.js', moves: [{ from: 5, to: 8 }, { from: 9, to: 12 }] });
    expect(client.commands()).not.toContain('setBreakpoints');
    expect(sessionEvents.map((e) => e.event)).toEqual([
      expect.objectContaining({ type: 'breakpoints-changed', breakpoints: [expect.objectContaining({ line: 8 }), expect.objectContaining({ line: 12 })] }),
    ]);
    // 重载后的快照显示改过的行
    expect(service.viewSnapshot(7)[0]?.breakpointsBySource[0]?.breakpoints).toEqual([
      expect.objectContaining({ file: '/repo/app.js', line: 8 }),
      expect.objectContaining({ file: '/repo/app.js', line: 12 }),
    ]);

    // 别的文件变化不触发
    await service.onFilesChanged('/repo', ['other.js']);
    expect(client.commands()).not.toContain('setBreakpoints');

    await service.onFilesChanged('/repo', ['app.js']);
    expect(client.requests.filter((r) => r.command === 'setBreakpoints').map((r) => r.args)).toEqual([
      { source: { path: '/repo/app.js' }, breakpoints: [{ line: 8 }, { line: 12 }], sourceModified: true },
    ]);
    expect(sessionEvents.at(-1)?.event).toMatchObject({
      type: 'breakpoints-changed',
      breakpoints: [{ line: 8 }, { line: 12 }],
    });
    // 已下发:之后的变化不再重发
    client.requests.length = 0;
    await service.onFilesChanged('/repo', ['app.js']);
    expect(client.commands()).not.toContain('setBreakpoints');
  });
});

describe('文件删除 / 改名(VSCode onFileChanges 对 DELETED 删除断点)', () => {
  const gone = new Set<string>();
  const realpath = async (p: string): Promise<string> => {
    if ([...gone].some((g) => p === g || p.startsWith(`${g}/`))) {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return p;
  };
  afterEach(() => gone.clear());

  it('断点所在文件不在了 → 删掉这些用户断点并推 user-breakpoints-changed;改回原名 / 重建同名文件也不复活', async () => {
    const { service, windowEvents } = setup(realpath);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/lib.js', line: 1, enabled: true });
    windowEvents.length = 0;
    gone.add('/repo/app.js');
    await service.onFilesChanged('/repo', ['app.js']);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/lib.js', line: 1 }]);
    expect(windowEvents).toEqual([
      { win: 7, event: { type: 'user-breakpoints-changed', breakpoints: [{ file: '/repo/lib.js', line: 1 }] } },
    ]);
    gone.clear(); // 改回原名
    await service.onFilesChanged('/repo', ['app.js']);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/lib.js', line: 1 }]);
  });

  // 用户断点已同步进存活会话:只删列表时 adapter 里仍在、程序照样停,重建同名文件时红点又出现
  it('调试中断点所在文件被删 → 也从会话里删(adapter 收到不含该行的 setBreakpoints);agent 设的同文件断点不动', async () => {
    const { service, launch } = setup(realpath);
    const { sessionId, client } = await launch(7);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 4, enabled: true });
    await service.setBreakpoints(sessionId, { file: '/repo/app.js', line: 9 }); // agent 设的
    client.requests.length = 0;
    gone.add('/repo/app.js');
    await service.onFilesChanged('/repo', ['app.js']);
    const sent = client.requests.filter((r) => r.command === 'setBreakpoints').map((r) => r.args);
    expect(sent.at(-1)).toEqual(expect.objectContaining({ breakpoints: [{ line: 9 }] }));
    expect(service.viewSnapshot(7)[0]?.breakpointsBySource[0]?.breakpoints.map((b) => b.line)).toEqual([9]);
  });

  it('调试中只改大小写的改名(旧拼写仍能 realpath、解析成新拼写)→ 同样从会话里删', async () => {
    let disk = 'app.js';
    const { service, launch } = setup(
      async (p) => (p.toLowerCase() === '/repo/app.js' ? `/repo/${disk}` : p),
      async () => [disk],
    );
    const { client } = await launch(7);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    client.requests.length = 0;
    disk = 'App.js';
    await service.onFilesChanged('/repo', ['app.js', 'App.js']);
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    const sent = client.requests.filter((r) => r.command === 'setBreakpoints').map((r) => r.args);
    expect(sent.at(-1)).toEqual(expect.objectContaining({ breakpoints: [] }));
  });

  it('所在目录被删 / 改名 → 连带其下文件的断点;其它错误(无权限等)不删', async () => {
    const { service } = setup(async (p) => {
      if (p.startsWith('/repo/locked/')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return realpath(p);
    });
    await service.setUserBreakpoint(7, { file: '/repo/src/a.js', line: 1, enabled: true });
    await service.setUserBreakpoint(8, { file: '/repo/src/deep/b.ts', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/locked/c.js', line: 3, enabled: true });
    gone.add('/repo/src');
    await service.onFilesChanged('/repo', ['src', 'locked']);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/locked/c.js', line: 3 }]);
    expect(service.userBreakpointSnapshot(8)).toEqual([]);
  });

  it('大小写不敏感的文件系统上只改大小写的改名(app.js → App.js,旧拼写仍能 realpath)→ 同样删;目录只改大小写连带其下;规范化形式不同 / 读不了目录不删', async () => {
    // 模拟 macOS:任何大小写都 realpath 成功,目录项是磁盘上的拼写。
    const listing = new Map<string, string[]>([
      ['/repo', ['App.js', 'Src', 'café.js', 'lib.js']],
    ]);
    const { service, windowEvents } = setup(
      async (p) => p,
      async (dir) => {
        const entries = listing.get(dir);
        if (!entries) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return entries;
      },
    );
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/src/a.js', line: 1, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/café.js', line: 4, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/lib.js', line: 5, enabled: true });
    await service.setUserBreakpoint(7, { file: '/locked/x.js', line: 6, enabled: true });
    windowEvents.length = 0;
    await service.onFilesChanged('/repo', ['app.js', 'App.js', 'src', 'Src', 'café.js', 'lib.js']);
    await service.onFilesChanged('/locked', ['x.js']);
    expect(service.userBreakpointSnapshot(7)).toEqual([
      { file: '/repo/café.js', line: 4 },
      { file: '/repo/lib.js', line: 5 },
      { file: '/locked/x.js', line: 6 },
    ]);
    expect(windowEvents).toHaveLength(1);
    // 之后在新拼写上设、再删 → 不残留(launch 不再停)
    await service.setUserBreakpoint(7, { file: '/repo/App.js', line: 2, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/App.js', line: 2, enabled: false });
    expect(service.userBreakpointSnapshot(7).some((bp) => bp.line === 2)).toBe(false);
  });

  it('断点拼写本来就和磁盘大小写不同(堆栈帧 / 终端链接打开的 src/app.js,磁盘是 App.js):目录级事件 / 保存 / 经该拼写原子写都不删', async () => {
    const { service, windowEvents } = setup(
      async (p) => p,
      async (dir) => (dir === '/repo/src' ? ['App.js', 'other.js'] : ['src']),
    );
    await service.setUserBreakpoint(7, { file: '/repo/src/app.js', line: 2, enabled: true });
    windowEvents.length = 0;
    await service.onFilesChanged('/repo/src'); // 同刻 > DIR_CHANGED_FILES_MAX 项 / 平台不给 filename
    await service.onFilesChanged('/repo'); // 根目录事件
    await service.onFilesChanged('/repo/src', ['App.js']); // 按磁盘拼写保存(macOS FSEvents 报磁盘拼写)
    await service.onFilesChanged('/repo/src', ['.tmp1', 'app.js']); // 经小写路径原子写(临时文件 + rename,FSEvents 报写入方拼写)
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/src/app.js', line: 2 }]);
    expect(windowEvents).toEqual([]);
  });

  it('事件同时报两种拼写但目录里原拼写仍在(大小写敏感卷上 app.js 与 App.js 并存)/ 读不了目录 → 都不删', async () => {
    let readable = true;
    const { service, windowEvents } = setup(
      async (p) => p,
      async () => {
        if (!readable) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return ['app.js', 'App.js'];
      },
    );
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 2, enabled: true });
    windowEvents.length = 0;
    await service.onFilesChanged('/repo', ['app.js', 'App.js']); // 新建 App.js 与 app.js 并存
    readable = false;
    await service.onFilesChanged('/repo', ['app.js', 'App.js']);
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 2 }]);
    expect(windowEvents).toEqual([]);
  });

  it('同一事件里多个候选断点只读一次变化的目录', async () => {
    let reads = 0;
    const { service } = setup(
      async (p) => p,
      async () => {
        reads += 1;
        return ['App.js', 'Lib', 'b.js'];
      },
    );
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 1, enabled: true });
    await service.setUserBreakpoint(7, { file: '/repo/lib/x.js', line: 2, enabled: true });
    await service.setUserBreakpoint(8, { file: '/repo/lib/y.js', line: 3, enabled: true });
    await service.onFilesChanged('/repo', ['app.js', 'App.js', 'lib', 'Lib', 'b.js']);
    expect(reads).toBe(1);
    expect(service.userBreakpointSnapshot(7)).toEqual([]);
    expect(service.userBreakpointSnapshot(8)).toEqual([]);
  });

  it('文件还在(保存 / 内容变化)不删', async () => {
    const { service, windowEvents } = setup(realpath);
    await service.setUserBreakpoint(7, { file: '/repo/app.js', line: 3, enabled: true });
    windowEvents.length = 0;
    await service.onFilesChanged('/repo');
    expect(service.userBreakpointSnapshot(7)).toEqual([{ file: '/repo/app.js', line: 3 }]);
    expect(windowEvents).toEqual([]);
  });
});

describe('程序输出:环形缓冲 + 合批推送 + read_output', () => {
  it('output 事件去 ANSI、telemetry 不收、category 缺省 console;50ms 合批成一个 output 事件推给 renderer', async () => {
    const { sessionEvents, launch, service } = setup();
    const { sessionId, client } = await launch(7);
    vi.useFakeTimers();
    client.emit('output', { category: 'stdout', output: '\u001b[32mhello\u001b[0m\n' });
    client.emit('output', { category: 'telemetry', output: '{"x":1}' });
    client.emit('output', { output: 'adapter note\n' });
    client.emit('output', { category: 'stderr', output: 'boom\n' });
    expect(sessionEvents.filter((e) => e.event.type === 'output')).toEqual([]);
    vi.advanceTimersByTime(DEBUG_OUTPUT_FLUSH_MS);
    const outputs = sessionEvents.filter((e) => e.event.type === 'output');
    expect(outputs).toEqual([
      {
        win: 7,
        event: {
          type: 'output',
          sessionId,
          entries: [
            { seq: 0, category: 'stdout', output: 'hello\n' },
            { seq: 1, category: 'console', output: 'adapter note\n' },
            { seq: 2, category: 'stderr', output: 'boom\n' },
          ],
        },
      },
    ]);
    expect(service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 65536 })).toEqual({
      entries: [
        { seq: 0, category: 'stdout', output: 'hello\n' },
        { seq: 1, category: 'console', output: 'adapter note\n' },
        { seq: 2, category: 'stderr', output: 'boom\n' },
      ],
      next_seq: 3,
      truncated: false,
      has_more: false,
    });
  });

  // 第 161 轮 A1 #2:此前单条按 16 KiB 只留开头 —— 结尾换行丢失(下一条被拼进同一行)、同一事件后面的行整行丢失且无标记
  it('单条超过 16 KiB 按行截断:保留每行结尾换行、截短的行标「…」、后面的行不丢;中间省略的行以一行「…」标出', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.emit('output', { category: 'stdout', output: `${'B'.repeat(20_000)}\n` });
    client.emit('output', { category: 'stdout', output: `${'A'.repeat(20_000)}\nSECOND\n` });
    const many = Array.from({ length: 3000 }, (_, i) => `line ${i}\n`).join('');
    client.emit('output', { category: 'stdout', output: many });
    const [b, a, m] = service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 1 << 20 }).entries.map((e) => e.output);
    for (const out of [b!, a!, m!]) expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(16 * 1024);
    expect(b).toMatch(/^…B+\n$/); // 只有一行:留结尾(同下面的进度条)
    expect(a).toMatch(/^A+…\nSECOND\n$/);
    const lines = m!.split(/(?<=\n)/);
    expect(lines[0]).toBe('line 0\n');
    expect(lines.at(-1)).toBe('line 2999\n');
    expect(lines.filter((l) => l === '…\n')).toHaveLength(1);
    expect(lines.every((l) => l === '…\n' || /^line \d+\n$/.test(l))).toBe(true);
  });

  // 第 162 轮 A2 #2:`\r` 进度条整段(无换行)超 16 KiB 时此前留开头 —— 看不到最新进度,与 renderer 拼接后只留尾部相反
  it('单条超过 16 KiB 时末行(含无换行的 `\\r` 进度条)留结尾、行首标「…」;前面的行仍留开头', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    const progress = Array.from({ length: 12_000 }, (_, i) => `\r${String(i).padStart(7, '0')}`).join(''); // 96 KB
    client.emit('output', { category: 'stdout', output: progress });
    client.emit('output', { category: 'stdout', output: `${'H'.repeat(20_000)}\n${progress}` });
    client.emit('output', { category: 'stdout', output: `进度😀${progress}\n` });
    const [p, hp, cjk] = service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 1 << 20 }).entries.map((e) => e.output);
    for (const out of [p!, hp!, cjk!]) expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(16 * 1024);
    expect(p!.startsWith('…')).toBe(true);
    expect(p!.endsWith('\r0011999')).toBe(true);
    expect(new TextEncoder().encode(p!).length).toBeGreaterThan(16 * 1024 - 8);
    expect(hp).toMatch(/^H+…\n…[\r\d]+$/);
    expect(hp!.endsWith('\r0011999')).toBe(true);
    expect(cjk!.startsWith('…')).toBe(true);
    expect(cjk!.endsWith('\r0011999\n')).toBe(true);
  });

  // 第 162 轮 A2 #1:首条单独超限时此前只给开头并跳过该条(next_seq 越过、has_more 可能 false),剩余内容永远读不到
  it('read_output:since_seq 增量读、max_bytes 截断(至少一条)、has_more;首条超限分段读,next_offset / since_offset 续读剩余', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    for (const text of ['aaaa', 'bbbb', 'cccc']) client.emit('output', { category: 'stdout', output: text });
    const first = service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 9 });
    expect(first).toEqual({
      entries: [
        { seq: 0, category: 'stdout', output: 'aaaa' },
        { seq: 1, category: 'stdout', output: 'bbbb' },
      ],
      next_seq: 2,
      truncated: false,
      has_more: true,
    });
    const part = service.readOutput(sessionId, { sinceSeq: first.next_seq, sinceOffset: 0, maxBytes: 2 });
    expect(part).toEqual({
      entries: [{ seq: 2, category: 'stdout', output: 'cc' }],
      next_seq: 2,
      next_offset: 2,
      truncated: false,
      has_more: true,
    });
    expect(service.readOutput(sessionId, { sinceSeq: part.next_seq, sinceOffset: part.next_offset, maxBytes: 100 })).toEqual({
      entries: [{ seq: 2, category: 'stdout', output: 'cc' }],
      next_seq: 3,
      truncated: false,
      has_more: false,
    });
    // 读完一条的偏移(过期游标)→ 跳过该条,不重读
    expect(service.readOutput(sessionId, { sinceSeq: 2, sinceOffset: 4, maxBytes: 100 })).toMatchObject({
      entries: [],
      next_seq: 3,
      has_more: false,
    });
    // 读到末尾:没有新输出时 next_seq 不动
    expect(service.readOutput(sessionId, { sinceSeq: 3, maxBytes: 100 })).toEqual({
      entries: [],
      next_seq: 3,
      truncated: false,
      has_more: false,
    });
  });

  it('read_output 分段续读多字节输出:拼回原文、不切开字符;max_bytes 小于一个字符时仍前进一个字符', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    const text = 'a中😀é\nb'.repeat(5);
    client.emit('output', { category: 'stdout', output: text });
    client.emit('output', { category: 'stdout', output: 'next entry is longer' });
    for (const maxBytes of [1, 2, 3, 5, 7]) {
      let seq = 0;
      let offset: number | undefined = 0;
      let got = '';
      for (let guard = 0; guard < 200 && seq === 0; guard += 1) {
        const r = service.readOutput(sessionId, { sinceSeq: seq, sinceOffset: offset, maxBytes });
        for (const e of r.entries) if (e.seq === 0) got += e.output;
        expect(r.has_more).toBe(true);
        seq = r.next_seq;
        offset = r.next_offset ?? 0;
      }
      expect(got).toBe(text);
      expect(seq).toBe(1);
    }
  });

  // 第 163 轮 A1 #3:兜底「至少一个字符」恰好取到该条剩余全部时,此前仍给 next_offset(指向末尾)与 has_more=true
  it('read_output 分段续读恰好读到该条末尾:next_seq 前进、不给 next_offset,has_more 按缓冲实际', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.emit('output', { category: 'stdout', output: 'a😀' });
    const head = service.readOutput(sessionId, { sinceSeq: 0, sinceOffset: 0, maxBytes: 2 });
    expect(head).toEqual({
      entries: [{ seq: 0, category: 'stdout', output: 'a' }],
      next_seq: 0,
      next_offset: 1,
      truncated: false,
      has_more: true,
    });
    expect(service.readOutput(sessionId, { sinceSeq: 0, sinceOffset: head.next_offset, maxBytes: 2 })).toEqual({
      entries: [{ seq: 0, category: 'stdout', output: '😀' }],
      next_seq: 1,
      truncated: false,
      has_more: false,
    });
    client.emit('output', { category: 'stdout', output: 'z' });
    expect(service.readOutput(sessionId, { sinceSeq: 0, sinceOffset: 1, maxBytes: 2 })).toMatchObject({
      next_seq: 1,
      has_more: true,
    });
  });

  // 第 163 轮 A1 #4:不认识 since_offset 的旧调用方只按 next_seq 续读;首条超限时此前 next_seq 停在原地 → 死循环
  it('read_output 不传 since_offset:超限首条截短、末尾加 …,next_seq 越过该条(旧调用方不死循环)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    for (const text of ['cccccccc', 'dd']) client.emit('output', { category: 'stdout', output: text });
    expect(service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 5 })).toEqual({
      entries: [{ seq: 0, category: 'stdout', output: 'cc…' }],
      next_seq: 1,
      truncated: false,
      has_more: true,
    });
    let seq = 0;
    const got: string[] = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const r = service.readOutput(sessionId, { sinceSeq: seq, maxBytes: 5 });
      got.push(...r.entries.map((e) => e.output));
      seq = r.next_seq;
      if (!r.has_more) break;
    }
    expect(got).toEqual(['cc…', 'dd']);
    expect(seq).toBe(2);
  });

  // 第 164 轮 A2 #4:max_bytes ≤ 3 时 `…` 本身就占满(3 字节),此前只返回 `…`、该条内容一个字符也没有就被越过
  it('read_output 不传 since_offset 且 max_bytes 小于 … 加一个字符:仍返回至少一个完整字符再加 …(可略超 max_bytes)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    for (const text of ['😀cccccc', 'dd']) client.emit('output', { category: 'stdout', output: text });
    for (const maxBytes of [1, 2, 3, 5]) {
      expect(service.readOutput(sessionId, { sinceSeq: 0, maxBytes })).toEqual({
        entries: [{ seq: 0, category: 'stdout', output: '😀…' }],
        next_seq: 1,
        truncated: false,
        has_more: true,
      });
    }
    expect(service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 8 }).entries[0]!.output).toBe('😀c…');
  });

  it('超过条数上限丢最旧:从被丢弃的位置读 → truncated', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    for (let i = 0; i <= DEBUG_OUTPUT_ENTRIES_MAX; i += 1) client.emit('output', { category: 'stdout', output: 'x' });
    const page = service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 4 });
    expect(page.truncated).toBe(true);
    expect(page.entries[0]?.seq).toBe(1);
    expect(service.readOutput(sessionId, { sinceSeq: 1, maxBytes: 4 }).truncated).toBe(false);
  });

  it('程序结束:未推的输出先推完再推 terminated;结束后仍可 read_output', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.emit('output', { category: 'stdout', output: 'last words\n' });
    client.emit('terminated', {});
    expect(sessionEvents.slice(-2).map((e) => e.event.type)).toEqual(['output', 'terminated']);
    expect(service.readOutput(sessionId, { sinceSeq: 0, maxBytes: 100 }).entries).toEqual([
      { seq: 0, category: 'stdout', output: 'last words\n' },
    ]);
  });

  // 真实 js-debug:程序抛错崩溃时 child 先发 terminated,父连接随后才发崩溃的 stderr(异常栈)。VSCode raw.onDidOutput
  // 不看会话状态,结束后到达的输出照样进控制台;会话拆除(teardown)后才不再推。
  it('会话结束后才到达的输出(崩溃栈)仍合批推给 renderer;拆除后不再推', async () => {
    const { service, sessionEvents, launch } = setup();
    const { sessionId, client } = await launch(7);
    vi.useFakeTimers();
    client.emit('terminated', {});
    expect(sessionEvents.at(-1)?.event.type).toBe('terminated');
    client.emit('output', { category: 'stderr', output: 'Error: x2\n    at main.js:1:7\n' });
    vi.advanceTimersByTime(DEBUG_OUTPUT_FLUSH_MS);
    expect(sessionEvents.at(-1)).toEqual({
      win: 7,
      event: {
        type: 'output',
        sessionId,
        entries: [{ seq: 0, category: 'stderr', output: 'Error: x2\n    at main.js:1:7\n' }],
      },
    });
    vi.useRealTimers();
    await service.disconnect(sessionId);
    const count = sessionEvents.length;
    client.emit('output', { category: 'stderr', output: 'late\n' });
    await new Promise((resolve) => setTimeout(resolve, DEBUG_OUTPUT_FLUSH_MS + 10));
    expect(sessionEvents.length).toBe(count);
  });

  it('subscribe 快照带最近的输出(重载后控制台不清空)', async () => {
    const { service, launch } = setup();
    const { sessionId, client } = await launch(7);
    client.emit('output', { category: 'stdout', output: 'hi\n' });
    expect(service.viewSnapshot(7)).toEqual([
      expect.objectContaining({ session_id: sessionId, output: [{ seq: 0, category: 'stdout', output: 'hi\n' }] }),
    ]);
  });
});

describe('程序输出去 ANSI(stripAnsi)', () => {
  it('带中间字节的两字节序列(ESC ( B)、DECSC / DECRC、ESC =、DCS / APC 字符串序列整段去掉,不留 ESC 与载荷', () => {
    expect(stripAnsi('x\u001b(B\u001b[my')).toBe('xy'); // tput sgr0
    expect(stripAnsi('a\u001b7b\u001b8c')).toBe('abc');
    expect(stripAnsi('a\u001b=b\u001b>c')).toBe('abc');
    expect(stripAnsi('x\u001bPq#0;2;0;0;0#0~~\u001b\\y')).toBe('xy');
    expect(stripAnsi('x\u001b_payload\u001b\\y')).toBe('xy');
    expect(stripAnsi('x\u001b]0;title\u0007y\u001b[1;31mz')).toBe('xyz');
    // BEL 只终结 OSC(xterm 同):DCS / APC 里的 BEL 是载荷,序列到 ST 才结束
    expect(stripAnsi('x\u001bPa\u0007b\u001b\\y')).toBe('xy');
    expect(stripAnsi('x\u001b_a\u0007b\u001b\\y')).toBe('xy');
  });

  it('CAN / SUB 取消字符串序列、8 位 ST 0x9C 终结它(xterm 同):后面的正文照常保留', () => {
    for (const end of ['\u0018', '\u001a', '\u009c']) {
      expect(stripAnsi(`\u001b]0;t${end}visible\r\nnext`)).toBe('visible\r\nnext');
      expect(stripAnsi(`x\u001bPq${end}y`)).toBe('xy');
    }
    // CSI 中途遇 CAN / SUB 取消(整段不显示)
    expect(stripAnsi('\u001b[31\u0018mtext')).toBe('mtext');
    expect(stripAnsi('\u009b31\u001amtext')).toBe('mtext');
  });

  it('8 位 C1 引导的 OSC / DCS / SOS / PM / APC 同 ESC 引导的写法去掉', () => {
    expect(stripAnsi('\u009d0;title\u0007text')).toBe('text');
    expect(stripAnsi('\u009d0;title\u009ctext')).toBe('text');
    for (const intro of ['\u0090', '\u0098', '\u009e', '\u009f']) expect(stripAnsi(`a${intro}payload\u001b\\b`)).toBe('ab');
  });
});
