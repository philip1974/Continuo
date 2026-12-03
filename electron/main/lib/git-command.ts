// 宿主拉起 git 前的命令解析(资源管理器 git 状态、插件 SDK 的 git cat-file / rev-parse、插件 git URL 安装共用)。
//
// macOS 未装命令行开发者工具时 `/usr/bin/git` 是 xcode-select 的占位程序:每次执行都弹「安装命令行开发者工具」系统框。
// 照 VSCode git 扩展 findGitDarwin:PATH 中先找到的 git 是 `/usr/bin/git` 时先跑 `xcode-select -p`,未装 → git 不可用
//(本函数 reject ENOENT,调用方走既有「git 不可用」路径),不再执行 `/usr/bin/git`。探测结果进程内缓存,只跑一次
//(VSCode 只在扩展激活时找一次 git)。同 VSCode 只把退出码 2 判为未装;其它探测失败不下结论、照常用 git。
// 其它平台:Windows 照旧只在 PATH 绝对目录解析(resolveSpawnCommand),其余原样。
// Ported from microsoft/vscode extensions/git/src/git.ts (findGitDarwin), MIT License.

import { accessSync, constants } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { absolutePathDirs, isSpawnCandidate, resolveSpawnCommand } from './child-spawn-hardening';

/** `xcode-select -p` 探测超时。 */
export const XCODE_SELECT_TIMEOUT_MS = 5_000;

export interface GitCommandDeps {
  /** 缺省 = 调用时的 process.platform。 */
  readonly platform?: NodeJS.Platform;
  /** 等同 `which`:是否存在且可执行的非目录文件。 */
  readonly isExecutable: (p: string) => boolean;
  /** 跑 `xcode-select -p`,返回命令行开发者工具是否已安装(未下结论 → true);抛错同 true。 */
  readonly probeDeveloperTools: () => Promise<boolean>;
}

function isExecutable(p: string): boolean {
  if (!isSpawnCandidate(p)) return false;
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 同 VSCode:只有退出码 2 判为未安装;其它失败(拉起失败、超时)不下结论,照常使用 git。 */
function probeDeveloperTools(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('/usr/bin/xcode-select', ['-p'], { timeout: XCODE_SELECT_TIMEOUT_MS, killSignal: 'SIGKILL' }, (err) =>
      resolve((err as { code?: unknown } | null)?.code !== 2),
    );
  });
}

/** PATH(子进程 env 的)中第一个可执行的 git;没有 → null。 */
function whichGit(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, deps: GitCommandDeps): string | null {
  for (const dir of absolutePathDirs(env.PATH ?? '', platform)) {
    const candidate = path.posix.join(dir, 'git');
    if (deps.isExecutable(candidate)) return candidate;
  }
  return null;
}

/** 建一个带进程内缓存的解析器(测试注入桩;生产用下方单例)。 */
export function createGitCommandResolver(
  deps: GitCommandDeps = { isExecutable, probeDeveloperTools },
): (env: NodeJS.ProcessEnv) => Promise<string> {
  let developerTools: Promise<boolean> | undefined;
  return async (env) => {
    // 平台在调用时读(同 resolveSpawnCommand 的默认参数)
    const platform = deps.platform ?? process.platform;
    if (platform !== 'darwin') return resolveSpawnCommand('git', env, { platform, isFile: isSpawnCandidate });
    if (whichGit(env, platform, deps) === '/usr/bin/git') {
      developerTools ??= deps.probeDeveloperTools().catch(() => true);
      if (!(await developerTools)) {
        const err = new Error('git unavailable: command line developer tools are not installed (xcode-select -p failed)');
        (err as NodeJS.ErrnoException).code = 'ENOENT';
        throw err;
      }
    }
    return 'git';
  };
}

/** 解析要拉起的 git 命令;git 不可用 → reject(code ENOENT)。 */
export const resolveGitCommand = createGitCommandResolver();
