// 持久化文件「存在但无法解析」时的留证:写 `${file}.corrupt`(flag:'wx' 只保第一份,不覆盖更早的
// 备份,也不在每次损坏读时重复写;0600)。已有一份且内容不同(之后又坏了一次)→ 写 `${file}.corrupt.latest`(只留最近
// 一份):否则 `.corrupt` 常驻后,此后每次损坏的原文都随下一次写入无痕丢失。best-effort,失败不影响主流程。
// 读端随后按空表降级的文件(explorer.json、插件 data.json、_enabled.json、_permissions.json)与损坏即中止写入的
// _plugin-path-scopes.json 共用 —— 前者的下一次 RMW 会覆盖原文件,不留证即不可恢复。
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';

export async function preserveCorruptSnapshot(file: string, raw: string): Promise<void> {
  try {
    await fs.writeFile(`${file}.corrupt`, raw, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return; // 写失败 → best-effort,忽略
    try {
      // 同一份损坏(每次读都会走到这里)不重复写
      if ((await fs.readFile(`${file}.corrupt`, 'utf-8')) === raw) return;
      await fs.writeFile(`${file}.corrupt.latest`, raw, { mode: 0o600 });
    } catch {
      // best-effort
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
