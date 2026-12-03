// BDD: terminal-vscode-parity / 4 main 侧判定「终端里有正在运行的子程序」(以 shell 的直接子进程为准 —— 含后台作业,
// VSCode ChildProcessMonitor;前台进程名只作对话框文案,进程树取不到时回退前台进程名 vs shell 名)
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
  shellChildProcesses,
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

  it('前台是 shell 本身且 shell 无子进程 → null;前台是其它程序且进程树有子进程 → 返回前台进程名(对话框文案)', async () => {
    await open('idle', 'zsh');
    await open('busy', 'vim');
    expect(await terminalService.runningChildProcess('idle', ps(PS_IDLE))).toBeNull();
    expect(await terminalService.runningChildProcess('busy', ps(PS_WITH_BG_JOB))).toBe('vim');
  });
  it('前台是 shell 但 shell 有后台作业(`sleep 317 &`)→ 返回该子进程名', async () => {
    await open('bg', 'zsh');
    expect(await terminalService.runningChildProcess('bg', ps(PS_WITH_BG_JOB))).toBe('sleep');
  });
  it('进程树为准:zsh 里前台运行 bash(唯一子进程是 bash)→ null,前台名不绕过忽略列表(VSCode 只看进程树)', async () => {
    await open('nested', 'bash');
    expect(await terminalService.runningChildProcess('nested', ps(' 4242  4000 -zsh\n 4300  4242 /bin/bash'))).toBeNull();
    await open('linux', 'bash');
    const linux = { platform: 'linux' as const, runPs: vi.fn(async () => ' 4300  4242 /usr/bin/bash --login') };
    expect(await terminalService.runningChildProcess('linux', linux)).toBeNull();
  });
  it('Linux:子进程名取完整命令的首个参数(comm 只有 15 字符会截断)', async () => {
    await open('long', 'zsh');
    const linux = { platform: 'linux' as const, runPs: vi.fn(async () => ' 4300  4242 /usr/local/bin/very-long-program-name --watch') };
    expect(await terminalService.runningChildProcess('long', linux)).toBe('very-long-program-name');
  });
  it('进程树查询失败 / Windows → 回退前台判定(前台是 shell → null;否则前台名)', async () => {
    await open('bg', 'zsh');
    await open('busy', 'vim');
    const failing = { platform: 'darwin' as const, runPs: vi.fn(async () => Promise.reject(new Error('timeout'))) };
    expect(await terminalService.runningChildProcess('bg', failing)).toBeNull();
    expect(await terminalService.runningChildProcess('busy', failing)).toBe('vim');
    expect(await terminalService.runningChildProcess('bg', { platform: 'win32', runPs: vi.fn(async () => PS_WITH_BG_JOB) })).toBeNull();
    expect(await terminalService.runningChildProcess('busy', { platform: 'win32', runPs: vi.fn(async () => PS_IDLE) })).toBe('vim');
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
    await open('busy', 'vim', 1, 0); // pid 0:不查真实进程树(取不到 → 回退前台名)
    const handler = makeRunningProcessHandler();
    expect(await handler({ id: 'busy' }, makeWindow(1) as never)).toEqual({ process: 'vim' });
    await expect(handler({ id: 'busy' }, makeWindow(2) as never)).rejects.toThrow(/not found/);
  });
});

describe('shell 子进程判定(VSCode childProcessMonitor._processContainsChildren + ignoreProcessNames 默认值)', () => {
  it('只取直接子进程,按 pid 升序,显示名去路径 / 登录 shell 前缀(macOS comm = 完整可执行路径,含空格)', () => {
    expect(parseChildProcesses(PS_WITH_BG_JOB, 4242, 'darwin')).toEqual(['sleep']);
    expect(parseChildProcesses(' 12  7 /Applications/My App.app/Contents/MacOS/My App\n 9  7 -bash\n', 7, 'darwin')).toEqual([
      'bash',
      'My App',
    ]);
    expect(parseChildProcesses(PS_IDLE, 4242, 'darwin')).toEqual([]);
  });
  it('Linux(command 列):取首个参数的 basename(带引号时取引号内,同 VSCode),不截断', () => {
    const out = [
      ' 4300  4242 /usr/bin/python3 -m http.server',
      ' 4301  4242 /opt/tools/very-long-program-name --flag',
      ' 4302  4242 "/opt/My Tools/run" --x',
      ' 4303  4242 -bash',
      ' 4304  4300 /bin/sleep 9',
    ].join('\n');
    expect(parseChildProcesses(out, 4242, 'linux')).toEqual(['python3', 'very-long-program-name', 'run', 'bash']);
  });
  it('ps 列:macOS 用 comm(完整路径),其它用 command;取不到 → null(区别于「无子进程」[])', async () => {
    const mac = ps(PS_IDLE);
    expect(await shellChildProcesses(4242, mac)).toEqual([]);
    expect(mac.runPs).toHaveBeenCalledWith(['-A', '-o', 'pid=,ppid=,comm=']);
    const linux = { platform: 'linux' as const, runPs: vi.fn(async () => ' 5  4242 /bin/sleep 3') };
    expect(await shellChildProcesses(4242, linux)).toEqual(['sleep']);
    expect(linux.runPs).toHaveBeenCalledWith(['-A', '-o', 'pid=,ppid=,command=']);
    expect(await shellChildProcesses(4242, { platform: 'linux', runPs: vi.fn(async () => Promise.reject(new Error('x'))) })).toBeNull();
    expect(await shellChildProcesses(4242, { platform: 'win32', runPs: vi.fn(async () => '') })).toBeNull();
  });
  it('无子进程 → null;唯一子进程是提示符程序 / shell → null;否则(含多个)→ 第一个', () => {
    expect(countedChildProcess([])).toBeNull();
    for (const name of ['starship', 'oh-my-posh', 'bash', 'zsh']) expect(countedChildProcess([name])).toBeNull();
    expect(countedChildProcess(['sleep'])).toBe('sleep');
    expect(countedChildProcess(['zsh', 'zsh'])).toBe('zsh');
  });
  it('非法 pid → null 不查', async () => {
    const deps = ps(PS_WITH_BG_JOB);
    expect(await shellChildProcesses(0, deps)).toBeNull();
    expect(deps.runPs).not.toHaveBeenCalled();
  });
});
