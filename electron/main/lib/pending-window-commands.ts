// 「开窗后执行」的菜单命令:macOS 关光窗口后点 文件 → 新建文本文件 / 打开最近,没有窗口可执行 renderer 命令 → main 开新窗口并为
// 它排队该命令,窗口布局就绪后 renderer 经 window:take-pending-menu-command 取走执行(取一次即清;窗口关闭时丢弃)。
// VSCode menubar.ts 的 fallbackMenuHandlers:新建文本文件在无窗口时 openEmptyWindow;这里在新窗口里接着建无标题文件。
// BDD: src/__tests__/macos-native-integration/
import type { MenuCommandId } from '../../shared/window-channels';

const pending = new Map<number, MenuCommandId>();

/** 为窗口排队一条命令(同窗口再排 → 以后一条为准)。 */
export function queueWindowCommand(windowId: number, id: MenuCommandId): void {
  pending.set(windowId, id);
}

/** 取走窗口排队的命令(没有 → null)。 */
export function takeWindowCommand(windowId: number): MenuCommandId | null {
  const id = pending.get(windowId);
  if (id === undefined) return null;
  pending.delete(windowId);
  return id;
}

/** 窗口关闭:丢弃未取走的命令(BrowserWindow.id 不复用,不清会随开关窗累积)。 */
export function dropWindowCommand(windowId: number): void {
  pending.delete(windowId);
}
