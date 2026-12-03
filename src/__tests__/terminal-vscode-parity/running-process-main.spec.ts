// BDD: terminal-vscode-parity / 4 main 侧判定「终端里有正在运行的子程序」(node-pty 前台进程名 vs shell 名;
// 前台是 shell 时再看 shell 的子进程 —— 后台作业,VSCode ChildProcessMonitor)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWindow } from '../migration-step1-pty-handover/fixtures';

const sm = vi.hoisted(() => ({
  // 与 server-node SessionManager 的私有字段同形:sessions Map → { pty }
  sessions: new Map<string, { pty: { readonly process: string; readonly pid?: number } }>(),
}));

vi.mock('@continuo-terminal/server-node', async () => ({
  ...(await vi.importActual<typeof import('@continuo-terminal/server-node')>('@continuo-terminal/server-node')),
  SessionManager: vi.fn().mockImplementation(function () {
    return {
      sessions: sm.sessions,
      create: vi.fn(async ({ session_id }: { session_id: string }) => ({ session_id })),
      kill: vi.fn(async () => ({})),
    };
  }),
  prepareShellIntegrationEnv: vi.fn(async (_shell: string, env: Record<string, string>) => ({ env, cleanup: async () => {} })),
}));
vi.mock('electron', () => ({ app: { getPath: vi.fn((k: string) => `/tmp/test-${k}`) }, BrowserWindow: {} }));
vi.mock('../../../electron/main/services/settings.service', () => ({ getCurrentLocale: vi.fn(() => 'en') }));
vi.mock('../../../electron/main/services/pty-lang', () => ({ withPtyLangEnv: vi.fn((env) => env) }));

import * as terminalService from '../../../electron/main/services/terminal.service';
import * as terminalSessions from '../../../electron/main/services/terminal-sessions.service';
import { makeRunningProcessHandler } from '../../../electron/main/ipc/terminal.ipc';
import {
  countedChildProcess,
  parseChildProcesses,
  shellChildProcess,
} from '../../../electron/main/services/terminal-child-processes';

async function open(id: string, foreground: string, ownerWindowId = 1, pid = 4242) {
  terminalSessions.add({ id, title: id, cwd: '/tmp', originHint: 'user', ownerWindowId });
  await terminalService.createTerminal(id, makeWindow(ownerWindowId), '/bin/zsh', [], '/tmp');
  sm.sessions.set(id, { pty: { process: foreground, pid } });
}

// `ps -A -o pid=,ppid=,comm=` 形态:shell 4242 有一个后台 sleep;另有无关进程
const PS_WITH_BG_JOB = ['    1     0 /sbin/launchd', ' 4242  4000 -zsh', ' 4300  4242 /bin/sleep', ' 4301  4300 /usr/bin/foo'].join('\n');
const PS_IDLE = ['    1     0 /sbin/launchd', ' 4242  4000 -zsh'].join('\n');
const ps = (stdout: string) => ({ platform: 'darwin' as const, runPs: vi.fn(async () => stdout) });

describe('runningChildProcess', () => {
  beforeEach(() => {
    terminalService.__resetForTest();
    terminalSessions._reset();
    sm.sessions.clear();
  });
  afterEach(() => vi.clearAllMocks());

  it('前台是 shell 本身且 shell 无子进程 → null;前台是其它程序 → 返回其名(不查进程树)', async () => {
    await open('idle', 'zsh');
    await open('busy', 'sleep');
    const deps = ps(PS_IDLE);
    expect(await terminalService.runningChildProcess('idle', deps)).toBeNull();
    expect(await terminalService.runningChildProcess('busy', deps)).toBe('sleep');
    expect(deps.runPs).toHaveBeenCalledTimes(1);
  });
  it('前台是 shell 但 shell 有后台作业(`sleep 317 &`)→ 返回该子进程名', async () => {
    await open('bg', 'zsh');
    expect(await terminalService.runningChildProcess('bg', ps(PS_WITH_BG_JOB))).toBe('sleep');
  });
  it('进程树查询失败 / Windows → 回退前台判定(null)', async () => {
    await open('bg', 'zsh');
    expect(
      await terminalService.runningChildProcess('bg', { platform: 'darwin', runPs: vi.fn(async () => Promise.reject(new Error('timeout'))) }),
    ).toBeNull();
    expect(await terminalService.runningChildProcess('bg', { platform: 'win32', runPs: vi.fn(async () => PS_WITH_BG_JOB) })).toBeNull();
  });
  it('无实例(已退出 / 未知 id)或取进程名抛错 → null', async () => {
    expect(await terminalService.runningChildProcess('nope')).toBeNull();
    await open('broken', 'zsh');
    sm.sessions.set('broken', {
      pty: {
        get process(): string {
          throw new Error('EBADF');
        },
      },
    });
    expect(await terminalService.runningChildProcess('broken')).toBeNull();
  });
  it('IPC handler:只允许本窗口的会话,返回 { process }', async () => {
    await open('busy', 'vim', 1);
    const handler = makeRunningProcessHandler();
    expect(await handler({ id: 'busy' }, makeWindow(1) as never)).toEqual({ process: 'vim' });
    await expect(handler({ id: 'busy' }, makeWindow(2) as never)).rejects.toThrow(/not found/);
  });
});

describe('shell 子进程判定(VSCode childProcessMonitor._processContainsChildren + ignoreProcessNames 默认值)', () => {
  it('只取直接子进程,按 pid 升序,显示名去路径 / 登录 shell 前缀', () => {
    expect(parseChildProcesses(PS_WITH_BG_JOB, 4242)).toEqual(['sleep']);
    expect(parseChildProcesses(' 12  7 /Applications/My App.app/x\n 9  7 -bash\n', 7)).toEqual(['bash', 'x']);
    expect(parseChildProcesses(PS_IDLE, 4242)).toEqual([]);
  });
  it('无子进程 → null;唯一子进程是提示符程序 / shell → null;否则(含多个)→ 第一个', () => {
    expect(countedChildProcess([])).toBeNull();
    for (const name of ['starship', 'oh-my-posh', 'bash', 'zsh']) expect(countedChildProcess([name])).toBeNull();
    expect(countedChildProcess(['sleep'])).toBe('sleep');
    expect(countedChildProcess(['zsh', 'zsh'])).toBe('zsh');
  });
  it('非法 pid → null 不查', async () => {
    const deps = ps(PS_WITH_BG_JOB);
    expect(await shellChildProcess(0, deps)).toBeNull();
    expect(deps.runPs).not.toHaveBeenCalled();
  });
});
