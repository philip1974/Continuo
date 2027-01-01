import path from 'node:path';

/**
 * 是否完整的绝对路径(不依赖进程的当前盘 / 当前目录)。POSIX 同 path.isAbsolute;Windows 上只认 `C:\…` / `C:/…` 与 UNC
 *(`\\server\share`、`\\?\…`):`\foo`(path.isAbsolute 为真)落在进程当前盘,`C:foo` 落在该盘的当前目录 —— 都是进程状态,
 * 不是调用方能确定的目录(.NET Path.IsPathFullyQualified)。
 */
export function isFullyQualifiedPath(p: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return path.posix.isAbsolute(p);
  return /^[A-Za-z]:[\\/]/.test(p) || /^[\\/]{2}/.test(p);
}

/**
 * agent 给的终端 cwd 按工作区根解析(VSCode terminalEnvironment.getCwd):完整绝对路径原样;相对路径与 Windows 的 `\foo`(根相对,
 * 落到工作区根所在盘)按根解析;Windows 的 `C:foo`(盘相对)无法确定 → null。
 */
export function resolveCwdAgainstRoot(cwd: string, root: string, platform: NodeJS.Platform = process.platform): string | null {
  if (isFullyQualifiedPath(cwd, platform)) return cwd;
  if (platform === 'win32' && /^[A-Za-z]:/.test(cwd)) return null;
  return (platform === 'win32' ? path.win32 : path.posix).resolve(root, cwd);
}
