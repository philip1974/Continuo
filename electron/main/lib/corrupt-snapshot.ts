// 持久化文件「存在但无法解析」时的留证:写 `${file}.corrupt`(flag:'wx' 只保第一份,不覆盖更早的
// 备份,也不在每次损坏读时重复写;0600)。已有一份且内容不同(之后又坏了一次)→ 写 `${file}.corrupt.latest`(只留最近
// 一份):否则 `.corrupt` 常驻后,此后每次损坏的原文都随下一次写入无痕丢失。best-effort,失败不影响主流程。
// 读端随后按空表降级的文件(explorer.json、插件 data.json、_enabled.json、_permissions.json)与损坏即中止写入的
// _plugin-path-scopes.json 共用 —— 前者的下一次 RMW 会覆盖原文件,不留证即不可恢复。
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import { openNoFollow } from './read-fh-capped';
import { runSerialPerKey } from '../../shared/run-serial-per-key';

/**
 * path 是内容恰为 raw 的普通文件。有界、不跟随符号链接:先比大小(不等即不同,不读内容),相等才读 —— 已有的快照可能
 * 来自插件仓库(很大,或是指向别处 / 设备的链接)。打不开 / 不是普通文件 → false。
 */
async function hasContent(path: string, raw: Buffer): Promise<boolean> {
  let fh: fs.FileHandle | null = null;
  try {
    // 不跟随链接(O_NOFOLLOW;FIFO 不阻塞)。Windows 没有 O_NOFOLLOW:openNoFollow 退化为 lstat → open → 比对 dev/ino ——
    // 此前直接按 0 打开、跟随 `.corrupt` 链接读到目标,目标内容恰与这次的损坏原文相同时判成「已留过」,真正的损坏原文不留证。
    fh = await openNoFollow(path);
    const st = await fh.stat();
    if (!st.isFile() || st.size !== raw.length) return false;
    const buf = Buffer.alloc(raw.length);
    let read = 0;
    while (read < buf.length) {
      const { bytesRead } = await fh.read(buf, read, buf.length - read, read);
      if (bytesRead === 0) return false;
      read += bytesRead;
    }
    return buf.equals(raw);
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => {});
  }
}

const chains = new Map<string, Promise<unknown>>();

/**
 * 按文件串行(同进程并发:两个窗口同时读同一个损坏文件)+ 固定临时名:
 * - 首次损坏时并发的后到者要等第一份 `.corrupt` 写完才比较(否则按大小判成「不同」,多留一份相同的 `.latest`);
 * - 临时名固定、写前先删:崩溃留下的临时文件下次自愈,不累积(同 atomic-write 的口径);串行后不会互相删掉对方的临时文件。
 */
export function preserveCorruptSnapshot(file: string, raw: string): Promise<void> {
  return runSerialPerKey(chains, file, () => preserveLocked(file, raw));
}

async function preserveLocked(file: string, raw: string): Promise<void> {
  try {
    await fs.writeFile(`${file}.corrupt`, raw, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return; // 写失败 → best-effort,忽略
    const latest = `${file}.corrupt.latest`;
    const tmp = `${latest}.tmp`;
    try {
      // 同一份损坏(每次读都会走到这里)不重复写:与第一份、与已留的最近一份都比
      const bytes = Buffer.from(raw, 'utf-8');
      if ((await hasContent(`${file}.corrupt`, bytes)) || (await hasContent(latest, bytes))) return;
      // 临时文件(先删再 wx:不跟随链接)+ rename(替换链接本身):`.corrupt.latest` 若被预置成符号链接,直接写会写穿到链接目标
      await fs.rm(tmp, { force: true });
      await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
      await fs.rename(tmp, latest);
    } catch {
      await fs.rm(tmp, { force: true }).catch(() => {}); // best-effort
    }
  }
}

/**
 * 把无法读取的持久化文件(如超大)整个移走隔离,不读其内容。不覆盖已有证据:`${file}.corrupt` 已存在(先前的
 * 损坏快照)时改名到 `${file}.corrupt.<ts>`。best-effort,失败不影响主流程。
 */
export async function quarantineCorruptFile(file: string, options: { readonly followSymlink?: boolean } = {}): Promise<void> {
  const primary = `${file}.corrupt`;
  let exists: boolean;
  try {
    await fs.access(primary);
    exists = true;
  } catch {
    exists = false;
  }
  const dest = exists ? `${primary}.${Date.now()}` : primary;
  try {
    // 写入会写穿链接的文件(followSymlink):改名会把链接本身挪走,随后的写入落成普通文件、断开与链接目标的关联 →
    // 复制链接目标的内容留证(copyFile 不经 JS 内存,超大文件也无妨),链接保留,随后写穿覆盖目标。
    if (options.followSymlink && (await fs.lstat(file)).isSymbolicLink()) {
      await fs.copyFile(file, dest, fsConstants.COPYFILE_EXCL);
      return;
    }
    await fs.rename(file, dest);
  } catch {
    // 原文件无法改名 / 复制 → 忽略
  }
}
