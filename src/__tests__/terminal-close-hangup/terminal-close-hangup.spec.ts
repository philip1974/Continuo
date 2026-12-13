// BDD: terminal-close-hangup —— 关终端 / 强杀 / 退出应用先向 shell 发 SIGHUP(VSCode node-pty IPty.kill() 默认 SIGHUP),
// shell 把作业一并挂断,后台作业不成孤儿;宽限期后仍未退出再 SIGKILL。见 README.md。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWindow } from '../migration-step1-pty-handover/fixtures';

const sm = vi.hoisted(() => ({
  // 与 server-node SessionManager 的私有字段同形:sessions Map → { pty };shell 退出 / sm.kill 后删会话
  sessions: new Map<string, { pty: { readonly pid: number } }>(),
  /** SessionManager 构造时传入的 onExit(PTY 自然退出回调)。 */
  onExit: undefined as ((id: string, info: { exitCode: number; signal?: number }) => void) | undefined,
  sendInput: vi.fn(async () => ({})),
  kill: vi.fn(async ({ session_id }: { session_id: string }) => {
    sm.sessions.delete(session_id);
    return {};
  }),
}));

vi.mock('@continuo-terminal/server-node', async () => ({
  ...(await vi.importActual<typeof import('@continuo-terminal/server-node')>('@continuo-terminal/server-node')),
  SessionManager: vi.fn().mockImplementation(function (opts: { onExit?: typeof sm.onExit }) {
    sm.onExit = opts.onExit;
    return {
      sessions: sm.sessions,
      create: vi.fn(async ({ session_id }: { session_id: string }) => ({ session_id })),
      sendInput: sm.sendInput,
      kill: sm.kill,
    };
  }),
  prepareShellIntegrationEnv: vi.fn(async (_shell: string, env: Record<string, string>) => ({ env, cleanup: async () => {} })),
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn((k: string) => `/tmp/test-${k}`) }, BrowserWindow: {} }));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: vi.fn(() => 'en') }));
vi.mock('../../../electron/main/services/pty-lang', () => ({ withPtyLangEnv: vi.fn((env) => env) }));

import * as terminalService from '../../../electron/main/services/terminal.service';
import * as terminalSessions from '../../../electron/main/services/terminal-sessions.service';
import { setMcpRevokers } from '../../../electron/main/services/mcp-host.service';

const sigkills = (): string[] =>
  sm.kill.mock.calls.filter(([input]) => (input as { signal?: string }).signal === 'SIGKILL').map(([input]) => input.session_id);

let signals: [number, string][] = [];
let killSpy: { mockRestore(): void } | undefined;

async function open(id: string, pid: number | null): Promise<void> {
  terminalSessions.add({ id, title: id, cwd: '/repo', originHint: 'user', ownerWindowId: 1 });
  await terminalService.createTerminal(id, makeWindow(1), '/bin/zsh', [], '/repo');
  if (pid !== null) sm.sessions.set(id, { pty: { pid } });
}

/** shell 收到 SIGHUP 后自行退出(SessionManager 删会话)。 */
function shellExits(id: string): void {
  sm.sessions.delete(id);
}

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

describe('关终端 / 退出应用先挂断 shell(SIGHUP)', () => {
  beforeEach(() => {
    // 挂断(SIGHUP)是 POSIX 行为:用例默认按 POSIX 跑(Windows runner 上也一样);Windows 分支见第 6 条
    if (process.platform === 'win32') Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    vi.useFakeTimers();
    terminalService.__resetForTest();
    terminalService.resetTerminalShutdownForTest();
    terminalSessions._reset();
    setMcpRevokers({ byToken: vi.fn(), byWindow: vi.fn() });
    sm.sessions.clear();
    signals = [];
    killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal: string) => {
      signals.push([pid, signal]);
      return true;
    }) as typeof process.kill);
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
    vi.clearAllTimers();
    vi.useRealTimers();
    killSpy?.mockRestore();
    sm.sendInput.mockClear();
    sm.kill.mockClear();
  });

  it('1 关闭终端:立即向该会话的 shell pid 发 SIGHUP,不写 Ctrl+C;3 秒后仍在才 SIGKILL', async () => {
    await open('a', 4242);
    terminalService.kill('a');
    expect(signals).toEqual([[4242, 'SIGHUP']]);
    expect(sm.sendInput).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(sigkills()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sigkills()).toEqual(['a']);
  });

  it('2 强杀:先 SIGHUP,500ms 后仍在才 SIGKILL;期间已退出则 SIGKILL 是 no-op', async () => {
    await open('a', 4242);
    terminalService.forceKill('a');
    expect(signals).toEqual([[4242, 'SIGHUP']]);
    expect(terminalService.has('a')).toBe(false); // 本地状态同步清理
    await vi.advanceTimersByTimeAsync(499);
    expect(sigkills()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sigkills()).toEqual(['a']);
  });

  it('3 退出应用:同时挂断全部 shell,全部退出即不再等,随后 SIGKILL 兜底', async () => {
    await open('a', 1001);
    await open('b', 1002);
    let done = false;
    const p = terminalService.cleanupAll().then(() => {
      done = true;
    });
    expect(signals).toEqual([
      [1001, 'SIGHUP'],
      [1002, 'SIGHUP'],
    ]);
    expect(sigkills()).toEqual([]);
    shellExits('a');
    shellExits('b');
    await vi.advanceTimersByTimeAsync(40);
    await p;
    expect(done).toBe(true);
  });

  it('4 退出应用:shell 不理会 SIGHUP → 至多等 500ms 再 SIGKILL', async () => {
    await open('a', 1001);
    let done = false;
    const p = terminalService.cleanupAll().then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(done).toBe(false);
    expect(sigkills()).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(sigkills()).toEqual(['a']);
  });

  it('5 拿不到 shell pid(SessionManager 已无该会话)→ 不发信号,关闭退回 Ctrl+C,强杀立即 SIGKILL', async () => {
    await open('a', null);
    await open('b', null);
    terminalService.kill('a');
    expect(sm.sendInput).toHaveBeenCalledWith({ session_id: 'a', data: '\x03' });
    terminalService.forceKill('b');
    expect(sigkills()).toEqual(['b']);
    expect(signals).toEqual([]);
  });

  it('6 Windows 无 SIGHUP:保持原行为(Ctrl+C + 3s SIGKILL)', async () => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    await open('a', 4242);
    terminalService.kill('a');
    expect(signals).toEqual([]);
    expect(sm.sendInput).toHaveBeenCalledWith({ session_id: 'a', data: '\x03' });
  });

  it('7 shell 被信号终止(挂断后退出):退出码记 128 + 信号号(SIGHUP → 129);正常退出照记退出码', async () => {
    await open('a', 4242);
    await open('b', 4243);
    terminalService.kill('a');
    // node-pty:被信号终止时 exitCode 为 0、signal 为信号号
    sm.onExit?.('a', { exitCode: 0, signal: 1 });
    sm.onExit?.('b', { exitCode: 3, signal: 0 });
    expect(terminalSessions.get('a')?.exitCode).toBe(129);
    expect(terminalSessions.get('b')?.exitCode).toBe(3);
  });
});
