// 窗口原生标题(Dock / 窗口菜单 / 任务切换器里显示)的拼接:「文件 ● · 工作区」,都没有 → Continuo。主窗(TitleBar)与
// popout 子窗(popout-window-titles)共用。

import { isUntitledPath } from '../../electron/shared/untitled';

export function formatWindowTitle(label: string | null, dirty: boolean, workspace: string | null): string {
  return [label && `${label}${dirty ? ' ●' : ''}`, workspace].filter(Boolean).join(' · ') || 'Continuo';
}

/**
 * macOS 标题栏代理图标(setRepresentedFilename)用的路径:活动编辑器的磁盘文件(绝对 posix 路径);无标题 / 非编辑器 / 没有 → ''
 *(清除)。VSCode window.ts updateRepresentedFilename:只取 file scheme。BDD: src/__tests__/macos-native-integration/
 */
export function representedFilenameOf(filePath: string | null | undefined): string {
  return filePath && filePath.startsWith('/') && !isUntitledPath(filePath) ? filePath : '';
}
