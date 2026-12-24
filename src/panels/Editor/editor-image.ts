// 图片 tab 的「内容」与读取路由。BDD: src/__tests__/editor-image-preview/
// 图片按只读视图打开(对齐 VSCode imagePreview.previewEditor),不经 fs:read-file 文本读取(否则报 FS_NOT_UTF8)。
// tab.content 只存磁盘 stat 指纹:打开 / 会话恢复 / 外部同步 / 还原都走 readEditorFile,指纹变化 → reloadFromDisk
// 递增 reloadEpoch → 视图原地重新读图;图片 tab 不可编辑,永不变脏。另存为按字节复制文件(见 save-as)。
import type { FsApi } from '@/lib/fs/api';
import type { FsFileStat, FsReadFileResult } from '../../../electron/shared/fs-channels';
import { isImagePreviewPath, isSvgPath } from '../../../electron/shared/image-preview';
import { ERROR_CODES } from '../../../electron/shared/error-codes';

export { isImagePreviewPath, isSvgPath } from '../../../electron/shared/image-preview';

/**
 * tab 在某个组里显示图片预览:位图恒是;svg 默认是,该组里「以源文本重新打开」后(svgAsText,见 editor.store isSvgShownAsText)
 * 不是(内容一直是文本)。只管「显示什么」;内容是指纹还是文本仍按 isImagePreviewPath。BDD: src/__tests__/svg-preview/
 */
export function showsImagePreview(tab: ContentKindTab, svgAsText = false): boolean {
  return holdsImageFingerprint(tab) || (isSvgPath(tab.filePath) && !svgAsText && tab.contentKind === undefined);
}

interface ContentKindTab {
  readonly filePath: string;
  readonly contentKind?: 'image' | 'text';
}

/**
 * tab 的 content 是图片 stat 指纹(只读图片视图,不能当文本写盘 / 编辑 / 搜索):按路径判定;改名 / 另存为后内容类别与新路径
 * 不符时按 tab.contentKind(见 EditorTab.contentKind)。
 */
export function holdsImageFingerprint(tab: ContentKindTab): boolean {
  return tab.contentKind !== undefined ? tab.contentKind === 'image' : isImagePreviewPath(tab.filePath);
}

/** 文本内容的短指纹(FNV-1a 32 位 + 长度):svg 预览按已保存内容换 key 用,不必逐字比较整篇。 */
export function contentFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

/** 图片 tab 的内容 = 磁盘身份指纹(外部修改检测用,不是图片数据)。 */
export function imageFingerprint(st: FsFileStat): string {
  return `${st.mtimeMs}:${st.size}:${st.ino}`;
}

/**
 * 编辑器读盘入口:图片 → stat 指纹;其它 → 文本 readFile(按编码严格解码;opts.encoding = tab 选定的编码)。非图片原样返回 readFile 的 promise
 *(不多包一层 async:外部同步的在途合并与时序不变)。asImage 缺省按路径判定;已打开的 tab 传 holdsImageFingerprint(tab)
 *(改名后内容类别与路径不符的 tab 按它原来的类别读,见 EditorTab.contentKind)。
 */
export function readEditorFile(
  fs: Pick<FsApi, 'readFile' | 'stat'>,
  path: string,
  opts?: Parameters<FsApi['readFile']>[1],
  asImage: boolean = isImagePreviewPath(path),
): Promise<FsReadFileResult> {
  if (!asImage) return opts === undefined ? fs.readFile(path) : fs.readFile(path, opts);
  // 经符号链接:stat 带回的 realPath 同文本读盘交给 tab(外部同步按目标目录项匹配,目标被改 / 被删才认得出)
  return fs.stat(path).then((r): FsReadFileResult => {
    if (!r.ok) return r;
    // 目录 / FIFO 等起了位图扩展名(`assets.png/`):同文本读盘报「不是文件」(此前开出加载失败的图片 tab;链接跟随据此改在资源管理器中显示)
    if (r.data.isFile === false) return { ok: false, code: ERROR_CODES.FS_NOT_FILE, message: `not a file: ${path}` };
    const data = imageFingerprint(r.data);
    // pathOnDisk:同文本读盘 —— 按只差大小写的拼写打开时,编辑器据此切到已开的标签 / 以磁盘上的拼写建标签
    const onDisk = r.data.pathOnDisk === undefined ? null : { pathOnDisk: r.data.pathOnDisk };
    return r.data.realPath === undefined ? { ok: true, data, ...onDisk } : { ok: true, data, realPath: r.data.realPath, ...onDisk };
  });
}

/** 文件大小(同 VSCode BinarySize.formatSize:B / KB / MB / GB,两位小数)。 */
export function formatBinarySize(bytes: number): string {
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (bytes < KB) return `${bytes}B`;
  if (bytes < MB) return `${(bytes / KB).toFixed(2)}KB`;
  if (bytes < GB) return `${(bytes / MB).toFixed(2)}MB`;
  return `${(bytes / GB).toFixed(2)}GB`;
}

/**
 * 读图失败、停在错误页的图片视图(按路径)。文件随后恢复可读而指纹(mtime / size / ino)没变(chmod 修好权限、瞬时 IPC 失败)
 * 时没有任何 reload 信号 —— 再次打开该文件时经这里让错误页重试(VSCode 的图片预览在文件事件 / 重新打开时重新加载)。
 */
const failedImageRetries = new Map<string, Set<() => void>>();

export function registerFailedImageRetry(filePath: string, retry: () => void): () => void {
  let set = failedImageRetries.get(filePath);
  if (!set) failedImageRetries.set(filePath, (set = new Set()));
  set.add(retry);
  return () => {
    set.delete(retry);
    if (set.size === 0 && failedImageRetries.get(filePath) === set) failedImageRetries.delete(filePath);
  };
}

export function retryFailedImage(filePath: string): void {
  for (const retry of [...(failedImageRetries.get(filePath) ?? [])]) retry();
}
