import { access, chmod, lstat, mkdir, open, readFile, readlink, realpath, rename, rm, stat, statfs } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants, type Stats, type StatsFs } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { fsError, mapNodeErrnoCode } from './path-utils';
import { isSameOrInsidePath } from '../../lib/path-inside';
import { ERROR_CODES } from '../../../shared/error-codes';
import { MAX_WRITE_BYTES } from '../../../shared/fs-limits';
import { runSerialPerKey } from '../../../shared/run-serial-per-key';
import type { FsFileStat } from '../../../shared/fs-channels';

/**
 * 编辑器保存 / 原子写文件(ADR-009,借鉴 Lokus atomic_write_file;覆盖已有文件改为原地写,同 VSCode)。
 *
 * atomicWriteFile(编辑器保存)按目标分两种写法:
 *   - **已有普通文件 → 原地写**(VSCode diskFileSystemProvider.doWriteFile 默认:open 已有文件写内容,只有
 *     显式要求 atomic 的写才走 tmp + rename,且 VSCode 对符号链接也不做 atomic)。tmp + rename 替换的是**目录项**:
 *     只读目录(555)里的可写文件存不了(rename 要目录写权限)、扩展属性 / Finder 标签 / ACL / 创建时间丢失、
 *     硬链接被拆开(inode 变)、属主变成保存者。原地写保持同一 inode,上述元数据全部不动。见 writeInPlace。
 *   - **新建 / 非普通文件 → tmp + rename**(下述流程,与 atomicReplaceFileNoFollow 共用)。新建本来就要目录写权限,
 *     也没有要保留的元数据;rename 保证不会留下半截新文件。
 *
 * tmp + rename 流程:
 *   1. 写同目录的固定 tmp(`.<base>.continuo.tmp`,`open('wx')`;残留的旧 tmp 先删再建)+ fsync(fd)
 *   2. rename tmp → path     ← POSIX/Windows(MOVEFILE_REPLACE_EXISTING)原子替换
 *
 * 失败回滚:
 *   - 步骤 1 失败:删 .tmp,原文件不动
 *   - 步骤 2 失败:rename 失败不会改动目标,原文件保持完好;删 .tmp 后抛错
 *
 * 设计说明(审计 P2):旧实现在 rename 之前先把原文件 rename 成 `${path}.backup`,
 * 在「原文件已挪走」与「tmp 尚未就位」之间留了一个**进程崩溃 → path 不存在**的数据
 * 丢失窗口(且无任何启动期 .backup 恢复逻辑)。`rename(tmp → path)` 本身就是原子替换:
 * 原文件直到 rename 成功的那一刻始终完好,rename 失败也不动原文件 → 预备份多余且有害,
 * 故移除。原地写同样不 rename 原文件(没有「path 不存在」的窗口)。
 *
 * 并发(P1-AL,第十四轮 + 第十八轮自审修订):固定 tmp 名在同一路径的并发写
 * (autosave 连发 / 手动 Cmd+S 与 autosave 重叠 / 多窗或插件同写一文件)下会互相
 * 截断成半截文件,或后到的 rename 撞 ENOENT 丢写报错。**第十四轮**曾改唯一 tmp 名修并发,
 * 但**第十八轮自审**发现唯一名的反向代价:crash 在 fsync→rename 窗口残留的 `.tmp` 带随机
 * 后缀、永不被后续写复用、无清扫 → 单调累积孤儿文件。改为 **per-path 串行化 + 固定 tmp 名**:
 * 既消除并发损坏(同路径写排队、各自完整 rename = 干净 last-writer-wins),又让 crash 残留的
 * 单个 tmp 在下次同路径写时被删除重建、自愈,不累积。原地写同样在 per-path 锁内执行。
 *
 * 父目录不存在:默认报 FS_NOT_FOUND;编辑器保存传 createParentsWithin 时照 VSCode fileService.writeFile(目标不存在 → mkdirp(dirname))
 * 逐级重建,只建在给定目录之下(见 mkdirpWithin)。
 *
 * content 为 string → utf-8 写;为 Uint8Array → 二进制写(Step 5d Dropzone 路径)
 *
 * 返回值(性能:编辑器保存回声识别,见 FsFileStat):写入内容对应的 { mtimeMs, size, ino };无法确认则 undefined。
 */

// per-path 写串行化链。同一 filePath 的写排队执行,避免共享固定 tmp 名被并发截断。
const writeChains = new Map<string, Promise<unknown>>();

function withPathLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  // 排空回收(链尾仍是自己则删条目)由共享 runSerialPerKey 负责。
  return runSerialPerKey(writeChains, filePath, fn);
}

/**
 * 若 filePath 的 leaf 是 symlink,解析到真实目标后再写。读取(fs.readFile)跟随
 * symlink 到 target,保存也必须写穿到 target —— 否则 `rename(tmp, filePath)` 会用普通
 * 文件**替换链接本身**:链接断成普通文件、target 未更新,用户编辑落在断链副本里
 * (读/写语义不对称,数据安全复查 P1)。与 plugin-fs 的 rm/lstat/rename「实体
 * 操作不跟随 symlink」相反:内容读/写应对称跟随到目标。
 * 非 symlink / 不存在(新建)→ 用原路径正常创建或替换。
 * 断链(目标不存在,realpath ENOENT)→ 沿链接(readlink;相对目标按链接所在目录解析,链式逐跳)找到最终不存在的目标路径,
 * 在那里新建,链接本身不动(VSCode diskFileSystemProvider.doWriteFile 以 'w' 打开路径,跟随链接在目标处新建;此前替换链接本身,
 * 链接变成普通文件、目标未重建)。目标所在目录不存在 → FS_NOT_FOUND(不建目录,同 VSCode);循环链接 → 抛错。
 * 相对目标里的 `..` 按**真实**目录解析(同内核):拼在 realpath(链接所在目录) 后原样交给 lstat / realpath,不用 resolve / join
 * 字面折叠 —— 链接所在目录经符号链接到达时,字面折叠会落到无关位置并覆盖那里的文件(第一百二十一轮 A 组);
 * 中间目录不存在(`missing/../x`)时内核报 ENOENT,字面折叠却照写。最终路径同样按真实父目录 + basename 求出(见 physicalPath)。
 */
export async function resolveSymlinkTarget(filePath: string, hops = 0): Promise<string> {
  // 数据安全:lstat/realpath 的错误必须**只对 ENOENT 回退**,其它(EACCES/EIO 等)抛出。
  // catch-all 会把「无法确认状态」当新建/断链 → 回退原路径后 rename 用普通文件替换 symlink
  // 本身(断链、读写不对称),重现已修过的损坏(P1,#11 的连带缺口)。
  let st;
  try {
    st = await lstat(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; // 无法确认:不盲目当普通文件写(可能覆盖/断链)
    // 新建文件;沿断链到这里的路径可能含未折叠的 `..` → 换成真实父目录 + basename(后续 tmp 路径用 join,会字面折叠)。
    return hops === 0 ? filePath : physicalPath(filePath);
  }
  if (!st.isSymbolicLink()) return hops === 0 ? filePath : realpath(filePath); // 普通文件(沿链到达的同样去掉 `..`)
  try {
    return await realpath(filePath); // symlink → 写穿到 canonical target
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; // 无法确认目标(含循环 ELOOP):不 fail-open 断链
  }
  // 断链:下一跳(realpath 与外部改动竞争时仍可能成环 → 跳数上限同 macOS MAXSYMLINKS)
  if (hops >= MAX_SYMLINK_HOPS) throw Object.assign(new Error(`too many symbolic links: ${filePath}`), { code: 'ELOOP' });
  const target = await readlink(filePath);
  const next = isAbsolute(target) ? target : `${await realDir(dirname(filePath))}${sep}${target}`;
  return resolveSymlinkTarget(next, hops + 1);
}

/** realpath(dir);不存在(含中间目录不存在)→ FS_NOT_FOUND(不建目录,同 VSCode)。 */
async function realDir(dir: string): Promise<string> {
  try {
    return await realpath(dir);
  } catch (err) {
    throw fsError(mapNodeErrnoCode(err), `save target directory not found: ${dir}`);
  }
}

/** 不存在的路径 → 真实父目录 + basename(dirname / basename 只切字符串,不折叠 `..`)。 */
async function physicalPath(p: string): Promise<string> {
  return join(await realDir(dirname(p)), basename(p));
}

const MAX_SYMLINK_HOPS = 32;

export interface AtomicWriteFileOptions {
  /**
   * 目标是写保护文件(FS_READONLY)时仍覆盖:先去掉写保护(加属主写位,Windows 即清只读属性)再写,写完**不恢复**
   *(同 VSCode 保存遇写保护后用户选「覆盖」的 unlock 语义)。只有编辑器保存在用户确认后才传;插件 / 拖入 / CLI 配置写不提供。
   */
  readonly overwriteReadonly?: boolean;
  /**
   * 目标不存在且父目录(链)也不存在时先逐级创建再写(VSCode fileService.writeFile),只建在此目录**之下**(按真实路径,见 mkdirpWithin)。
   * 目标经符号链接到达(含断链)时不建:断链目标所在目录不存在仍报 FS_NOT_FOUND。只有编辑器保存(fs:write-file)传。
   */
  readonly createParentsWithin?: string;
}

export async function atomicWriteFile(
  filePath: string,
  content: string | Uint8Array,
  options: AtomicWriteFileOptions = {},
): Promise<FsFileStat | undefined> {
  // symlink → 写穿到 canonical target,并以 target 作锁 key(经不同 symlink 指向同一
  // target 的并发写也能正确串行)。
  // lstat / realpath 的原始错误(父路径是文件 ENOTDIR、循环链接 ELOOP、无权限)映射成业务 code:此前原样抛出,界面显示英文原文加完整路径
  const realPath = await resolveSymlinkTarget(filePath).catch((err: unknown) => {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('FS_')) throw err;
    throw fsError(mapNodeErrnoCode(err), `cannot resolve save target: ${code ?? 'unknown error'}`);
  });
  const createParentsWithin = realPath === filePath ? options.createParentsWithin : undefined;
  return withPathLock(realPath, () =>
    atomicWriteFileInner(realPath, content, options.overwriteReadonly === true, true, createParentsWithin),
  );
}

/**
 * Ported from microsoft/vscode src/vs/platform/files/common/fileService.ts `mkdirp`(MIT,见 LICENSE-3RD-PARTY.md):自 dir 向上 stat 到第一个已存在的祖先,
 * 再自上而下逐级 mkdir;mkdir 撞 EEXIST(并发保存同目录下的文件先建好了)照常继续。
 * 与 VSCode 的差异(边界一律按真实路径判断,第 227 轮):最近存在的祖先(lstat,不跟随)与 within 各自 realpath 后,祖先须在 within 之内
 *(within 本身消失 → 无从 realpath → 不建,即「根自身消失不重建」)且不是文件系统根;否则 FS_NOT_FOUND,一级都不建。
 * 新建的各级接在真实祖先之下逐级 mkdir,不经任何符号链接:祖先经目录链接落到 within 之外 / 父路径中的断链(lstat 存在、realpath 失败)→ 拒绝;
 * 撞 EEXIST 的一级(并发保存先建好)须是真目录,此刻被放了符号链接 / 别的东西 → 拒绝。
 * 已存在但不是目录的祖先不在这里报(VSCode mkdirExistsError),由 mkdir / 随后的写入报 ENOTDIR。
 */
async function mkdirpWithin(dir: string, within: string): Promise<void> {
  const notFound = () => fsError(ERROR_CODES.FS_NOT_FOUND, `save target directory not found: ${dir}`);
  const names: string[] = [];
  let existing = dir;
  for (;;) {
    try {
      await lstat(existing);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw fsError(mapNodeErrnoCode(err), `stat failed: ${existing}`);
    }
    if (dirname(existing) === existing) throw notFound();
    names.unshift(basename(existing));
    existing = dirname(existing);
  }
  if (names.length === 0) return;
  let base: string;
  let realWithin: string;
  try {
    base = await realpath(existing);
    realWithin = await realpath(within);
  } catch {
    throw notFound();
  }
  if (dirname(base) === base || !isSameOrInsidePath(realWithin, base)) throw notFound();
  let cur = base;
  for (const name of names) {
    cur = join(cur, name);
    try {
      await mkdir(cur);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw fsError(mapNodeErrnoCode(err), `mkdir failed: ${cur}`);
      const st = await lstat(cur).catch(() => undefined);
      if (st?.isDirectory() !== true) throw notFound();
    }
  }
}

/**
 * 不跟随 leaf 符号链接的原子替换:`rename(tmp, filePath)` 替换的是路径本身(若此刻是链接,替换掉链接),
 * 绝不写穿到链接目标。供写**不可信目录**里的文件(如 install_stop_hook 写 agent 仓库内的 CLI 配置:仓库
 * 可预置 `.codex/config.toml -> ~/.ssh/config`)使用;调用方仍须先 lstat 拒绝链接,此处收口「检查 → 写入」
 * 之间被换成链接的 TOCTOU。用户编辑器保存仍走 atomicWriteFile(读写对称跟随链接)。
 */
export async function atomicReplaceFileNoFollow(
  filePath: string,
  content: string | Uint8Array,
): Promise<FsFileStat | undefined> {
  // 写保护文件一律拒绝(FS_READONLY),不提供覆盖:插件 / 拖入 / CLI 配置写不应替用户去掉写保护。
  // 始终 tmp + rename(不原地写):原地 open 会跟随此刻被换成链接的路径写穿到链接目标,与本函数的不跟随语义相反。
  return withPathLock(filePath, () => atomicWriteFileInner(filePath, content, false, false));
}

/**
 * 数据安全(独立审计):tmp 由 `open('wx')` 以 0666&umask 新建,rename 覆盖后原文件的 POSIX 权限位被
 * 重置(`chmod 755 run.sh` 保存后丢执行位,0600 私密文件变 0644)。覆盖已有普通文件时返回其
 * `mode & 0o777` 供 tmp 继承 —— 同 VSCode / 多数编辑器只保留 rwx 位,不传播 setuid/setgid/sticky
 *(编辑后的内容不应继承特权位)。新建(ENOENT)/ 非普通文件(含符号链接本身)/ Windows(mode 仅映射只读位,语义有限)
 * → undefined,行为不变。其它 stat 错误抛出:无法确认原权限时不静默放宽(如 0600 → 0644)。
 *
 * 写保护(数据安全,第十一轮审计):tmp + rename 替换的是目录项,目录可写即可绕过文件自身的写保护 ——
 * 外部 `chmod 444` 的文件被静默改写。覆盖前检查:原文件无任何写位(Windows 只读属性即映射为此)或对当前用户
 * 不可写(access W_OK 拒绝)→ 抛 FS_READONLY,不写。overwriteReadonly(仅编辑器保存经用户确认)→ 同 VSCode
 * 先加属主写位(chmod,Windows 清只读属性;非属主则 EPERM → FS_DENIED)再写,新文件继承解锁后的权限。
 */
async function existingFileMode(
  filePath: string,
  overwriteReadonly: boolean,
): Promise<{ readonly mode: number; readonly unlockedFrom?: number } | undefined> {
  let st: Stats;
  try {
    // lstat 不跟随链接:atomicReplaceFileNoFollow 替换的是链接本身,新文件不得继承(探测)链接目标的权限位,
    // 链接按非普通文件处理(默认 mode)。atomicWriteFile 传入的已是 realpath,两者等价。
    st = await lstat(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw fsError(mapNodeErrnoCode(err), `atomic write stat failed: ${filePath}`);
  }
  if (!st.isFile()) return undefined;
  let mode = st.mode & 0o777;
  const original = mode;
  const protection = await writeProtection(filePath, mode);
  if (protection === 'denied') throw fsError(ERROR_CODES.FS_DENIED, `file is not writable: ${filePath}`);
  if (protection === 'locked') {
    if (!overwriteReadonly) {
      throw fsError(ERROR_CODES.FS_READONLY, `file is write-protected: ${filePath}`);
    }
    mode |= 0o200;
    try {
      await chmod(filePath, mode);
    } catch (err) {
      throw fsError(mapNodeErrnoCode(err), `atomic write unlock failed: ${filePath}`);
    }
    return { mode, unlockedFrom: original };
  }
  return { mode };
}

/**
 * locked(写保护,可「覆盖」去掉):无任何写位(含 Windows 只读属性),或当前用户无写权限且属主写位缺失。
 * denied:当前用户无写权限而属主写位在(别人的文件,如 root 的 0644;ACL 拒写)—— 加属主写位也写不了,不提供覆盖
 *(VSCode diskFileSystemProvider 只把属主写位缺失算 Locked,其余 EACCES 是权限不足)。原子写换目录项会绕过文件权限,须先拒。
 * access W_OK 被拒才算无写权限;root 恒通过,由第一条兜住 0444。
 */
async function writeProtection(filePath: string, mode: number): Promise<'locked' | 'denied' | null> {
  if ((mode & 0o222) === 0) return 'locked';
  try {
    await access(filePath, fsConstants.W_OK);
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM') return null;
    return (mode & 0o200) === 0 ? 'locked' : 'denied';
  }
}

async function atomicWriteFileInner(
  filePath: string,
  content: string | Uint8Array,
  overwriteReadonly: boolean,
  inPlace: boolean,
  createParentsWithin?: string,
): Promise<FsFileStat | undefined> {
  const existing = await existingFileMode(filePath, overwriteReadonly);
  if (existing === undefined && createParentsWithin !== undefined) await mkdirpWithin(dirname(filePath), createParentsWithin);
  try {
    if (inPlace && existing !== undefined) {
      const r = await writeInPlace(filePath, content);
      if (r instanceof NoRoomInPlace) return await replaceWhenNoRoomInPlace(filePath, content, existing, r);
      if (r !== FALLBACK_TO_RENAME) return r;
    }
    return await replaceViaTmp(filePath, content, existing);
  } catch (err) {
    // 为写入解锁了只读文件、却没写成(拒绝拆硬链接 / 空间不足 / 写失败)→ 把权限位还原:不写就不改动原文件
    if (existing?.unlockedFrom !== undefined) await chmod(filePath, existing.unlockedFrom).catch(() => undefined);
    throw err;
  }
}

/**
 * 原地写的空间预检不过时的退路:tmp + rename(新内容写成同目录新文件、fsync、rename 替换)。它不覆盖原文件的块 ——
 * 写时复制卷上改写共享块要的额外空间(APFS 保留量 + 文件大小 + …,见 roomToWriteInPlace)它都不要,只要新内容本身的空间;
 * 预检按最坏情况(克隆文件)留足余量,普通文件在大卷上剩几十 MB 时原地写本来能成,也被预检拒绝(第四十九轮 A1),由这里接住。
 * 代价是 b07031dd 换掉的那些元数据:inode / 创建时间变;权限位照旧继承(fchmod);macOS 上 tmp 先克隆原文件(见 cloneOriginalToTmp)
 * 带上扩展属性 / Finder 标签 / ACL / 文件标志,其它平台扩展属性丢失。成功即静默(同 VSCode 原子保存,不提示)。
 * 以下情况 tmp + rename 会改变用户可见的语义,不走退路,直接报预检的「磁盘空间不足,原文件未改动」:
 *   - 硬链接(nlink > 1):rename 会把它拆开,另一个名字仍是旧内容 —— 宁可不存,不悄悄拆开;
 *   - 属主不是当前用户:rename 后属主变成保存者。
 * 退路任何一步失败(tmp 建不了 —— 只读目录 / tmp 写入或 fsync ENOSPC / rename 失败)→ 删 tmp,同样报预检的错误:
 * 这条路径在 rename 成功之前从不触碰原文件,「原文件未改动」天然成立。
 */
async function replaceWhenNoRoomInPlace(
  filePath: string,
  content: string | Uint8Array,
  existing: { readonly mode: number },
  noRoom: NoRoomInPlace,
): Promise<FsFileStat | undefined> {
  const { before, error } = noRoom;
  if (before.nlink !== 1) throw error;
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && before.uid !== process.getuid()) throw error;
  try {
    return await replaceViaTmp(filePath, content, existing, process.platform === 'darwin');
  } catch (err) {
    console.warn('[fs] save: not enough room to write in place, and writing a replacement file failed too', filePath, err);
    throw error;
  }
}

const execFileAsync = promisify(execFile);

/**
 * macOS:把原文件克隆(`cp -c -p`,clonefile(2):与原文件共享数据块,不占数据空间)成 tmp,截成 0 长度后交给调用方写新内容。
 * 克隆带上扩展属性(Finder 标签、`user.*`)、ACL、文件标志与权限位 —— Node 没有扩展属性 API,`fs.copyFile` 只复制数据与权限位。
 * 截短只是去掉 tmp 对共享块的引用,不改原文件(写时复制)。克隆不了(非 APFS 卷、空间不够建元数据等)→ 删掉 tmp,返回 undefined,
 * 调用方照常新建空 tmp(扩展属性丢失)。只在 tmp 是本次克隆出的普通文件(nlink 1)时才用它。
 */
async function cloneOriginalToTmp(filePath: string, tmpPath: string): Promise<FileHandle | undefined> {
  let fd: FileHandle | undefined;
  try {
    await rm(tmpPath, { force: true });
    await execFileAsync('/bin/cp', ['-c', '-p', '--', filePath, tmpPath], { timeout: 10_000 });
    fd = await open(tmpPath, fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0));
    const st = await fd.stat();
    if (!st.isFile() || st.nlink !== 1) throw new Error('clone is not a plain file');
    await fd.truncate(0);
    return fd;
  } catch {
    await fd?.close().catch(() => {});
    await rm(tmpPath, { force: true }).catch(() => {});
    return undefined;
  }
}

/** 文件名长度上限(ext4 / APFS / NTFS 都是 255;按 UTF-8 字节数比较,不低于按字符数比较)。 */
const NAME_MAX_BYTES = 255;

/**
 * 原子写 tmp 的文件名:`.<名>.continuo.tmp`。比原名长 14 字节 —— 原名接近 255 字节时它超长(ENAMETOOLONG,文件存不了),
 * 改用由原名派生的短名 `.<sha256 前 16 位>.continuo.tmp`:仍是每个路径固定的一个名字(串行与 crash 残留自愈照旧)。
 */
function tmpNameFor(base: string): string {
  const name = `.${base}.continuo.tmp`;
  if (Buffer.byteLength(name, 'utf8') <= NAME_MAX_BYTES) return name;
  return `.${createHash('sha256').update(base).digest('hex').slice(0, 16)}.continuo.tmp`;
}

async function replaceViaTmp(
  filePath: string,
  content: string | Uint8Array,
  existing: { readonly mode: number } | undefined,
  /** 先克隆原文件当 tmp(保留扩展属性等,见 cloneOriginalToTmp);只用于原地写空间不够时的退路。 */
  cloneOriginal = false,
): Promise<FsFileStat | undefined> {
  // tmp 用**隐藏标记名** `.<base>.continuo.tmp`(而非旧的可预测 `${filePath}.tmp`):
  // 旧名会与用户真实文件(如 `foo.md.tmp` —— 常见后缀)撞名,`open('w')` 直接截断它、
  // 随后 rename 连内容带文件一起销毁 → 数据丢失(P1)。隐藏 + 应用标记的 sibling
  // 实务上不可能是用户文件。仍是固定名(per-path 串行 + crash 残留自愈,见上方注释)。
  const tmpPath = join(dirname(filePath), tmpNameFor(basename(filePath)));
  const keepMode = process.platform === 'win32' ? undefined : existing?.mode;

  // ① 写 tmp + fsync。open 'wx' 排他:绝不盲目截断已存在文件。EEXIST 只可能是本应用上次
  // crash(open→rename 窗口被杀)残留的同名标记 tmp(用户不会创建此名)→ 安全删除后重试
  // 一次,保留「固定名 crash 残留自愈」语义(第十八轮设计),同时不再有截断用户文件之虞。
  let fd: Awaited<ReturnType<typeof open>> | undefined;
  // 本进程写的那份 tmp 的身份(dev/ino,关闭前经 fd 取,不受平台关闭时刷新 mtime 影响)。
  let handleId: Stats | undefined;
  try {
    if (cloneOriginal) fd = await cloneOriginalToTmp(filePath, tmpPath);
    if (fd === undefined) {
      try {
        fd = await open(tmpPath, 'wx');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        await rm(tmpPath, { force: true }).catch(() => {});
        fd = await open(tmpPath, 'wx'); // 重试;再 EEXIST(跨进程竞态)则抛
      }
    }
    // 覆盖已有文件:tmp 继承原权限位(fchmod 不受 umask 影响),否则 rename 后 0755 脚本丢执行位、
    // 0600 私密文件被放宽成 0644。
    if (keepMode !== undefined) await fd.chmod(keepMode);
    if (typeof content === 'string') {
      await fd.writeFile(content, 'utf-8');
    } else {
      await fd.writeFile(content);
    }
    await fd.sync();
    handleId = await fd.stat().catch(() => undefined);
  } catch (err) {
    await fd?.close().catch(() => {});
    await rm(tmpPath, { force: true }).catch(() => {});
    throw fsError(mapNodeErrnoCode(err), `atomic write tmp failed: ${filePath}`);
  } finally {
    await fd?.close().catch(() => {});
  }

  // 本次写入内容的身份:**写句柄关闭后**、rename 前对 tmp 取(失败不影响写盘本身)。不能在关闭前经 fd 取:
  // NTFS/FAT 在写句柄关闭时才刷新 LastWriteTime(GetFileTime 文档),关闭前的 mtime 与 rename 后目标
  // 几乎必然不一致 → Windows 上回声识别恒失效。NTFS rename 保留 FileId(ino)与 LastWriteTime。
  // close→stat 窗口:tmp 为隐藏标记名,同路径写已 per-path 串行,外部不会写它;即便有,rename 后的
  // 比对也只会在「目标 == 被 stat 的那份 tmp」时通过,其余不一致一律退化为整文件读。
  // 关闭后按路径 stat 须仍是本进程写的同一 inode:另一进程(如 dev 版与打包版同开)在关闭→stat 之间删掉
  // 并重建同名 tmp 时,不得把对方的内容记成自己的回声。
  // 只比 dev/ino 不够:Linux(ext4 等)删除后新建的文件常立即复用刚释放的 inode 号,被替换的 tmp 与本进程写的
  // 那份 dev/ino 完全相同。故同时核对 size == 本次写入字节数、birthtime 与关闭前经 fd 取的一致(新建文件的
  // 创建时间必然更晚;不支持 birthtime 的文件系统两侧同为 0,退化为 dev/ino/size)。不比 mtime/ctime:
  // NTFS 关闭写句柄时会刷新它们(见上)。
  const expectedSize = typeof content === 'string' ? Buffer.byteLength(content, 'utf-8') : content.byteLength;
  const tmpStat: Stats | undefined = await stat(tmpPath).catch(() => undefined);
  const written =
    tmpStat &&
    handleId &&
    tmpStat.dev === handleId.dev &&
    tmpStat.ino === handleId.ino &&
    tmpStat.size === expectedSize &&
    tmpStat.birthtimeMs === handleId.birthtimeMs
      ? tmpStat
      : undefined;

  // ② 原子 rename tmp → path(替换原文件)。失败不改动原文件,清 tmp 后抛。
  try {
    await rename(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw fsError(
      mapNodeErrnoCode(err),
      `atomic write rename failed: ${filePath}`,
    );
  }
  return confirmWrittenStat(filePath, written);
}

/**
 * rename 后对目标 stat 一次,与关闭写句柄后对 tmp 取得的「本次写入」身份(dev/ino/mtimeMs/size)比对:一致才返回
 * { mtimeMs, size, ino }。rename 与 stat 之间若有外部写入 / 替换,或平台在 rename 时改了 mtime,则
 * 不一致 → undefined(调用方不记录,外部同步照旧整文件读,绝不把别人的写入当成自己的回声)。
 */
async function confirmWrittenStat(
  filePath: string,
  written: Stats | undefined,
): Promise<FsFileStat | undefined> {
  if (!written) return undefined;
  const now = await stat(filePath).catch(() => undefined);
  if (
    !now ||
    now.dev !== written.dev ||
    now.ino !== written.ino ||
    now.mtimeMs !== written.mtimeMs ||
    now.size !== written.size
  ) {
    return undefined;
  }
  return { mtimeMs: now.mtimeMs, size: now.size, ino: now.ino };
}

/** writeInPlace 无法原地写(打不开读写,如只写权限的文件)→ 交回 tmp + rename(原文件未被改动)。 */
const FALLBACK_TO_RENAME = Symbol('fallback-to-rename');

/** writeInPlace 的空间预检不过(原文件未被改动)→ 交回 replaceWhenNoRoomInPlace;error = 预检的 FS_NO_SPACE。 */
class NoRoomInPlace {
  constructor(
    readonly error: Error,
    /** 打开时的 stat(硬链接数 / 属主)。 */
    readonly before: Stats,
  ) {}
}

type FileHandle = Awaited<ReturnType<typeof open>>;

/** 循环写满 [offset, offset+length)(FileHandle.write 可能只写一部分)。 */
async function writeFully(fh: FileHandle, data: Uint8Array, position: number, offset: number, length: number): Promise<void> {
  let done = 0;
  while (done < length) {
    const { bytesWritten } = await fh.write(data, offset + done, length - done, position + done);
    if (bytesWritten <= 0) throw Object.assign(new Error('short write'), { code: 'EIO' });
    done += bytesWritten;
  }
}

/** 读满 length 字节(文件在读期间被外部截短 → 抛,不拿不完整的备份去覆盖)。 */
async function readFully(fh: FileHandle, length: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, done);
    if (bytesRead <= 0) throw Object.assign(new Error('file shrank while saving'), { code: 'EIO' });
    done += bytesRead;
  }
  return buf;
}

/** 原地写前要求的额外余量下限(字节)。 */
const IN_PLACE_RESERVE_MIN = 4 * 1024 * 1024;
/** 额外余量按卷大小的比例(APFS 不让改写克隆块用的保留量随卷变大)。 */
const IN_PLACE_RESERVE_FRACTION = 0.04;
/**
 * 额外余量上限。APFS 的保留量不随卷无限变大:实测 4 GB 卷约 33 MB、536 GB 卷约 33 MB(克隆文件改写所需 0.1 MB 文件 34.3 MB、
 * 2 MB 文件 37.4 MB)。48 MiB 覆盖全部实测并留出 10 MB 以上;旧上限 256 MiB 在 ≥ 6.4 GB 的卷上把大卷剩 40–256 MB 时的
 * 普通保存全部拒掉(第四十九轮 A1)。预检不过也不直接报错,先走 tmp + rename(replaceWhenNoRoomInPlace)。
 */
const IN_PLACE_RESERVE_MAX = 48 * 1024 * 1024;

/**
 * 原地写 newSize 字节前要求的可用空间:3 × 新内容字节数 + 额外余量(卷大小的 4%,夹在 4 MiB 与 48 MiB 之间;卷大小未知按下限)。
 * 依据见 roomToWriteInPlace。导出供测试按「刚好够 / 差一点」构造可用空间。
 */
export function inPlaceSpaceNeeded(newSize: number, volumeBytes = 0): number {
  const reserve = Math.min(
    IN_PLACE_RESERVE_MAX,
    Math.max(IN_PLACE_RESERVE_MIN, Math.ceil((Number.isFinite(volumeBytes) ? volumeBytes : 0) * IN_PLACE_RESERVE_FRACTION)),
  );
  return 3 * newSize + reserve;
}

/**
 * 原地写前的可用空间预检:可用空间(非特权用户可用,f_bavail × f_bsize)≥ inPlaceSpaceNeeded(新内容字节数, 卷大小)才原地写,
 * 不够 → 返回 FS_NO_SPACE 错误(不抛;原文件一个字节都没写),由调用方改走 tmp + rename。
 *
 * 为什么不只按「变长的部分」算:写时复制的文件系统(APFS 克隆文件 `cp -c` / Finder 复制、本地快照(Time Machine)
 * 仍引用的块、btrfs / ZFS / XFS reflink)上,覆盖**已有**的块也要分配新块,而且 ENOSPC 往往拖到 fsync / ftruncate
 * 才报(实测:6 MB 克隆文件、卷剩 1.1 MB,旧实现删一行保存后原文件末尾 30 字节变 NUL;变长保存后原文件尾部接上新内容)。
 * 实测(APFS dmg,克隆文件整段改写 + fsync 成功所需的最小 statfs 可用空间,见 save-in-place-cow-no-space.spec 的
 * MEASURED_COW_REWRITE):≈ 卷的保留量 + 文件大小 + min(文件大小, 约 2 MB);保留量 20 MB 卷约 2 MB、200 MB 卷约 5.7 MB、
 * 1 GB 卷约 23 MB、4 GB 卷约 33 MB、536 GB 卷约 33 MB(statfs 报的可用空间里含 APFS 不让改写克隆块用的部分)。例:20 MB 卷上 2 MB 文件需约 6.3 MB,
 * 旧预检(2 × 内容 + 1 MiB ≈ 5.2 MB)在 5.2–6.3 MB 之间放行、写入必然失败。故取 3 倍内容 + 卷大小的 4%(4 MiB–48 MiB),
 * 覆盖全部实测且小卷小文件留出约 0.4 MB 以上余地。无法可靠判断一个文件是否与别处共享块,一律按此预检。
 * 预检不过 → 不原地写,交回 tmp + rename(replaceWhenNoRoomInPlace:只要新内容本身的空间,不覆盖共享块);那也不行才报磁盘空间不足。
 *
 * 这只是第一道闸,并不精确(APFS 保留量随容器大小变化;检查与写之间空间也可能被别的进程占掉):写失败的处理见
 * restoreOriginal。statfs 不可用 / 返回无意义的值(部分 FUSE / 网络卷报 0 块)→ 视为未知,照常原地写。
 */
async function roomToWriteInPlace(filePath: string, newSize: number): Promise<Error | undefined> {
  let s: StatsFs;
  try {
    s = await statfs(filePath);
  } catch {
    return undefined;
  }
  if (!(s.blocks > 0) || !(s.bsize > 0) || !Number.isFinite(s.bavail)) return undefined;
  const available = s.bavail * s.bsize;
  const needed = inPlaceSpaceNeeded(newSize, s.blocks * s.bsize);
  if (available >= needed) return undefined;
  return fsError(
    ERROR_CODES.FS_NO_SPACE,
    `not enough free space to save (need ${needed} bytes, ${available} available; original unchanged): ${filePath}`,
  );
}

let saveRecoveryDir: string | undefined;

/**
 * 原地写失败且无法还原原文件时,完整原内容副本写到的目录(主进程启动时设为 `<userData>/save-recovery`)。
 * 未设置(单测 / 早于注册)→ 只用系统临时目录下的 `continuo-save-recovery`。
 */
export function setSaveRecoveryDir(dir: string): void {
  saveRecoveryDir = dir;
}

/** 恢复副本的候选目录:配置的目录优先,系统临时目录兜底(两者常不在同一个卷上,一个满了另一个仍可写)。 */
function recoveryDirCandidates(): string[] {
  const fallback = join(tmpdir(), 'continuo-save-recovery');
  return saveRecoveryDir !== undefined && saveRecoveryDir !== fallback ? [saveRecoveryDir, fallback] : [fallback];
}

/** 每个文件最近一次写出的恢复副本路径:同样的原内容再次失败(自动保存反复重试)时复用,不在将满的磁盘上一份份堆副本。 */
const lastRecoveryCopy = new Map<string, string>();

/** 副本仍在且逐字节等于 original。 */
async function recoveryCopyMatches(copyPath: string, original: Uint8Array): Promise<boolean> {
  try {
    return (await readFile(copyPath)).equals(original);
  } catch {
    return false;
  }
}

/**
 * 把原内容完整写成一个新的恢复文件(0600,`wx` 排他新建,fsync),返回其路径;所有候选目录都写不成 → undefined。
 * 文件名:`<时间戳>-<原文件名(截断)>`,保留扩展名便于用户直接打开。同一文件上次的副本仍在且内容相同 → 直接返回它。
 */
/**
 * 原文件名的结尾部分(保留扩展名):最多 100 个字符、且 UTF-8 不超过 maxBytes(ext4 等按字节计 255 的卷);按码点截,
 * 不切开代理对。此前按 UTF-16 码元取末 100 个:80 个汉字的合法文件名拼上时间戳超过 255 字节,恢复副本写不出来。
 */
function recoveryNameTail(base: string, maxBytes: number): string {
  const chars = Array.from(base);
  let bytes = 0;
  let start = chars.length;
  while (start > 0 && chars.length - start < 100) {
    const size = Buffer.byteLength(chars[start - 1]!, 'utf8');
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  return chars.slice(start).join('');
}

async function writeRecoveryCopy(filePath: string, original: Uint8Array): Promise<string | undefined> {
  const previous = lastRecoveryCopy.get(filePath);
  if (previous !== undefined && (await recoveryCopyMatches(previous, original))) return previous;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = basename(filePath);
  const name = `${stamp}-${recoveryNameTail(base, NAME_MAX_BYTES - Buffer.byteLength(`${stamp}-`, 'utf8'))}`;
  for (const dir of recoveryDirCandidates()) {
    const target = join(dir, name);
    let fh: FileHandle | undefined;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      fh = await open(target, 'wx', 0o600);
      await writeFully(fh, original, 0, 0, original.byteLength);
      await fh.sync();
      await fh.close();
      fh = undefined;
      lastRecoveryCopy.set(filePath, target);
      return target;
    } catch (err) {
      console.error('[fs] save in place: writing recovery copy failed', target, err);
      await fh?.close().catch(() => {});
      if (fh !== undefined) await rm(target, { force: true }).catch(() => {});
    }
  }
  return undefined;
}

/** 文件当前内容(经同一句柄读)是否与 expected 逐字节相同、长度相等。读不了 → false。 */
async function contentEquals(fh: FileHandle, expected: Uint8Array): Promise<boolean> {
  try {
    if ((await fh.stat()).size !== expected.byteLength) return false;
    return (await readFully(fh, expected.byteLength)).equals(expected);
  } catch {
    return false;
  }
}

/** writeInPlace 已经动过的范围(回滚只写回这些范围,不重写未动的字节 —— 写时复制卷上重写同样要新空间)。 */
interface TouchedRanges {
  /** 已开始覆盖 [0, overlap)。 */
  head: boolean;
  /** 已开始截短到新长度([新长度, 原长度) 可能已丢)。 */
  truncated: boolean;
}

/**
 * 原地写失败后的回滚:按 touched 把动过的范围用写前读出的**完整**原内容写回,截回原长度(去掉 ① 追加的尾部),fsync,
 * 再经句柄读回与原内容逐字节比对。三步各自尝试,某步失败不跳过后面的步骤,**结论只看读回比对**:
 *   - 读回与原内容逐字节一致 → 原文件未改动,抛原错误(按 errno 映射,如 FS_NO_SPACE),不写恢复副本。回滚的 fsync 失败也算:
 *     写时复制卷上将满时回滚的 fsync 同样 ENOSPC(要给共享块分配新块),但写回本身已进入文件。
 *   - 读回不一致(写回 / 截断没成功,文件里仍有新内容或长度不对)→ 原文件可能已损坏:把完整原内容写成恢复副本
 *    (见 writeRecoveryCopy),抛 FS_SAVE_ORIGINAL_DAMAGED,details.recoveryPath = 副本路径(写不成则缺省)。
 *     绝不在这种情况下报普通的「保存失败」让用户以为原文件完好。
 *
 * 读回读的是内核页缓存,不是盘上的块:fsync 失败后缓存里可以是没落盘的数据(实测 20 MB APFS 卷、2 MB 克隆文件:覆盖后 fsync
 * ENOSPC,此时读回 —— 同一句柄或重新打开都一样 —— 是新内容,而卸载重挂后盘上是原内容或部分块已是新内容)。所以只在**写回之后**
 * 比对:缓存里此时是原内容,盘上的块要么从未被覆盖(写时复制分配失败,旧块原样),要么是之前部分落盘的新块,之后按缓存
 *(= 原内容)回写。实测同一卷在 2.5–6.2 MB 可用空间下回滚的 fsync 全部 ENOSPC,卸载重挂后原文件全部逐块等于原内容。
 * 残留风险:回滚的 fsync 失败后、缓存回写前断电 / 内核崩溃,之前部分落盘的块可能仍是新内容 —— 这无法从用户态核实
 *(fh.sync() 在 macOS 上已是 F_FULLFSYNC;重新打开再读仍走同一页缓存),预检按实测留足余量就是为了不走到这里。
 */
async function restoreOriginal(
  fh: FileHandle,
  filePath: string,
  backup: Buffer,
  newSize: number,
  touched: TouchedRanges,
  cause: unknown,
): Promise<never> {
  const oldSize = backup.byteLength;
  try {
    if (touched.head) await writeFully(fh, backup, 0, 0, Math.min(oldSize, newSize));
    if (touched.truncated && newSize < oldSize) await writeFully(fh, backup, newSize, newSize, oldSize - newSize);
  } catch (restoreErr) {
    console.error('[fs] save in place: writing the original back failed', filePath, restoreErr);
  }
  try {
    await fh.truncate(oldSize);
  } catch (restoreErr) {
    console.error('[fs] save in place: truncating back to the original length failed', filePath, restoreErr);
  }
  try {
    await fh.sync();
  } catch (restoreErr) {
    console.error('[fs] save in place: flushing the restored original failed', filePath, restoreErr);
  }
  if (await contentEquals(fh, backup)) {
    throw fsError(mapNodeErrnoCode(cause), `save in place failed (original unchanged): ${filePath}`);
  }
  console.error('[fs] save in place: restored content does not match the original', filePath);
  const recoveryPath = await writeRecoveryCopy(filePath, backup);
  const err = fsError(
    ERROR_CODES.FS_SAVE_ORIGINAL_DAMAGED,
    recoveryPath !== undefined
      ? `save failed and the original could not be restored; it may be damaged. A complete copy of the original was saved to ${recoveryPath}: ${filePath}`
      : `save failed and the original could not be restored; it may be damaged. Writing a recovery copy also failed: ${filePath}`,
  );
  throw Object.assign(err, recoveryPath !== undefined ? { details: { recoveryPath } } : {});
}

/**
 * 原地覆盖已有普通文件(同一 inode:目录权限、扩展属性 / Finder 标签、ACL、硬链接、属主、权限位、创建时间都不变)。
 *
 * VSCode 的原地写是 `open('w')` 先截断再写:写到一半失败(磁盘满)文件就只剩半截 / 空。这里的保证:**任何失败路径下,
 * 要么原文件逐字节不变,要么报 FS_SAVE_ORIGINAL_DAMAGED 并给出完整原内容的恢复副本路径**。步骤:
 *   0. 改动任何字节之前读出**完整**原内容 [0, 原长度) 作内存备份(原文件超过写入上限 → 交回 tmp + rename),
 *      并预检可用空间 ≥ 3 × 新内容字节数 + 余量(见 roomToWriteInPlace;不够 → 不写,交回 tmp + rename,见 replaceWhenNoRoomInPlace)。
 *   ① 新内容比原文件长 → 先把超出原长度的尾部写到原文件末尾之后并 fdatasync,一次要到新增空间。
 *   ② 覆盖 [0, min(原长度, 新长度)) 并 fsync;③ 新内容更短 → 这之后才截到新长度并 fsync(覆盖失败时原文件长度与尾部都还在)。
 *   任一步失败 → restoreOriginal 回滚并逐字节核对:一致 → 报原错误(原文件未改动);不一致才写恢复副本。
 * 权衡:进程在 ②③ 中途被杀 / 断电会留下新旧混合的内容(VSCode 原地写同样;tmp + rename 没有此窗口但会丢上述元数据)。
 *
 * 打开用 O_RDWR | O_NOFOLLOW:调用方传入的已是 realpath,此刻若被换成符号链接(竞态)则拒绝(ELOOP),不写穿。
 * 打开得到的不是普通文件(竞态换成 FIFO / 目录)→ 不写,交回 tmp + rename(与新建 / 非普通文件同路径)。
 * 只写权限的文件(可写不可读,读不了备份)→ 同样交回 tmp + rename(原文件未改动,行为同旧实现)。
 */
async function writeInPlace(
  filePath: string,
  content: string | Uint8Array,
): Promise<FsFileStat | undefined | typeof FALLBACK_TO_RENAME | NoRoomInPlace> {
  const data = typeof content === 'string' ? Buffer.from(content, 'utf-8') : content;
  const newSize = data.byteLength;
  let fh: FileHandle;
  try {
    fh = await open(filePath, fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM') {
      // 打不开读写(只写权限等)→ tmp + rename。硬链接(rename 会拆开,另一个名字仍是旧内容)/ 属主不是当前用户(rename 后
      // 属主变成保存者)不走退路,同空间不足时的退路(replaceWhenNoRoomInPlace):宁可不存,不悄悄改变语义
      const st = await stat(filePath).catch(() => null);
      const otherOwner = process.platform !== 'win32' && typeof process.getuid === 'function' && st !== null && st.uid !== process.getuid();
      if (st !== null && st.isFile() && (st.nlink !== 1 || otherOwner)) {
        throw fsError(ERROR_CODES.FS_DENIED, `save in place open failed (hard link / other owner, not replacing): ${filePath}`);
      }
      return FALLBACK_TO_RENAME;
    }
    throw fsError(mapNodeErrnoCode(err), `save in place open failed: ${filePath}`);
  }
  let handleId: Stats | undefined;
  try {
    const before = await fh.stat();
    if (!before.isFile()) return FALLBACK_TO_RENAME;
    const oldSize = before.size;
    // 完整备份放不进内存上限(编辑器打不开这么大的文件,只可能是外部把它换大了)→ tmp + rename:原文件到 rename 成功前不动。
    if (oldSize > MAX_WRITE_BYTES) return FALLBACK_TO_RENAME;
    const overlap = Math.min(oldSize, newSize);
    // 备份在改动任何字节之前读:读失败 → 原文件未动,直接抛。
    let backup: Buffer;
    try {
      backup = await readFully(fh, oldSize);
    } catch (err) {
      throw fsError(mapNodeErrnoCode(err), `save in place read failed: ${filePath}`);
    }
    const noRoom = await roomToWriteInPlace(filePath, newSize);
    if (noRoom) return new NoRoomInPlace(noRoom, before);
    const touched: TouchedRanges = { head: false, truncated: false };
    try {
      // ① 先占新增空间。
      if (newSize > oldSize) {
        await writeFully(fh, data, oldSize, oldSize, newSize - oldSize);
        await fh.datasync();
      }
      // ② 覆盖重叠段 + fsync。
      touched.head = true;
      await writeFully(fh, data, 0, 0, overlap);
      await fh.sync();
      // ③ 覆盖已落盘后才截短。
      if (newSize < oldSize) {
        touched.truncated = true;
        await fh.truncate(newSize);
        await fh.sync();
      }
    } catch (err) {
      await restoreOriginal(fh, filePath, backup, newSize, touched, err);
    }
    handleId = await fh.stat().catch(() => undefined);
  } finally {
    await fh.close().catch(() => {});
  }
  return confirmInPlaceStat(filePath, handleId, newSize);
}

/**
 * 原地写后的回声身份:关闭写句柄后按路径 stat,须与关闭前经句柄取的 dev/ino/mtimeMs 一致且 size == 写入字节数,
 * 才返回 { mtimeMs, size, ino }。关闭与 stat 之间被外部改写 / 替换 → 不一致 → undefined(调用方照旧整文件读,
 * 绝不把别人的写入当成自己的回声)。NTFS/FAT 在关闭写句柄时才刷新 LastWriteTime → Windows 上通常不一致,
 * 回声识别退化为整文件读(只损失一次读,不影响正确性);这里宁可保守,不放宽 mtime 比对。
 */
async function confirmInPlaceStat(
  filePath: string,
  handleId: Stats | undefined,
  expectedSize: number,
): Promise<FsFileStat | undefined> {
  if (!handleId) return undefined;
  const now = await stat(filePath).catch(() => undefined);
  if (
    !now ||
    now.dev !== handleId.dev ||
    now.ino !== handleId.ino ||
    now.mtimeMs !== handleId.mtimeMs ||
    now.size !== expectedSize ||
    handleId.size !== expectedSize
  ) {
    return undefined;
  }
  return { mtimeMs: now.mtimeMs, size: now.size, ino: now.ino };
}
