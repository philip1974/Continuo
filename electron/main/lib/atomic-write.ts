import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError } from '../../shared/error-message';

/**
 * 原子写 JSON: temp + fsync + rename。
 * - temp 文件同目录(避免跨 FS rename 失败)
 * - unique suffix 防并发(本进程内 + 跨进程概率冲突)
 * - fsync temp:rename 前把数据页刷盘,防掉电时 rename 元数据先落盘而内容未落 →
 *   产生零字节/截断的 JSON(loadExplorer 解析失败回退默认值 = 全部历史丢失)
 * - rename 后 temp 自动消失(rename 是原子)
 * - 失败时清理残留 temp
 */
export async function atomicWriteJson(
  filePath: string,
  payload: unknown,
): Promise<void> {
  await atomicWriteText(filePath, JSON.stringify(payload, null, 2));
}

/**
 * 带总量上限的原子写 JSON:按落盘序列化(同 atomicWriteJson)量 UTF-8 字节,超过 maxBytes 抛 PAYLOAD_TOO_LARGE、不写
 * (原文件保持可读)。供「读端有字节上限、超限即抛且不降级」的文件(explorer.json、插件元数据表)用读端同一常量
 * 拒写 —— 否则写出读不回来的文件后不自愈。
 */
export async function atomicWriteJsonCapped(
  filePath: string,
  payload: unknown,
  maxBytes: number,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const text = JSON.stringify(payload, null, 2);
  // UTF-16 长度 ×3 ≥ UTF-8 字节:未超时免一次全量编码。
  if (text.length * 3 > maxBytes && Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw codedError(
      ERROR_CODES.PAYLOAD_TOO_LARGE,
      `${path.basename(filePath)} would exceed ${maxBytes} bytes; write rejected`,
    );
  }
  await atomicWriteText(filePath, text, options);
}

/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/base/node/pfs.ts(rename / renameWithRetry)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// Windows 上 rename 覆盖目标时,目标正被别的句柄打开(另一次落盘的 rename / 读取、杀毒软件)会报 EPERM / EACCES / EBUSY:
// 同 VSCode(与 graceful-fs 一致)在 60s 内递增退避(10ms 步进,封顶 100ms)重试;首次失败时目标不是文件(目录)则不重试。
// 其它平台直接 rename。
const WINDOWS_RENAME_RETRY_TIMEOUT_MS = 60_000;

async function renameReplacing(source: string, target: string): Promise<void> {
  if (process.platform !== 'win32') {
    await fs.rename(source, target);
    return;
  }
  const startTime = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(source, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EBUSY') throw err; // 只重试我们认为是暂时的错误
      if (Date.now() - startTime >= WINDOWS_RENAME_RETRY_TIMEOUT_MS) throw err;
      if (attempt === 0) {
        const targetIsFile = await fs.stat(target).then(
          (s) => s.isFile(),
          () => true,
        );
        if (!targetIsFile) throw err; // 目标不是文件:EPERM 不会自行消失
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, attempt * 10)));
    }
  }
}

export interface AtomicWriteOptions {
  /** 目标文件的最终权限(创建后再 chmod,不受 umask 削减);缺省 0600(以 0600 创建,受 umask)。 */
  readonly mode?: number;
  /**
   * 目标是符号链接时写穿到它指向的文件(temp 建在真实文件所在目录再改名;同 write-file-atomic)。用户可能把设置文件链接到
   * dotfiles 仓库:不跟随时 rename 把链接本身换成普通文件,之后的修改不再同步到 dotfiles。目标不存在 → 在链接指向处创建。
   * 同时尊重只读位(用户可编辑的文件:目标只读即 EACCES、不动文件)。
   */
  readonly followSymlink?: boolean;
}

/** 当前用户能否写该文件(EACCES / EPERM → 否;其它错误交给随后的写入报)。 */
export async function isWritable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.W_OK);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code !== 'EACCES' && code !== 'EPERM';
  }
}

/** 文件路径是悬空链接时沿链接走到最终(不存在的)目标路径;不是链接 → 原路径。 */
async function danglingLinkTarget(filePath: string): Promise<string> {
  let current = filePath;
  for (let hops = 0; hops < 32; hops++) {
    const isLink = await fs.lstat(current).then((st) => st.isSymbolicLink(), () => false);
    if (!isLink) return current;
    // 相对链接相对链接所在的真实目录解析(同系统):所在目录经目录链接访问时 `..` 不能按字面路径跨过它
    current = path.resolve(await fs.realpath(path.dirname(current)), await fs.readlink(current));
  }
  throw Object.assign(new Error(`ELOOP: too many symbolic links '${filePath}'`), { code: 'ELOOP', path: filePath });
}

/**
 * 原子写已序列化内容(文本按 UTF-8;二进制逐字节;语义同 atomicWriteJson,见上)。供调用方已持有序列化结果时
 * 复用,避免为落盘再 stringify 一次(perf:大 payload 的第二次全量遍历 + 第二份大字符串)。
 */
export async function atomicWriteText(
  filePath: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  let mode = options.mode;
  if (options.followSymlink) {
    let real = filePath;
    try {
      real = await fs.realpath(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      // 悬空链接(dotfiles 暂无该文件):在链接指向处创建,链接本身保留(VSCode 按路径 'w' 打开即跟随链接创建)
      real = await danglingLinkTarget(filePath);
    }
    // 文件本身是链接、写穿到目标(用户自己的 dotfiles):沿用目标原来的权限,不收紧成 0600(同 write-file-atomic)。只看文件本身
    //(lstat):父目录路径里有链接(~/.config 被 stow 链走、macOS /tmp)时 realpath 也不同,但写的是 userData 自己的文件,照旧 0600
    if (real !== filePath && mode === undefined) {
      const isLink = await fs.lstat(filePath).then((st) => st.isSymbolicLink(), () => false);
      if (isLink) mode = await fs.stat(real).then((st) => st.mode & 0o7777, () => undefined);
    }
    filePath = real;
    // 目标文件只读(用户 chmod 444 锁住设置 / 插件授权):写入失败、文件不动(VSCode FileService:只读(locked)文件写入报
    // FILE_PERMISSION_DENIED)。rename 只看目录权限,不拦会绕过只读位整个换掉文件并放开权限。按当前用户能否写判断(access W_OK:
    // 属主无写位而组 / 其他人有写位时同样只读;root 恒可写,同系统 open 'w')。只对用户可编辑的文件(followSymlink):应用自管的
    // 文件(stdio CLI 稳定副本按内容 / 权限不符即重写、explorer.json 先写旁挂再写主文件)照旧整体替换
    const existing = await fs.stat(filePath).catch(() => undefined);
    if (existing?.isFile() && !(await isWritable(filePath))) {
      throw Object.assign(new Error(`EACCES: permission denied, file is read-only '${filePath}'`), {
        code: 'EACCES',
        path: filePath,
      });
    }
  }
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);

  // open 用 'wx'(排他创建),绝不用 'w' 盲目截断已存在的同名 temp:此 helper 现被
  // permissions/path-scopes/enabled/settings/explorer/plugin-data 复用,temp 名一旦撞到
  // 已有文件(残留/用户/测试可确定复现),'w' 会先把它截断、随后失败路径 unlink → 销毁
  // 非本次创建的文件。与兄弟 atomicWriteFile 的隐藏 tmp 'wx' 防御一致(同族传播)。撞名
  // 极罕见(pid+随机后缀),EEXIST 换新随机名重试;只清理本次 'wx' 确认创建的 temp。
  let fh: Awaited<ReturnType<typeof fs.open>> | undefined;
  let tempPath = '';
  for (let attempt = 0; ; attempt++) {
    tempPath = path.join(
      dir,
      `.${base}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`,
    );
    try {
      // 安全(多用户 Linux):本 helper 只写 userData 内部文件(explorer/settings/插件授权与数据/stdio
      // 发现文件),以 0600 创建 temp;rename 后目标即 0600(覆盖既有 0644 也随之收紧)。默认 0666&umask
      // 会让同机其他用户读到工作区路径、插件授权与插件数据。Windows 上 mode 仅影响只读位,无副作用。
      fh = await fs.open(tempPath, 'wx', mode ?? 0o600);
      break;
    } catch (err) {
      // EEXIST = 撞名(非本次创建,绝不截断/清理它)→ 换新随机名重试;其它错误直接抛。
      if ((err as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 4) {
        continue;
      }
      throw err;
    }
  }

  try {
    try {
      await fh.writeFile(data, 'utf-8');
      // 显式 mode(如可执行脚本 0700)须原样落地:umask 可能去掉执行位。
      if (mode !== undefined) await fh.chmod(mode);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameReplacing(tempPath, filePath);
  } catch (err) {
    // 只清理本次 'wx' 成功创建的 temp(确属本次所有)。
    await fs.unlink(tempPath).catch(() => undefined);
    throw err;
  }
}
