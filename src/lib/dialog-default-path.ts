// 打开 / 保存对话框的默认位置(VSCode abstractFileDialogService.defaultFilePath / defaultFolderPath,按窗口计算):
// - 文件(打开文件… / 无标题文件另存为):最近活动文件所在目录 → 工作区根 → null(main 用主目录,VSCode preferredHome)
// - 文件夹(打开文件夹… / 在新窗口打开文件夹…):工作区根的上级目录 → 最近活动文件所在目录 → null(主目录)
// 「最近活动文件」= 本窗口活动编辑器 tab 的文件(无标题 / 未保存搜索编辑器不算),否则编辑器历史(Quick Open「最近打开」,
// VSCode historyService.getLastActiveFile 同样含已关闭的编辑器)里最近的一项。
// BDD: src/__tests__/open-file-dialog/、src/__tests__/editor-save-as/
import { dirname, isAbsolutePath } from '@/lib/path-cross';
import { useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { recentFilesFor } from '@/plugins/quick-open/recent-files';
import { isUntitledPath } from '../../electron/shared/untitled';

const isFilePath = (p: string | undefined): p is string => p !== undefined && !isUntitledPath(p) && isAbsolutePath(p);

function lastActiveFile(root: string | null): string | null {
  const { tabs, activeTabId } = useEditorStore.getState();
  const active = activeTabId === null ? undefined : tabs.find((t) => t.id === activeTabId)?.filePath;
  if (isFilePath(active)) return active;
  const recent = recentFilesFor(root)[0];
  return isFilePath(recent) ? recent : null;
}

/** 打开文件 / 另存为的默认目录;null = 主目录。 */
export function defaultFilePath(): string | null {
  const root = useWorkspaceStore.getState().root;
  const file = lastActiveFile(root);
  return file !== null ? dirname(file) : root;
}

/** 打开文件夹的默认目录;null = 主目录。 */
export function defaultFolderPath(): string | null {
  const root = useWorkspaceStore.getState().root;
  const candidate = root ?? lastActiveFile(root);
  return candidate === null ? null : dirname(candidate);
}
