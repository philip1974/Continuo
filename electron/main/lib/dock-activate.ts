// macOS 点 Dock 图标(app 'activate'):没有可见窗口 → 开一个新的空白窗口,与 Dock 菜单 / 文件菜单「新建窗口」同一路径(分配新
// windowSeq,不重开固定编号 0 的旧窗口段)。VSCode app.ts:`if (!hasVisibleWindows) openEmptyWindow({ context: OpenContext.DOCK })`。
// 退出已确定(窗口正被隐藏 / 关闭)时不开窗。重启恢复上次窗口走启动路径(restoreStartupWindows),与此无关。
// BDD: src/__tests__/macos-native-integration/

export interface DockActivateDeps {
  /** 退出已确定(之后窗口会被逐个关闭,不能再开新窗口)。 */
  readonly isQuitting: () => boolean;
  readonly openNewWindow: () => void;
}

/** 返回是否开了新窗口。 */
export function handleDockActivate(hasVisibleWindows: boolean, deps: DockActivateDeps): boolean {
  if (hasVisibleWindows || deps.isQuitting()) return false;
  deps.openNewWindow();
  return true;
}
