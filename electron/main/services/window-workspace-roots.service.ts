// 维护 windowId → workspaceRoot 映射,供 main 端在 MCP agent
// terminal_create_session 无 cwd 入参时回退用。renderer 在 workspace.root 变化时
// 通过 window:notify-root IPC 推送。窗口关闭后自动清理。

import { isSameOrInsidePath } from '../lib/path-inside';

const map = new Map<number, string>();

/** path 是否等于任一窗口当前 workspace root(平台感知,双向包含 = 相等)。fs watcher LRU 据此钉住 root。 */
export function isAnyWorkspaceRoot(
  path: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  for (const root of map.values()) {
    if (isSameOrInsidePath(root, path, platform) && isSameOrInsidePath(path, root, platform)) return true;
  }
  return false;
}

let onRootSet: ((root: string) => void) | undefined;

/** 窗口设定(非空)工作区根后调用(生产 = fs.ipc 记下根的 dev / ino 作基线,见 createRootPresenceTracker)。 */
export function setWorkspaceRootListener(listener: ((root: string) => void) | undefined): void {
  onRootSet = listener;
}

let onRootChanged: ((windowId: number) => void) | undefined;

/** 窗口工作区根变化(换文件夹 / 关闭文件夹;值相同不算)后调用(生产 = DebugService 换成该根的用户断点)。关窗不调用。 */
export function setWorkspaceRootChangeListener(listener: ((windowId: number) => void) | undefined): void {
  onRootChanged = listener;
}

export function setWorkspaceRoot(windowId: number, root: string | null): void {
  const changed = (map.get(windowId) ?? null) !== root;
  if (root === null) map.delete(windowId);
  else {
    map.set(windowId, root);
    onRootSet?.(root);
  }
  if (changed) onRootChanged?.(windowId);
}

export function getWorkspaceRoot(windowId: number): string | null {
  return map.get(windowId) ?? null;
}

/** 全部 windowId → root(只读迭代;「文件夹已在哪个窗口打开」判定用,见 workspace-window-lookup.service)。 */
export function workspaceRootEntries(): Iterable<readonly [number, string]> {
  return map.entries();
}

export function clearWindow(windowId: number): void {
  map.delete(windowId);
}

export function _reset(): void {
  map.clear();
}
