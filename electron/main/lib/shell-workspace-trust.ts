// 插件 shell(app.shell.exec / execStream)的工作区信任闸。BDD: src/__tests__/workspace-trust/
//
// 受限模式下宿主自己的 git:status 不跑(仓库 .git/config 里的 core.fsmonitor / diff.external / textconv 会被执行),但
// 'shell' 权限按插件记、不按工作区记:以前授过权的插件(如 Git 变更查看器的自动刷新)在不受信任的仓库里照样跑 git ——
// 同一个闸的兄弟入口。VSCode 在受限模式下整体禁用未声明支持的扩展;这里只拦「在不受信任的工作区里起进程」。
import fs from 'node:fs';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError } from '../../shared/error-message';
import { isSameOrInsidePath } from './path-inside';

export interface ShellTrustGateDeps {
  readonly getRoot: (windowId: number) => string | null;
  /** 未注册信任服务 → 按不受信任(同 git 闸)。 */
  readonly isTrusted: (windowId: number, root: string) => Promise<boolean>;
  readonly realpath?: (p: string) => Promise<string>;
}

/**
 * 发送方窗口的工作区未受信任,且 cwd 在工作区根之内(或没给 cwd)→ 拒绝(FS_DENIED)。没有工作区、cwd 在根之外
 *(插件自己的数据目录等)→ 放行。路径按 realpath 比(取不到用原样)。
 */
export function makeShellTrustGate(deps: ShellTrustGateDeps) {
  const real = async (p: string): Promise<string> => (deps.realpath ?? fs.promises.realpath)(p).catch(() => p);
  return async (windowId: number | null, cwd: string | undefined): Promise<void> => {
    if (windowId === null) return;
    const root = deps.getRoot(windowId);
    if (root === null) return;
    if (cwd !== undefined && !isSameOrInsidePath(await real(root), await real(cwd))) return;
    if (await deps.isTrusted(windowId, root)) return;
    throw codedError(ERROR_CODES.FS_DENIED, 'shell rejected: workspace folder is not trusted (restricted mode)');
  };
}
