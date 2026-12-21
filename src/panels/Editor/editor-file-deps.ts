// 编辑器文件操作(openFileByPath / saveFile)的默认依赖:绑定到 coApi.fs(惰性取用,模块求值时不访问 coApi)。
// useEditorFile(Explorer / EditorPanel / DockShell)、插件 SDK editor.openFile(co-app)与 Quick Open 共用 ——
// 此前三处各拼一份且形状不一(Quick Open 只给 readFile / writeFile,漏了 stat;将来若在该路径保存会失去 stat 快路径)。
import { coApi } from '@/lib/co-api';
import { useEditorStore } from '@/stores/editor.store';
import { revertFile, type EditorFileDeps } from './editor-file-actions';
import { holdsImageFingerprint, isImagePreviewPath, readEditorFile } from './editor-image';
import type { SaveAsDeps } from './save-as';
import { findEditorFileTabById } from './editor-tab-lookup';

/** 读 path 时按图片指纹读:已打开的 tab 按它的内容类别(改名后可能与路径不符,见 EditorTab.contentKind),否则按路径。 */
function readsAsImage(path: string): boolean {
  const tab = findEditorFileTabById(useEditorStore.getState().tabs, path);
  return tab ? holdsImageFingerprint(tab) : isImagePreviewPath(path);
}

export const editorFileDeps: EditorFileDeps = {
  fs: {
    // 图片按 stat 指纹建 / 刷新只读 tab(见 editor-image)
    readFile: (p, o) => readEditorFile(coApi.fs, p, o, readsAsImage(p)),
    writeFile: (p, c, o) => (o ? coApi.fs.writeFile(p, c, o) : coApi.fs.writeFile(p, c)),
    stat: (p) => coApi.fs.stat(p),
    listDir: (p, o) => coApi.fs.listDir(p, o),
  },
};

/** 另存为的默认依赖(主进程保存对话框 + 同一写盘通道;图片 tab 按字节复制,复制后按目标路径读盘)。 */
export const saveAsDeps: SaveAsDeps = {
  showSaveDialog: (defaultPath) => coApi.fs.showSaveDialog(defaultPath),
  writeFile: (p, c, o) => (o ? coApi.fs.writeFile(p, c, o) : coApi.fs.writeFile(p, c)),
  copyFile: (src, dest) => coApi.fs.copy(src, dest, { overwrite: true }),
  readFile: (p) => readEditorFile(coApi.fs, p),
  revert: (id) => revertFile(id, editorFileDeps),
  rename: (p, newName) => coApi.fs.rename(p, newName),
  stat: (p) => coApi.fs.stat(p),
  listDir: (p, o) => coApi.fs.listDir(p, o),
};
