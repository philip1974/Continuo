// fs:move / fs:copy(M-Explorer 剪切/复制/粘贴 IPC,2026-05)。
//
// move:fs.rename(src, dest);跨盘 EXDEV → fallback copyTree + rm
// copy:copyTree(fs.cp recursive,符号链接原样保留)
//
// dest 含目标 basename(parentDir/<name>);调用方负责 parent 存在性 +
// 重名处理(本层不自动改名,EEXIST 直返 FS_EEXIST)。

import { copyFile, cp, lstat, open, readlink, realpath, rename, rm, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '../../../shared/error-codes';
import { lowerIfNeeded } from '../../../shared/lower-if-needed';
import { fsError, lstatOrThrow, mapNodeErrnoCode } from './path-utils';

/**
 * 绝对链接目标 target 落在 root 内(含 root 本身)时返回其相对 root 的剩余部分('' 表示 root 本身),否则 null。
 * 按 VSCode `isEqualOrParent(linkTarget, root, !isLinux)` 口径:macOS / Windows 文件系统默认不区分大小写,只差大小写
 * 也算在内;剩余部分取 target 原文(大小写原样)。
 */
function relativeInside(root: string, target: string): string | null {
  const fold = (s: string): string => (process.platform === 'linux' ? s : lowerIfNeeded(s));
  const r = path.resolve(root);
  const t = path.resolve(target);
  const prefix = r.endsWith(path.sep) ? r : r + path.sep;
  if (fold(t) === fold(r)) return '';
  if (t.length > prefix.length && fold(t.slice(0, prefix.length)) === fold(prefix)) return t.slice(prefix.length);
  return null;
}

/**
 * dir 的真实路径;dir 还不存在(fs.cp 会自己建出父目录链)→ 按系统实际会落到的位置算。只在根都解析不了时抛。
 * 从根向下逐段走,维护真实路径:存在的段交给 realpath(解析符号链接 / 大小写);不存在的段之后按字面追加(mkdir -p 建出的就是
 * 普通目录);`..` 在不存在区弹出一段,退回存在区后取真实路径的父目录并恢复解析。不能按字面折叠 `..`(`L/../new`,L 是符号链接:
 * 系统按链接目标解析),也不能只解析最近的存在祖先(`nope/../L/new`:nope 之后的链接 L 仍会被系统解析)。
 * 此前父目录不存在就放行:目标经别名(符号链接 / 大小写变体)落在源内时 fs.cp 的字面比较拦不住,一路自我复制到路径超长。
 */
async function realpathOfNearestExisting(dir: string): Promise<string> {
  const abs = path.isAbsolute(dir) ? dir : path.resolve(dir);
  const root = path.parse(abs).root;
  let cur = await realpath(root);
  const missing: string[] = [];
  for (const seg of abs.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : '/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (missing.length > 0) missing.pop();
      else cur = path.dirname(cur);
    } else if (missing.length > 0) {
      missing.push(seg);
    } else {
      try {
        cur = await realpath(path.join(cur, seg));
      } catch (err) {
        // 存在但解析不了(悬空链接 / 链接环):系统也走不过去 → 不当成「还不存在的目录」(否则其后的 `..` 会把它弹掉、判到别处)
        if ((await lstat(path.join(cur, seg)).catch(() => null)) !== null) throw err;
        missing.push(seg);
      }
    }
  }
  return path.join(cur, ...missing);
}

/**
 * 文件夹移动 / 复制到它自己里面(经符号链接:`L -> A/sub`,把 A 粘贴到 L)→ FS_MOVE_INTO_SELF。renderer 只按路径字符串判
 *(看不到链接),fs.cp 的防自嵌套同样不解析链接:此前一路复制出 A/sub/A/sub/… 直到路径超长,留下半截垃圾树。按真实路径判
 *(VSCode fileService 复制 / 移动前同样拒绝目标在源内)。源不是文件夹(含链接本身)不会递归,不查。
 */
async function assertNotIntoSelf(srcPath: string, destPath: string): Promise<string> {
  if (!(await lstat(srcPath)).isDirectory()) return destPath;
  let realSrc: string;
  let realDestParent: string;
  try {
    [realSrc, realDestParent] = await Promise.all([realpath(srcPath), realpathOfNearestExisting(path.dirname(destPath))]);
  } catch {
    return destPath; // 源解析不了等:由后续操作照常报错
  }
  // 两边都是 realpath(macOS / Windows 上返回磁盘上的真实大小写):精确比较。再折叠大小写会在大小写敏感的卷上把 Proj 复制到
  // proj/x/ 误判成放进自己里面。
  const prefix = realSrc.endsWith(path.sep) ? realSrc : realSrc + path.sep;
  if (realDestParent === realSrc || realDestParent.startsWith(prefix)) {
    throw fsError(ERROR_CODES.FS_MOVE_INTO_SELF, `cannot move or copy a folder into itself: ${srcPath} → ${destPath}`);
  }
  // 递归复制用判定时算出的规范落点:守卫与实际落点不会分叉,fs.cp 也不再沿字面路径建中间目录(`A/nope/../../B/copy`
  // 会在源 A 里留下空目录 nope,还被复制进副本)
  const name = path.basename(destPath);
  return name === '' || name === '.' || name === '..' ? destPath : path.join(realDestParent, name);
}

/**
 * 递归复制,符号链接复制链接本身且目标文本原样(verbatimSymlinks;Node 默认会把相对链接改写成指向**源**里对应位置的
 * 绝对路径 → 编辑副本改到原件、跨盘移动删源后悬空)。绝对目标落在被复制的 src 内(含 src 本身)的链接改指到 dest
 * 内对应位置,避免副本经链接回指原件。
 *
 * Ported from microsoft/vscode src/vs/base/node/pfs.ts(`copy` 的 `preserveSymlinks: true` 分支 + `doCopySymlink`
 * 「symlink points to a target within the path being copied」特例)。差异:其余条目仍交给 fs.cp(防覆盖 errorOnExist、
 * 复制到自身内 ERR_FS_CP_EINVAL 等沿用);链接创建失败直接报错,不回退为解引用复制。
 */
async function copyTree(srcPath: string, destPath: string, userDest: string = destPath): Promise<void> {
  // 改指的链接沿用调用方写的目标路径(父目录是符号链接时不换成真实路径);但带 `..` 的写法按字面折叠会折错
  //(`L/../copy`,L 是符号链接:系统落在 L 目标的上级,字面折叠成 L 的同级)→ 用规范路径
  const linkBase = userDest.split(/[\\/]/).includes('..') ? destPath : userDest;
  // force:false 必须显式传 —— fs.cp 默认 force:true 会击穿 errorOnExist(实测:errorOnExist 仅在 force:false 时
  // 生效)。copyEntry 无 pre-check,完全依赖此选项防覆盖;不传则「已存在→FS_EEXIST」被击穿,静默覆盖原文件。
  await cp(srcPath, destPath, {
    recursive: true,
    force: false,
    errorOnExist: true,
    verbatimSymlinks: true,
    // 链接(含根本身是链接:复制 / 跨盘移动单个链接)都在这里自己建、跳过 fs.cp 的复制:
    // - 要改指的(绝对目标在被复制文件夹内)指向副本里对应位置,其余目标文本原样;链接不要求目标已存在。此时所在副本目录刚建好、
    //   还可写:fs.cp 复制完一个目录才把它的权限恢复成源目录的,此前整棵树复制完再建,只读子目录里建不了 → 整个复制失败、留下半截副本;
    // - 显式传类型(按源链接指向的东西):Windows 上不传时按目标此刻是否是目录定,副本里的目标目录(相对 / 改指的链接都一样)可能
    //   还没复制出来 → 建成打不开的文件链接。fs.cp 自己建链接时同样不传类型。
    filter: async (src, dest) => {
      if (!(await lstat(src)).isSymbolicLink()) return true;
      const target = await readlink(src);
      const rest = path.isAbsolute(target) ? relativeInside(srcPath, target) : null;
      const isDir = (await stat(src).catch(() => null))?.isDirectory() === true;
      await symlink(rest === null ? target : path.join(linkBase, rest), dest, isDir ? 'dir' : 'file');
      return false;
    },
  });
}

/**
 * 移动 entry(rename 跨目录;同盘 atomic,跨盘走 cp+rm fallback)。
 *
 * - srcPath 不存在 → FS_NOT_FOUND
 * - destPath 已存在 → FS_EEXIST(调用方决定是否覆盖 / 改名)
 * - 跨盘 EXDEV → 自动 cp recursive + rm;cp 成功但 rm 失败 → 抛 rm 的映射 code(目标已复制、
 *   源未完全删除),但**非 atomic**(中途断电可能
 *   只完成一半 — 注释提醒,生产单盘场景几乎无问题)
 */
export async function moveEntry(
  srcPath: string,
  destPath: string,
): Promise<void> {
  // 校验源存在
  await lstatOrThrow(srcPath);
  await assertDestAbsent(destPath);
  const copyDest = await assertNotIntoSelf(srcPath, destPath);

  try {
    await rename(srcPath, destPath);
    return;
  } catch (err) {
    const e = err as { code?: string };
    if (e.code !== 'EXDEV') {
      throw fsError(mapNodeErrnoCode(err), `rename failed: ${srcPath} → ${destPath}`);
    }
    // 跨盘 fallback:cp -r + rm -rf
  }

  try {
    // 与 copyEntry 同一 copyTree:链接原样保留(源内绝对链接改指到 dest),移动后与同盘 rename 的结果一致。刻意不同于
    // VSCode(pfs.ts rename 的 EXDEV 回退 `copy(..., { preserveSymlinks: false })` 解引用复制):解引用会把指向文件夹外
    // 的链接换成整份内容拷贝(可能极大)、悬空链接直接丢弃,且跟随目录链接可能循环;verbatim 不丢链接也不扩大复制量。
    await copyTree(srcPath, copyDest, destPath);
  } catch (err) {
    throw fsError(mapNodeErrnoCode(err), `cross-device cp failed: ${srcPath} → ${destPath}`);
  }
  try {
    await rm(srcPath, { recursive: true, force: true });
  } catch (err) {
    // cp 成功但 rm 失败:dest 已就位,src 残留(递归 rm 可能已删掉一部分)。不能宣告移动成功 ——
    // 否则 renderer 改 editor tab 路径 / 剪除剪贴板,而源仍在。映射 rm 的 errno 抛出;dest 不回滚
    // (src 可能已部分删除,dest 是唯一完整副本)。
    throw fsError(
      mapNodeErrnoCode(err),
      `cross-device move: destination copied but source could not be fully removed: ${srcPath} → ${destPath}`,
    );
  }
}

/**
 * 按字节把文件 src 复制到 dest,dest 已存在则覆盖(编辑器「另存为」图片等只读查看器 tab:覆盖已由保存对话框确认)。
 * dest 是符号链接 → 写穿到链接目标(同编辑器保存,copyFile 跟随链接;链接目标只读照常报错);src 与 dest 是同一个文件(同 dev + ino,
 * 如经链接 / 大小写不同的拼写)→ 不动(不依赖 copyFile 自身对同一文件的处理)。dest 是普通文件但打不开写(只读,EACCES / EPERM)
 * → 删掉再复制(目录可写即成功);删前确认原文件打得开读,原文件读不了时不删目标(否则目标丢失)。
 *
 * Ported from microsoft/vscode src/vs/workbench/contrib/mediaPreview/browser/mediaPreviewSaveAs.ts(`saveMediaFileAs`:
 * `fileService.copy(resource, target, true)`,目标即原文件时不复制;fileService.doMoveCopy 覆盖时先 `del(target)` 再复制)。
 * 差异:VSCode 一律先删目标(链接被替换);这里先原地复制(沿用编辑器保存的写穿口径),只在普通文件原地写不进时才删。
 */
async function copyFileReplacing(srcPath: string, destPath: string): Promise<void> {
  try {
    const src = await stat(srcPath);
    // 源不是普通文件(FIFO / 设备:图片打开后被换掉)→ 不交给 copyFile(读 FIFO 永久占住线程池线程,读 /dev/zero 写满磁盘)
    if (!src.isFile()) throw fsError(ERROR_CODES.FS_NOT_FILE, `not a regular file: ${srcPath}`);
    const dest = await stat(destPath).catch(() => null);
    if (dest !== null && dest.dev === src.dev && dest.ino === src.ino) return;
    try {
      await copyFile(srcPath, destPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (dest === null || (code !== 'EACCES' && code !== 'EPERM')) throw err;
      if (!(await lstat(destPath)).isFile()) throw err;
      // 只在拒绝访问出在目标时才删:先真打开原文件读(Windows 上 access(R_OK) 不看 ACL),读不了 → 再复制也失败,删了就丢掉目标。
      // 不再用 access(dest, W_OK) 判目标可写:Windows 上它只看只读属性,隐藏属性 / ACL 拒写的目标会被误判可写而不删。
      await (await open(srcPath, 'r')).close();
      await rm(destPath);
      await copyFile(srcPath, destPath);
    }
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('FS_')) throw err;
    throw fsError(mapNodeErrnoCode(err), `copy failed: ${srcPath} → ${destPath}`);
  }
}

/** 拒绝 dest 已存在(避免静默覆盖)→ FS_EEXIST。 */
async function assertDestAbsent(destPath: string): Promise<void> {
  try {
    await lstat(destPath);
  } catch (err) {
    // 只有 ENOENT(不存在)才按预期继续。EACCES/EIO 等「无法确认目标」不能 fail-open
    // (否则之后的 rename 静默覆盖已有目标,P1)→ 映射后抛出中止。
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw fsError(mapNodeErrnoCode(err), `lstat failed: ${destPath}`);
    }
    return;
  }
  throw fsError(ERROR_CODES.FS_EEXIST, `destination already exists: ${destPath}`);
}

/**
 * 递归复制(copyTree:errorOnExist 防覆盖,符号链接原样保留);opts.overwrite → copyFileReplacing(只复制文件,覆盖已有)。
 *
 * - srcPath 不存在 → FS_NOT_FOUND
 * - destPath 已存在 → FS_EEXIST
 */
export async function copyEntry(
  srcPath: string,
  destPath: string,
  opts?: { readonly overwrite?: boolean },
): Promise<void> {
  if (opts?.overwrite === true) return copyFileReplacing(srcPath, destPath);
  await lstatOrThrow(srcPath);
  const copyDest = await assertNotIntoSelf(srcPath, destPath);
  // 先查目标(同 moveEntry):fs.cp 对「文件 → 已存在的文件夹」「文件夹 → 已存在的文件」「复制到自身」给的是别的错误码,
  // 会落成 FS_IO;copyTree 的 errorOnExist 仍兜住检查之后才出现的目标
  await assertDestAbsent(destPath);
  try {
    await copyTree(srcPath, copyDest, destPath);
  } catch (err) {
    throw fsError(mapNodeErrnoCode(err), `cp failed: ${srcPath} → ${destPath}`);
  }
}
