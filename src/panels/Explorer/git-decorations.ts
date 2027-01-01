// 资源管理器 git 装饰的纯逻辑:main 的 git 状态快照 → 每行(文件 / 文件夹)的装饰。对齐 VSCode:
// - 文件:名称按状态着色 + 右侧徽标字母(M / A / U / D / R / C / T / !);.gitignore 命中只置灰、无字母。
// - 文件夹:继承子项颜色(VSCode FileDecoration.propagate),不显示字母;删除项不向上传播(VSCode 同款),
//   忽略项不传播(GitIgnoreDecorationProvider 无 propagate)。整个被忽略的目录(`!! dir/`)其下各项同样置灰;未跟踪文件
//   由 main 以 `-uall` 逐个列出,`?? dir/` 只剩嵌套仓库,只给该目录本身着色(无字母,不向下展开)。目录自身就是条目
//  (指向目录的符号链接、子模块 S)且无子项冒泡时同文件显示字母;子模块不向上传播。
// BDD: src/__tests__/explorer-git-decorations/

import { isMacRuntime, isSameOrInsidePath, isWindowsRuntime, pathEquals, stripRootPrefix } from '@/lib/path-cross';
import type { GitStatusEntry, GitStatusKind } from '../../../electron/shared/git-status';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { isCaseSensitiveFsRuntime } from './path-utils';

export interface GitRowDecoration {
  readonly kind: GitStatusKind;
  /** 徽标字母;文件夹 / 忽略项为空串。 */
  readonly letter: string;
}

export interface GitDecorationIndex {
  /** 文件(及子模块等非目录条目)→ 装饰。 */
  readonly exact: ReadonlyMap<string, GitRowDecoration>;
  /** 整目录条目(`dir/`,去掉尾部 `/`;'' = 工作区根本身)→ 装饰(untracked / ignored)。 */
  readonly wholeDirs: ReadonlyMap<string, GitRowDecoration>;
  /** 文件夹继承的颜色(子项中优先级最高的种类)。 */
  readonly folders: ReadonlyMap<string, GitStatusKind>;
  /** 键是否折叠大小写(见 decorationKey)。 */
  readonly foldCase: boolean;
}

/** 文件夹继承颜色时多个子项种类的优先级(高者胜):冲突 > 修改 > 新增 > 重命名 / 复制 > 未跟踪。 */
const PROPAGATE_PRIORITY: Partial<Record<GitStatusKind, number>> = {
  conflict: 5,
  modified: 4,
  added: 3,
  renamed: 2,
  copied: 2,
  untracked: 1,
};

function propagate(folders: Map<string, GitStatusKind>, rel: string, kind: GitStatusKind): void {
  const pri = PROPAGATE_PRIORITY[kind];
  if (pri === undefined) return;
  for (let i = rel.lastIndexOf('/'); i > 0; i = rel.lastIndexOf('/', i - 1)) {
    const dir = rel.slice(0, i);
    const cur = folders.get(dir);
    if (cur !== undefined && (PROPAGATE_PRIORITY[cur] ?? 0) >= pri) continue;
    folders.set(dir, kind);
  }
}

/**
 * 索引键 / 查询键的大小写口径:仓库 core.ignorecase 为真(git 自己也按不分大小写比)时折叠大小写 —— 磁盘名与 git 记录只差大小写
 *(不敏感卷上改过名)时照样命中;否则精确匹配(macOS 上的大小写敏感卷:只差大小写的另一个干净文件不跟着标 U)。快照没带它 →
 * 按平台(macOS / Windows 折叠,同 isCaseSensitiveFsRuntime)。
 * 刻意差异:VSCode 精确匹配不显示(git 扩展 extensions/git/src/decorationProvider.ts 按 `uri.toString()` 查表,只差大小写时
 * 无装饰);Continuo 按 git core.ignorecase 语义折叠显示。
 */
function decorationKey(rel: string, foldCase: boolean): string {
  return foldCase ? lowerIfNeeded(rel) : rel;
}

export function buildGitDecorationIndex(entries: readonly GitStatusEntry[], ignoreCase?: boolean): GitDecorationIndex {
  const foldCase = ignoreCase ?? !isCaseSensitiveFsRuntime();
  const exact = new Map<string, GitRowDecoration>();
  const wholeDirs = new Map<string, GitRowDecoration>();
  const folders = new Map<string, GitStatusKind>();
  for (const [rawPath, kind, letter] of entries) {
    const path = decorationKey(rawPath, foldCase);
    if (path === '' || path.endsWith('/')) {
      const dir = path.slice(0, -1);
      wholeDirs.set(dir, { kind, letter });
      // 目录本身的装饰由 wholeDirs 给,这里只向其祖先传播(folders 只记子项冒泡,目录本身不算)
      if (dir !== '') propagate(folders, dir, kind);
      continue;
    }
    exact.set(path, { kind, letter });
    if (kind !== 'deleted') propagate(folders, path, kind);
  }
  return { exact, wholeDirs, folders, foldCase };
}

/**
 * 树行路径 → 相对工作区根的 `/` 分隔路径,macOS 上 NFC 归一。装饰索引的键是 git 输出(macOS core.precomposeunicode 默认开 → NFC;
 * main 解析时另统一成 NFC,兼容关掉 precompose 的仓库),而树行 / tab / 搜索结果用磁盘原样路径(可能是 NFD,如韩文文件名)。
 * 反斜杠只在 Windows 是分隔符;POSIX 上是文件名里的普通字符(git 输出也原样),不转换(VSCode 同)。
 */
export function gitRelPath(root: string, path: string): string {
  const rel = stripRootPrefix(root, path);
  const slashed = isWindowsRuntime() ? rel.replace(/\\/g, '/') : rel;
  // 只 macOS 归一(与 main 解析同口径):其余平台只差规范化的两个名字是不同文件(VSCode 按 URI 精确查表)
  return isMacRuntime() ? slashed.normalize('NFC') : slashed;
}

/**
 * 目录行精确命中自身条目(git 当文件列出的指向目录的符号链接、子模块 S):没有子项冒泡时同文件显示字母,
 * 有子项冒泡时只着色(VSCode decorationsService.getDecoration:containsChildren → 气泡徽标,否则文字徽标)。
 */
function selfDirDecoration(index: GitDecorationIndex, rel: string, dec: GitRowDecoration): GitRowDecoration {
  return index.folders.has(rel) ? { kind: dec.kind, letter: '' } : dec;
}

/** 某行的 git 装饰;无 → null。rel 为 gitRelPath 结果。 */
export function gitDecorationOf(
  index: GitDecorationIndex,
  relPath: string,
  isDirectory: boolean,
): GitRowDecoration | null {
  const rel = decorationKey(relPath, index.foldCase);
  const hit = index.exact.get(rel);
  if (hit) return isDirectory ? selfDirDecoration(index, rel, hit) : hit;
  if (index.wholeDirs.size > 0) {
    // 自身(目录)或最近的整目录祖先。未跟踪的目录条目(`-uall` 下只有嵌套仓库)只给目录本身装饰:嵌套仓库里的文件
    // 不属于本仓库(其已提交文件不该标 U);被忽略的目录其下各项照常置灰(VSCode GitIgnoreDecorationProvider 逐项判定)。
    let p = rel;
    for (;;) {
      const dec = p === rel && !isDirectory ? undefined : index.wholeDirs.get(p);
      // 整目录条目(`dir/`,即嵌套仓库 / 整个被忽略的目录)命中自身:只着色、无字母无文案(VSCode 资源 URI 保留尾斜杠,
      // 与文件夹 URI 不匹配;第 116 轮登记)
      if (dec !== undefined && p === rel) return { kind: dec.kind, letter: '' };
      if (dec !== undefined && dec.kind !== 'untracked') {
        return { kind: dec.kind, letter: '' };
      }
      if (p === '') break;
      const i = p.lastIndexOf('/');
      p = i < 0 ? '' : p.slice(0, i);
    }
  }
  if (isDirectory) {
    const kind = index.folders.get(rel);
    if (kind !== undefined) return { kind, letter: '' };
  }
  return null;
}

/**
 * 任意文件路径(编辑器 tab、搜索结果)的 git 装饰:工作区根外 / 无快照 / 无状态 → null。
 * BDD: src/__tests__/editor-search-git-decorations/
 */
export function fileGitDecoration(
  index: GitDecorationIndex | null,
  root: string | null,
  path: string,
): GitRowDecoration | null {
  if (index === null || root === null || !isSameOrInsidePath(root, path) || pathEquals(root, path)) return null;
  return gitDecorationOf(index, gitRelPath(root, path), false);
}

/** 名称 / 徽标颜色(语义 token,见 theme.css --md-git-*)。字面量写全,Tailwind 才能扫描生成。 */
export const GIT_KIND_TEXT_CLASS: Record<GitStatusKind, string> = {
  modified: 'text-git-modified',
  added: 'text-git-added',
  renamed: 'text-git-untracked',
  // VSCode INDEX_COPIED 与 INDEX_RENAMED 同用 gitDecoration.renamedResourceForeground
  copied: 'text-git-untracked',
  untracked: 'text-git-untracked',
  deleted: 'text-git-deleted',
  conflict: 'text-git-conflict',
  ignored: 'text-git-ignored',
  submodule: 'text-git-submodule',
};

/** 读屏 / 悬浮提示文案(VSCode Resource.tooltip:Modified / Untracked …)。 */
export const GIT_KIND_LABEL_KEY: Record<GitStatusKind, string> = {
  modified: 'panels.explorer.git.modified',
  added: 'panels.explorer.git.added',
  renamed: 'panels.explorer.git.renamed',
  copied: 'panels.explorer.git.copied',
  untracked: 'panels.explorer.git.untracked',
  deleted: 'panels.explorer.git.deleted',
  conflict: 'panels.explorer.git.conflict',
  ignored: 'panels.explorer.git.ignored',
  submodule: 'panels.explorer.git.submodule',
};
