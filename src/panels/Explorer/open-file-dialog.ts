// 打开文件…(VSCode workbench.action.files.openFile → fileDialogService.pickFileAndOpen):弹可多选文件的原生打开对话框,
// 选定的文件在活动编辑器组依次常驻打开(第一个打开成功的获焦),打不开的照常提示 —— 与从 Finder 拖文件到编辑区同一条路径
//(openDroppedFiles),工作区外的文件同样可打开。路径只来自 main 弹出的对话框(fs:select-files 无参数)。
// 与「打开文件夹」共用原生选择器单飞锁:同一时刻只弹一个打开对话框。
// BDD: src/__tests__/open-file-dialog/

import { coApi } from '@/lib/co-api';
import { releaseSelectDirectoryLock, trySelectDirectoryLock } from '@/lib/select-directory-single-flight';
import { notifyFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';

export const OPEN_FILE_COMMAND_ID = 'workbench.action.files.openFile';

export async function openFileFromDialog(): Promise<void> {
  if (!trySelectDirectoryLock()) return;
  let paths: readonly string[] | null = null;
  try {
    const r = await coApi.fs.selectFiles();
    if (!r.ok) notifyFailure(r);
    else paths = r.data;
  } catch (err) {
    notifyThrownError(err);
  } finally {
    releaseSelectDirectoryLock();
  }
  if (paths !== null && paths.length > 0) await openDroppedFiles(paths, undefined);
}
