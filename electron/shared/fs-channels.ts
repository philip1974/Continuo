// 全部 fs.* IPC 通道字符串集中地。main / preload 两侧 import 同一份,
// 防字符串散漂改名错位。(layout 通道在 persistence-channels.ts。)

import type { z } from 'zod';
import type { ListDirOptionsSchema } from './fs-list-dir-schema';

import { FS_PATH_MAX } from './fs-limits';
import { IPC_ERR, type IpcFail, type IpcOk, type IpcResult } from './ipc-result';
import { isTextEncodingId, type TextEncodingId } from './text-encoding';

export const FS_CHANNELS = {
  LIST_DIR: 'fs:list-dir',
  /** 递归扫描(Quick Open):同 list-dir 选项,另报读不了而跳过的子目录数(data = FsScanFilesData). */
  SCAN_FILES: 'fs:scan-files',
  READ_FILE: 'fs:read-file',
  /** 只读图片预览 / Markdown 图片:读为 data URL(格式白名单 + 50 MiB 上限;workspaceOnly 时限发送窗口工作区内). */
  READ_IMAGE: 'fs:read-image',
  /** 廉价 stat(跟随 symlink):{ mtimeMs, size, ino }。编辑器外部同步用它识别自己保存的回声. */
  STAT: 'fs:stat',
  WRITE_FILE: 'fs:write-file',
  WRITE_BINARY: 'fs:write-binary',
  /**
   * 资源管理器删除前为撤销读回该项(不跟随符号链接):文件 ≤ MAX_UNDO_FILE_BYTES → 内容;文件夹 → 只记是文件夹(VSCode 撤销删除
   * 只重建空文件夹);更大的文件 / 符号链接等 → 无法撤销。data = FsUndoBackup.
   */
  READ_FOR_UNDO: 'fs:read-for-undo',
  RENAME: 'fs:rename',
  CREATE_FILE: 'fs:create-file',
  CREATE_DIR: 'fs:create-dir',
  TRASH: 'fs:trash',
  /** 永久删除(不可撤销;移到废纸篓失败后经用户确认). 不跟随符号链接. */
  DELETE_PERMANENTLY: 'fs:delete-permanently',
  /** 在系统文件管理器(Finder/资源管理器)中显示并选中. */
  REVEAL: 'fs:reveal',
  /** 移动(rename 跨目录;跨盘 fallback cp+rm). */
  MOVE: 'fs:move',
  /** 递归复制(fs.cp recursive). */
  COPY: 'fs:copy',
  SELECT_DIRECTORY: 'fs:select-directory',
  /**
   * 「打开文件…」的原生打开对话框(可多选文件;VSCode workbench.action.files.openFile):返回选定的绝对路径(取消 → null)。
   * 无参数:路径只来自 main 弹出的对话框,renderer 不能经此通道指定任何路径。
   */
  SELECT_FILES: 'fs:select-files',
  /** 另存为的原生保存对话框:返回选定路径(取消 → null),不写盘. */
  SHOW_SAVE_DIALOG: 'fs:show-save-dialog',
  /**
   * Markdown 文档里粘贴 / 拖入的图片落盘:写进文档所在目录(须在发送窗口的工作区内),文件名由 main 生成、重名加序号不覆盖;
   * data = 新文件路径。见 main/ipc/fs/save-document-image.ts.
   */
  SAVE_DOCUMENT_IMAGE: 'fs:save-document-image',
  WATCH: 'fs:watch',
  UNWATCH: 'fs:unwatch',
  /**
   * 工作区外(或无文件夹时)可见的文件 tab:main 对其父目录装**非递归** watcher(VSCode editorService 对可见的工作区外资源
   * 单独 fileService.watch)。只接受本窗口经 fs:read-file 读过的文件;变化照常经 DIR_CHANGED 广播。见 fs.ipc。
   */
  WATCH_FILE: 'fs:watch-file',
  UNWATCH_FILE: 'fs:unwatch-file',
  /** main → renderer event(非 invoke),webContents.send(path) 通知目录变更 */
  DIR_CHANGED: 'fs:dir-changed',
  /** main → renderer event:watcher 异步失效被驱逐,payload 同 DIR_CHANGED({ path }),只推给持有者窗口 */
  WATCH_LOST: 'fs:watch-lost',
  /**
   * main → renderer event:某窗口的工作区根**自身**被改名 / 删除,或之后重新出现(payload 同 DIR_CHANGED 的
   * { path },不带文件名)。广播给所有窗口;订阅者复查该路径下全部打开的 tab(见 useExternalFileSync)。
   */
  ROOT_PRESENCE_CHANGED: 'fs:root-presence-changed',
} as const;

// 边界(E173,E168-E172 同族 IPC ingress 纵深防御):fs:dir-changed push payload 形态守卫。preload
// onDirChanged 此前直接 cb(payload.path),畸形 payload(null/非对象/path 非字符串/超长)→ listener
// 抛(null.path)或把非法 key 送进 Explorer watcher / external-file-sync。单一来源,preload 复用 + 单测。
export interface FsDirChangedPayload {
  readonly path: string;
  /**
   * 可选:本次该目录内变更项的名字(fs.watch 回调 filename 的末段,含 rename 的旧名/新名)。
   * 缺省 = 未知是哪些文件(平台不给 filename / Windows 缓冲溢出 / 超 DIR_CHANGED_FILES_MAX),
   * 订阅者须按「整个目录都可能变了」处理。仅 DIR_CHANGED 携带,WATCH_LOST 不带。
   */
  readonly files?: readonly string[];
  /**
   * 可选:true = 该目录本 tick 所有 watch 回调的 eventType 都是 'change'(仅内容 / 元数据变化,无新建 /
   * 删除 / 改名 → 目录列表不变)。缺省 = false(含 rename 或信息缺失,按列表可能变化处理)。
   * eventType 可靠性:inotify(IN_MODIFY/IN_ATTRIB)、ReadDirectoryChangesW(FILE_ACTION_MODIFIED)、
   * macOS FSEvents(libuv 仅在无 Created/Removed/Renamed 标志时报 change;标志在流内对同一路径会累积,
   * 只会把 change 误报成 rename,不会反过来)均只对非结构变化报 'change'。
   */
  readonly changeOnly?: boolean;
}

/** DIR_CHANGED 单条 payload 携带文件名的数量上限;超限则不带集合,退化为目录级. */
export const DIR_CHANGED_FILES_MAX = 64;

/** fs:dir-changed payload 的 runtime 形态 + 长度守卫(空字符串是合法根/相对路径,故只限上限不限非空). */
export function isFsDirChangedPayload(v: unknown): v is FsDirChangedPayload {
  if (v === null || typeof v !== 'object') return false;
  const p = (v as { path?: unknown }).path;
  return typeof p === 'string' && p.length <= FS_PATH_MAX;
}

/**
 * 取 payload 的可选 files:合规(数组、数量 ≤ maxCount、每项为长度 ≤ FS_PATH_MAX 的字符串)→ 原数组;
 * 缺省 / 畸形 / 超限 → undefined(退化为目录级,不丢整条事件,目录刷新照常)。
 */
export function readFsDirChangedFiles(
  v: FsDirChangedPayload,
  maxCount: number,
): readonly string[] | undefined {
  const files: unknown = v.files;
  if (!Array.isArray(files) || files.length > maxCount) return undefined;
  for (const f of files) {
    if (typeof f !== 'string' || f.length > FS_PATH_MAX) return undefined;
  }
  return files as readonly string[];
}

/** 取 payload 的可选 changeOnly:仅严格 true 才算(畸形 / 缺省 → false,按目录列表可能变化处理). */
export function readFsDirChangedChangeOnly(v: FsDirChangedPayload): boolean {
  return (v as { changeOnly?: unknown }).changeOnly === true;
}

/**
 * fs:read-file 主进程 handler 的 data。realPath:仅当 leaf 为符号链接时为其真实目标(与保存写穿
 * resolveSymlinkTarget 同一套解析);普通文件 / 断链 / 无法确认 → 缺省。编辑器外部同步据此按目标
 * 目录 / 文件名匹配(FSEvents/inotify 上报的是被实际修改的目录项名,即链接目标名)。
 */
export interface FsReadFileData {
  readonly content: string;
  readonly realPath?: string;
  /** 打开拼写与磁盘上的拼写只差大小写 / Unicode 规范化形式时 = 磁盘上的拼写(macOS;不解开符号链接)。 */
  readonly pathOnDisk?: string;
  /** 解码所用编码(见 shared/text-encoding;content 不含 BOM)。缺省 = utf8(无 BOM 的 UTF-8)。 */
  readonly encoding?: TextEncodingId;
}

/**
 * fs:read-for-undo 的 data:file = 内容;dir = 文件夹;tooLarge = 超过 MAX_UNDO_FILE_BYTES;symlink = 符号链接(不跟随);
 * unsupported = 其它类型(FIFO / socket / 设备).
 */
export type FsUndoBackup =
  | { readonly kind: 'file'; readonly content: Uint8Array }
  | { readonly kind: 'dir' | 'tooLarge' | 'symlink' | 'unsupported' };

/**
 * fs:read-image 的 data:dataUrl = `data:<mime>;base64,…`;size = 文件字节数;realPath = 受限读取(workspaceOnly)时 realpath 结果与
 * 请求路径不同(经符号链接)时的真实路径(Markdown 图片按它另匹配外部变更).
 */
export interface FsReadImageData {
  readonly dataUrl: string;
  readonly size: number;
  readonly realPath?: string;
}

/** 渲染端 readFile 结果:data 仍为文件内容 string(既有调用方不变),成功时可选附 realPath. */
export type FsReadFileResult =
  | (IpcOk<string> & { readonly realPath?: string; readonly encoding?: TextEncodingId; readonly pathOnDisk?: string })
  | IpcFail;

/**
 * preload 把 handler 结果映射为 FsReadFileResult;realPath 非字符串 / 空 / 超 maxPathLen → 丢弃
 *(内容照常返回,外部同步退化为只按打开路径匹配)。
 */
export function toFsReadFileResult(
  r: IpcResult<FsReadFileData>,
  maxPathLen: number,
): FsReadFileResult {
  if (!r.ok) return r;
  const realPath: unknown = r.data.realPath;
  const encoding: unknown = r.data.encoding;
  // encoding 畸形 / 未知 → 当作失败(按 UTF-8 理解别的编码的文本,保存即改写原文件的字节)
  if (encoding !== undefined && !isTextEncodingId(encoding)) {
    return { ok: false, code: IPC_ERR.HANDLER_ERROR, message: 'malformed fs:read-file result (unknown encoding)' };
  }
  const enc = encoding === undefined || encoding === 'utf8' ? null : { encoding };
  const spelled: unknown = r.data.pathOnDisk;
  const onDisk = typeof spelled === 'string' && spelled.length > 0 && spelled.length <= maxPathLen ? { pathOnDisk: spelled } : null;
  return typeof realPath === 'string' && realPath.length > 0 && realPath.length <= maxPathLen
    ? { ok: true, data: r.data.content, realPath, ...enc, ...onDisk }
    : { ok: true, data: r.data.content, ...enc, ...onDisk };
}

/**
 * 文件内容身份的廉价近似:mtimeMs + size + ino(跟随 symlink,即链接目标)。ino 区分粗粒度 mtime 文件系统上
 * 同大小的外部替换(原子写 / 另存为换了 inode,mtime 秒级可能相同)。fs:write-file 成功时返回写入后
 * 的值(无法确认则缺省),fs:stat 返回当前值;编辑器外部同步比对二者识别「自己保存的回声」,保存前冲突检测
 * 也比对它(仅高精度 mtime),相同才跳过整文件 readFile,不同 / 未知照旧读。粗粒度 mtime 上原地写入同大小内容
 * 区分不了。
 */
export interface FsFileStat {
  readonly mtimeMs: number;
  readonly size: number;
  /** inode 号(Windows 上可能超出安全整数,仅作相等比较). */
  readonly ino: number;
  /** 设备号(fs:stat 才带;与 ino 一起判「同一文件」,如只差大小写的两条路径). */
  readonly dev?: number;
  /** fs:stat 才带:leaf 为符号链接时的真实目标(同 FsReadFileData.realPath;位图 tab 读盘只 stat,外部同步据此匹配). */
  readonly realPath?: string;
  /** fs:stat 才带:打开拼写与磁盘上的只差大小写 / 规范化形式时磁盘上的拼写(同 FsReadFileData.pathOnDisk;位图 tab 读盘只 stat)。 */
  readonly pathOnDisk?: string;
  /** fs:stat 才带:是普通文件(跟随符号链接);目录 / FIFO / 设备等为 false。位图 tab 读盘只 stat,据此报「不是文件」。 */
  readonly isFile?: boolean;
  /** fs:stat 才带:是目录(跟随符号链接)。 */
  readonly isDirectory?: boolean;
}

/**
 * fs:create-file / fs:create-dir 的结果:path = 新建的文件 / 目录;created = 本次新建的最上层项(名字带中间目录
 * `a/b/c.ts` 且其中有本次新建的目录时为最上层新建目录,否则 = path)。资源管理器据此刷新它所在的目录;撤销新建只删 path
 *(VSCode CreateOperation 撤销只删新建的那一项,中间目录不动)。
 */
export interface FsCreated {
  readonly path: string;
  readonly created: string;
}

/** 形态守卫:有限非负 mtimeMs + 非负安全整数 size + 有限非负 ino(+ 可选有限非负 dev)→ 规范化副本(丢弃多余字段);否则 undefined. */
export function toFsFileStat(v: unknown): FsFileStat | undefined {
  if (v === null || typeof v !== 'object') return undefined;
  const { mtimeMs, size, ino, dev } = v as { mtimeMs?: unknown; size?: unknown; ino?: unknown; dev?: unknown };
  if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs) || mtimeMs < 0) return undefined;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return undefined;
  if (typeof ino !== 'number' || !Number.isFinite(ino) || ino < 0) return undefined;
  return typeof dev === 'number' && Number.isFinite(dev) && dev >= 0 ? { mtimeMs, size, ino, dev } : { mtimeMs, size, ino };
}

/** preload 映射 fs:write-file 结果:成功时 data = 合规 FsFileStat,畸形 / 缺省 → undefined(写盘结果不受影响). */
export function toFsWriteFileResult(r: IpcResult<unknown>): IpcResult<FsFileStat | undefined> {
  return r.ok ? { ok: true, data: toFsFileStat(r.data) } : r;
}

/** preload 映射 fs:stat 结果:成功但 data 畸形 → 失败(调用方按「stat 失败」处理,照旧整文件读);合规的 realPath 保留. */
export function toFsStatResult(r: IpcResult<unknown>): IpcResult<FsFileStat> {
  if (!r.ok) return r;
  const st = toFsFileStat(r.data);
  if (!st) return { ok: false, code: IPC_ERR.HANDLER_ERROR, message: 'malformed fs:stat result' };
  // realPath 畸形 / 空 / 超长 → 丢弃(stat 照常,外部同步退化为只按打开路径匹配)
  const { realPath, isFile, isDirectory, pathOnDisk } = r.data as {
    realPath?: unknown;
    isFile?: unknown;
    isDirectory?: unknown;
    pathOnDisk?: unknown;
  };
  const withType = {
    ...st,
    ...(typeof isFile === 'boolean' ? { isFile } : null),
    ...(typeof isDirectory === 'boolean' ? { isDirectory } : null),
    ...(typeof pathOnDisk === 'string' && pathOnDisk.length > 0 && pathOnDisk.length <= FS_PATH_MAX ? { pathOnDisk } : null),
  };
  return typeof realPath === 'string' && realPath.length > 0 && realPath.length <= FS_PATH_MAX
    ? { ok: true, data: { ...withType, realPath } }
    : { ok: true, data: withType };
}

/** fs:list-dir 选项:由 main 的 zod schema 推出(单一来源,见 fs-list-dir-schema.ts)。 */
export type FsListDirOptions = z.infer<typeof ListDirOptionsSchema>;
