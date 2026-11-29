// 路径按磁盘上的拼写(大小写 / Unicode 规范化形式)改写,不解开符号链接。编辑器打开文件(fs:read-file)用它把
// `projects/ALPHA.md` 归一成磁盘上的 `projects/alpha.md`:大小写不敏感的文件系统(macOS / Windows 默认)上同一文件不再按
// 两种拼写开成两个标签(各自编辑保存互相覆盖)。对齐 VSCode uriIdentityService(磁盘文件系统只有 Linux 区分大小写,其余按
// 忽略大小写判同一资源)与 base/node/extpath realcase(逐级 readdir 取磁盘上的名字)。
// - 只在 macOS 做:Linux 区分大小写(VSCode 同);Windows 的 renderer 路径比较本就忽略大小写(path-cross pathEquals),不改它的拼写;
// - 先 realpath.native:与原路径相同 → 已是磁盘拼写(常见情况,一次调用);不同(大小写 / 规范化不同,或途经符号链接)→
//   逐级 readdir 取每一段磁盘上的名字:原样存在的段不改(区分大小写的卷上同名不同大小写的两个文件各是各的),只有忽略大小写
//   + NFC 后唯一命中的才换;符号链接段保留链接名本身(不解开 —— 标签路径仍是用户打开的那条)。读不了的目录及其以下原样。
// BDD: src/__tests__/markdown-link-resolve/(链接大小写与已开标签不同)

import { realpath } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { foldPathForCompare } from '../../lib/file-identity';

const realpathNative = promisify(realpath.native);

/** p(绝对路径)按磁盘上的拼写;无法确认 → 原样。 */
export async function pathOnDisk(p: string): Promise<string> {
  if (process.platform !== 'darwin' || !path.isAbsolute(p) || p.includes('//')) return p;
  let native: string;
  try {
    native = await realpathNative(p);
  } catch {
    return p;
  }
  if (native === p) return p;
  return spellSegments(p);
}

async function spellSegments(p: string): Promise<string> {
  const { root } = path.parse(p);
  const segments = p.slice(root.length).split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '.' || s === '..')) return p; // 非规范写法不改(join 会改掉它的拼写)
  let current = root;
  let readable = true;
  for (const segment of segments) {
    let name = segment;
    if (readable) {
      try {
        name = diskName(await readdir(current), segment);
      } catch {
        readable = false;
      }
    }
    current = path.join(current, name);
  }
  return current;
}

function diskName(entries: readonly string[], segment: string): string {
  if (entries.includes(segment)) return segment;
  const key = foldPathForCompare(segment);
  let hit: string | null = null;
  for (const entry of entries) {
    if (foldPathForCompare(entry) !== key) continue;
    if (hit !== null) return segment; // 不唯一:不猜
    hit = entry;
  }
  return hit ?? segment;
}
