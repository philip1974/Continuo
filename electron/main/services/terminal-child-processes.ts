// 终端 shell 是否有子进程(关闭终端 / 退出应用前确认用,VSCode terminal.integrated.confirmOnKill / confirmOnExit 的
// hasChildProcesses)。Ported from microsoft/vscode(MIT)src/vs/platform/terminal/node/childProcessMonitor.ts
// `_processContainsChildren`(只看 shell 的直接子进程:没有 → 否;恰好一个且名字在 ignoreProcessNames 里 → 否;否则是)
// 与 terminal.integrated.ignoreProcessNames 默认值(terminalPlatformConfiguration.ts);进程表取法同
// src/vs/base/node/ps.ts listProcesses 的 `ps` 分支。
// 与 VSCode 的差异:不做输入 / 输出触发的定期刷新,关闭 / 退出时现查一次;execFile(不经 shell)+ 超时,失败 / 超时 → null
//(调用方回退前台进程名判定);Windows 不查(VSCode 用 windows-process-tree,这里不引入)→ null。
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

/** `ps -A -o pid=,ppid=,comm=` 输出里父进程为 pid 的直接子进程(显示名,按 pid 升序)。 */
export function parseChildProcesses(stdout: string, pid: number): string[] {
  const children: { pid: number; name: string }[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m && Number(m[2]) === pid) children.push({ pid: Number(m[1]), name: processDisplayName(m[3]!) });
  }
  return children.sort((a, b) => a.pid - b.pid).map((c) => c.name);
}

/** 照 VSCode _processContainsChildren:计入的子进程名(取第一个);不计入 → null。 */
export function countedChildProcess(children: readonly string[]): string | null {
  if (children.length === 0) return null;
  if (children.length === 1 && IGNORE_PROCESS_NAMES.includes(children[0]!)) return null;
  return children[0]!;
}

/** shell 进程 pid 有计入的子进程 → 其名;没有 / 取不到(Windows、ps 失败 / 超时)→ null。 */
export async function shellChildProcess(pid: number, deps: ChildProcessDeps = {}): Promise<string | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  if ((deps.platform ?? process.platform) === 'win32') return null;
  try {
    const stdout = await (deps.runPs ?? defaultRunPs)(['-A', '-o', 'pid=,ppid=,comm=']);
    return countedChildProcess(parseChildProcesses(stdout, pid));
  } catch {
    return null;
  }
}
