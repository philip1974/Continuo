// 路径按磁盘上的拼写(大小写 / Unicode 规范化形式)改写,不解开符号链接。编辑器打开文件(fs:read-file)用它把
// `projects/ALPHA.md` 归一成磁盘上的 `projects/alpha.md`:大小写不敏感的文件系统(macOS / Windows 默认)上同一文件不再按
// 两种拼写开成两个标签(各自编辑保存互相覆盖)。对齐 VSCode uriIdentityService(磁盘文件系统只有 Linux 区分大小写,其余按
// 忽略大小写判同一资源)与 base/node/extpath realcase(逐级 readdir 取磁盘上的名字)。
// - 只在 macOS 做:Linux 区分大小写(VSCode 同);Windows 的 renderer 路径比较本就忽略大小写(path-cross pathEquals),不改它的拼写;
// - 先 realpath.native:与原路径相同 → 已是磁盘拼写(常见情况,一次调用);不同(大小写 / 规范化不同,或途经符号链接)→
//   逐级 readdir 取每一段磁盘上的名字:原样存在的段不改(区分大小写的卷上同名不同大小写的两个文件各是各的),只有忽略大小写
//   + NFC 后唯一命中的才换;符号链接段保留链接名本身(不解开 —— 标签路径仍是用户打开的那条)。读不了的目录及其以下原样。
// - 工作区根(本窗口打开的文件夹)的写法保留:路径前几段与根忽略大小写 + NFC 相同且确是同一目录(dev + ino)→ 根这段照根的写法,
//   只改写根以下的段。资源管理器 / 监视 / 搜索 / 工作区索引给出的路径都以根的写法开头,标签与它们按字面比较(改名 / 删除 / 移动 /
//   外部修改);根的写法与磁盘不同时(用户以 `~/Projects/app` 打开、磁盘上是 `projects/App`)若换成磁盘拼写,资源管理器改名后
//   标签对不上、变成「已删除」。VSCode 按 uriIdentityService 忽略大小写比较,同一资源的写法以第一次见到的为准(工作区根先见)。
// BDD: src/__tests__/markdown-link-resolve/(链接大小写与已开标签不同)

import { realpath } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileIdOf, foldPathForCompare } from '../../lib/file-identity';

const realpathNative = promisify(realpath.native);

/** p(绝对路径)按磁盘上的拼写(工作区根 workspaceRoot 之下保留根的写法);无法确认 → 原样。 */
export async function pathOnDisk(p: string, workspaceRoot: string | null = null): Promise<string> {
  if (process.platform !== 'darwin' || !path.isAbsolute(p) || p.includes('//')) return p;
  let native: string;
  try {
    native = await realpathNative(p);
  } catch {
    return p;
  }
  if (native === p) return p;
  return spellSegments(p, workspaceRoot);
}

const segmentsOf = (p: string): string[] => p.slice(path.parse(p).root.length).split('/').filter((s) => s !== '');

async function spellSegments(p: string, workspaceRoot: string | null): Promise<string> {
  const segments = segmentsOf(p);
  if (segments.some((s) => s === '.' || s === '..')) return p; // 非规范写法不改(join 会改掉它的拼写)
  const kept = await keptRoot(segments, workspaceRoot);
  let current = kept?.spelled ?? path.parse(p).root;
  let readable = true;
  for (const segment of segments.slice(kept?.depth ?? 0)) {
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

/** p 的前几段就是工作区根(忽略大小写 + NFC 相同,且字面不同时确是同一目录)→ 根的写法与段数;否则 null。 */
async function keptRoot(segments: readonly string[], workspaceRoot: string | null): Promise<{ spelled: string; depth: number } | null> {
  if (workspaceRoot === null || !path.isAbsolute(workspaceRoot)) return null;
  const rootSegments = segmentsOf(workspaceRoot);
  if (rootSegments.length === 0 || rootSegments.length >= segments.length) return null;
  const head = segments.slice(0, rootSegments.length);
  if (head.some((s, i) => foldPathForCompare(s) !== foldPathForCompare(rootSegments[i]!))) return null;
  const spelled = path.join(path.parse(workspaceRoot).root, ...rootSegments);
  const typed = path.join(path.parse(workspaceRoot).root, ...head);
  if (typed !== spelled) {
    // 区分大小写的卷上只差大小写的是两个目录
    const [a, b] = await Promise.all([stat(typed, { bigint: true }), stat(spelled, { bigint: true })]).catch(() => [null, null]);
    const id = fileIdOf(a);
    if (id === null || id !== fileIdOf(b)) return null;
  }
  return { spelled, depth: rootSegments.length };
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
