// fs:move / fs:copy(M-Explorer 剪切/复制/粘贴 IPC,2026-05)。
//
// move:fs.rename(src, dest);跨盘 EXDEV → fallback copyTree + rm
// copy:copyTree(fs.cp recursive,符号链接原样保留)
//
// dest 含目标 basename(parentDir/<name>);调用方负责 parent 存在性 +
// 重名处理(本层不自动改名,EEXIST 直返 FS_EEXIST)。

import { cp, lstat, readlink, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { ERROR_CODES } from '../../../shared/error-codes';
import { isSameOrInsidePath } from '../../lib/path-inside';
import { fsError, lstatOrThrow, mapNodeErrnoCode } from './path-utils';

/**
 * 递归复制,符号链接复制链接本身且目标文本原样(verbatimSymlinks;Node 默认会把相对链接改写成指向**源**里对应位置的
 * 绝对路径 → 编辑副本改到原件、跨盘移动删源后悬空)。绝对目标落在被复制的 src 内(含 src 本身)的链接改指到 dest
 * 内对应位置,避免副本经链接回指原件。
 *
 * Ported from microsoft/vscode src/vs/base/node/pfs.ts(`copy` 的 `preserveSymlinks: true` 分支 + `doCopySymlink`
 * 「symlink points to a target within the path being copied」特例)。差异:其余条目仍交给 fs.cp(防覆盖 errorOnExist、
 * 复制到自身内 ERR_FS_CP_EINVAL 等沿用);链接创建失败直接报错,不回退为解引用复制。
 */
async function copyTree(srcPath: string, destPath: string): Promise<void> {
  const relocated: { readonly dest: string; readonly target: string }[] = [];
  // force:false 必须显式传 —— fs.cp 默认 force:true 会击穿 errorOnExist(实测:errorOnExist 仅在 force:false 时
  // 生效)。copyEntry 无 pre-check,完全依赖此选项防覆盖;不传则「已存在→FS_EEXIST」被击穿,静默覆盖原文件。
  await cp(srcPath, destPath, {
    recursive: true,
    force: false,
    errorOnExist: true,
    verbatimSymlinks: true,
    // 要改指的链接先跳过,整棵树复制完再建(此时链接目标已在副本里)。
    filter: async (src, dest) => {
      if (!(await lstat(src)).isSymbolicLink()) return true;
      const target = await readlink(src);
      if (!path.isAbsolute(target) || !isSameOrInsidePath(srcPath, target)) return true;
      relocated.push({ dest, target: path.join(destPath, path.relative(srcPath, target)) });
      return false;
    },
  });
  for (const { dest, target } of relocated) await symlink(target, dest);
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
  // 拒绝 dest 已存在(避免静默覆盖)
  let destExists = false;
  try {
    await lstat(destPath);
    destExists = true;
  } catch (err) {
    // 只有 ENOENT(不存在)才按预期继续。EACCES/EIO 等「无法确认目标」不能 fail-open
    // (否则下方 rename 静默覆盖已有目标,P1)→ 映射后抛出中止。
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw fsError(mapNodeErrnoCode(err), `lstat failed: ${destPath}`);
    }
  }
  if (destExists) {
    throw fsError(ERROR_CODES.FS_EEXIST, `destination already exists: ${destPath}`);
  }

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
    await copyTree(srcPath, destPath);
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
 * 递归复制(copyTree:errorOnExist 防覆盖,符号链接原样保留)。
 *
 * - srcPath 不存在 → FS_NOT_FOUND
 * - destPath 已存在 → FS_EEXIST
 */
export async function copyEntry(
  srcPath: string,
  destPath: string,
): Promise<void> {
  await lstatOrThrow(srcPath);
  try {
    await copyTree(srcPath, destPath);
  } catch (err) {
    throw fsError(mapNodeErrnoCode(err), `cp failed: ${srcPath} → ${destPath}`);
  }
}
