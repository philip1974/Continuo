// 按 window.open 名认 dockview popout 子窗(window.ipc 的视图动作 / 激活 / 切换窗口、workspace-trust 的原生对话框挂靠窗口共用)。
// BDD: src/__tests__/popout-picker/

import { BrowserWindow } from 'electron';
import { menuCommandTargetWindow } from './menu-command';

/**
 * owner(主窗)打开的、window.open 名为 name 的 dockview popout 子窗;没有 / 不归 owner → null。popout 子窗界面跑在主窗
 * renderer,其 IPC 的 sender 是主窗,子窗只能按名字认(dockview 每个 popout 组的名字唯一)。
 */
export function ownedPopoutWindow(owner: BrowserWindow, name: string): BrowserWindow | null {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === owner || win.isDestroyed() || win.webContents.isDestroyed()) continue;
    if (win.webContents.mainFrame.name === name && menuCommandTargetWindow(win) === owner) return win;
  }
  return null;
}
