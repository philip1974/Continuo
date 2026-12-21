// 两种只差大小写 / 规范化形式的拼写是不是磁盘上同一个资源(打开文件合并已开标签、另存为只改大小写共用)。
import type { FsApi } from '@/lib/fs/api';
import { backslashIsSeparator } from '@/lib/path-cross';

/**
 * 拼写 a 与磁盘上的拼写 b(只差大小写 / 规范化形式)是不是同一个资源:主进程 stat 的 dev + ino 相同,且 a 这种拼写不在磁盘上
 *(大小写不敏感的卷列出的是磁盘上的拼写)。区分大小写的卷上 a.txt 与 A.txt 可以同时存在 —— 互为硬链接时 dev + ino 也相同,但仍是两个
 * 资源(VSCode 在区分大小写的文件系统上按路径区分资源),不合并。任一读不到 → 不是。
 */
export async function sameFileOnDisk(stat: FsApi['stat'], listDir: FsApi['listDir'], a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)]).catch(() => [null, null]);
  if (!sa?.ok || !sb?.ok || sa.data.dev === undefined || sa.data.dev !== sb.data.dev) return false;
  if (sa.data.ino === 0 || sa.data.ino !== sb.data.ino) return false;
  return !(await spellingListed(listDir, a, b));
}

/**
 * 拼写 p 原样在磁盘上:与 other 不同的每一段都原样列在其父目录(按 p 的拼写)里。外部改过大小写后旧拼写不再列出。Windows 上 `\`
 * 也是分隔符;首段(盘符 / 根)不查。读不了 → 当作在(不合并,保守)。
 */
async function spellingListed(listDir: FsApi['listDir'], p: string, other: string): Promise<boolean> {
  const split = (s: string) => (backslashIsSeparator(s) ? s.split(/[\\/]/) : s.split('/'));
  const a = split(p);
  const b = split(other);
  if (a.length !== b.length) return true;
  for (let i = 1; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const parent = a.slice(0, i).join('/');
    const r = await listDir(i === 1 ? `${parent}/` : parent, { exclude: [] }).catch(() => null);
    if (r?.ok && !r.data.some((e) => e.name === a[i])) return false;
  }
  return true;
}
