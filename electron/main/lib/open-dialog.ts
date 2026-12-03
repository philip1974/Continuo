// 应用内打开对话框(打开文件… / 打开文件夹… / 在新窗口打开文件夹…)的唯一出口:默认位置经 resolveOpenDialogDefaultPath
// (存在的绝对路径,否则主目录;见 open-dialog-default-path.ts)。
// parent:对话框模态于该窗口(macOS 为挂在窗口上的 sheet,不会落到别的屏 / 别的窗口后面);同 VSCode dialogMainService
// `showOpenDialog(options, window || BrowserWindow.getFocusedWindow())`。没有窗口 → 独立对话框。
import { app, dialog, type BrowserWindow, type OpenDialogOptions, type OpenDialogReturnValue } from 'electron';
import { resolveOpenDialogDefaultPath } from './open-dialog-default-path';

export async function showOpenDialogAt(
  opts: OpenDialogOptions,
  parent: BrowserWindow | null | undefined,
): Promise<OpenDialogReturnValue> {
  const o = { ...opts, defaultPath: await resolveOpenDialogDefaultPath(opts.defaultPath, app.getPath('home')) };
  return parent && !parent.isDestroyed() ? dialog.showOpenDialog(parent, o) : dialog.showOpenDialog(o);
}
