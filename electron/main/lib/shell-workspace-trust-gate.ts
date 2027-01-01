// 插件 shell 的工作区信任闸的 Electron 接线(exec 与流式共用);判定见 shell-workspace-trust.ts。
import { BrowserWindow, type WebContents } from 'electron';
import { getWorkspaceTrust } from '../ipc/workspace-trust.ipc';
import { getWorkspaceRoot } from '../services/window-workspace-roots.service';
import { makeShellTrustGate } from './shell-workspace-trust';

const gate = makeShellTrustGate({
  getRoot: getWorkspaceRoot,
  isTrusted: async (windowId, root) => (await getWorkspaceTrust()?.isWindowTrusted(windowId, root)) ?? false,
});

/** 发送方窗口的工作区未受信任且 cwd 在其内(或没给)→ 抛 FS_DENIED。 */
export function assertShellAllowedByWorkspaceTrust(sender: WebContents, cwd: string | undefined): Promise<void> {
  return gate(BrowserWindow.fromWebContents(sender)?.id ?? null, cwd);
}
