// 终端 shell 是否有子进程(关闭终端 / 退出应用前确认用,VSCode terminal.integrated.confirmOnKill / confirmOnExit 的
// hasChildProcesses)。Ported from microsoft/vscode(MIT)src/vs/platform/terminal/node/childProcessMonitor.ts
// `_processContainsChildren`(只看 shell 的直接子进程:没有 → 否;恰好一个且名字在 ignoreProcessNames 里 → 否;否则是)
// 与 terminal.integrated.ignoreProcessNames 默认值(terminalPlatformConfiguration.ts);进程表取法同
// src/vs/base/node/ps.ts listProcesses 的 `ps` 分支。
// 与 VSCode 的差异:不做输入 / 输出触发的定期刷新,关闭 / 退出时现查一次;execFile(不经 shell)+ 超时,失败 / 超时 → null
//(调用方回退前台进程名判定);Windows 不查(VSCode 用 windows-process-tree,这里不引入)→ null;macOS 取 comm
//(完整可执行路径,含空格的 .app 路径也完整),Linux 同 VSCode 取 command 的首个参数;名字比较前去路径 / 登录「-」/ .exe。
// BDD: src/__tests__/terminal-vscode-parity/(第 4 条)

import { execFile } from 'node:child_process';
import { processDisplayName } from '../../shared/shell-process-name';

/** ps 超时:超时视为取不到(关闭 / 退出不因此久等)。 */
export const PS_TIMEOUT_MS = 2_000;
const PS = '/bin/ps';

/** VSCode terminal.integrated.ignoreProcessNames 默认值:shell 唯一的子进程是这些(提示符程序 / Git Bash 自身)时不算。 */
export const IGNORE_PROCESS_NAMES: readonly string[] = ['starship', 'oh-my-posh', 'bash', 'zsh'];

export interface ChildProcessDeps {
  readonly platform?: NodeJS.Platform;
  /** 运行 ps,resolve stdout;失败 / 超时 reject。 */
  readonly runPs?: (args: readonly string[]) => Promise<string>;
}

function defaultRunPs(args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(PS, [...args], { timeout: PS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(String(stdout)),
    );
  });
}

/**
 * ps 的进程名列:macOS 的 comm 是可执行文件完整路径(含空格也完整、不截断);Linux 的 comm 最长 15 字符会截断 →
 * 用 command(同 VSCode ps.ts 的 `command=`)取首个参数。
 */
function psNameColumn(platform: NodeJS.Platform): 'comm=' | 'command=' {
  return platform === 'darwin' ? 'comm=' : 'command=';
}

/** 完整命令行的首个参数(同 VSCode _processContainsChildren:以 `"` 开头取引号内,否则取到第一个空格)。 */
function firstArg(cmd: string): string {
  if (cmd.startsWith('"')) return cmd.substring(1, cmd.indexOf('"', 1));
  const space = cmd.indexOf(' ');
  return space === -1 ? cmd : cmd.substring(0, space);
}

/** `ps -A -o pid=,ppid=,<psNameColumn>` 输出里父进程为 pid 的直接子进程(显示名,按 pid 升序)。 */
export function parseChildProcesses(stdout: string, pid: number, platform: NodeJS.Platform): string[] {
  const fullCommand = psNameColumn(platform) === 'command=';
  const children: { pid: number; name: string }[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m && Number(m[2]) === pid) {
      children.push({ pid: Number(m[1]), name: processDisplayName(fullCommand ? firstArg(m[3]!) : m[3]!) });
    }
  }
  return children.sort((a, b) => a.pid - b.pid).map((c) => c.name);
}

/** 照 VSCode _processContainsChildren:计入的子进程名(取第一个);不计入 → null。 */
export function countedChildProcess(children: readonly string[]): string | null {
  if (children.length === 0) return null;
  if (children.length === 1 && IGNORE_PROCESS_NAMES.includes(children[0]!)) return null;
  return children[0]!;
}

/** shell 进程 pid 的直接子进程名(可为空数组);取不到(非法 pid、Windows、ps 失败 / 超时)→ null。 */
export async function shellChildProcesses(pid: number, deps: ChildProcessDeps = {}): Promise<string[] | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const platform = deps.platform ?? process.platform;
  if (platform === 'win32') return null;
  try {
    const stdout = await (deps.runPs ?? defaultRunPs)(['-A', '-o', `pid=,ppid=,${psNameColumn(platform)}`]);
    return parseChildProcesses(stdout, pid, platform);
  } catch {
    return null;
  }
}
